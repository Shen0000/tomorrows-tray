/**
 * Project-agnostic Flashpoint MCP client with wallet JWT auth and x402 payments.
 * Server-side only — never import from client bundles or NEXT_PUBLIC_* code.
 */
import {
  decodePaymentResponseHeader,
  wrapFetchWithPayment,
  x402Client,
  x402HTTPClient,
} from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { log } from "./log";

const AUTH_BASE = "https://api.flashpoint.ai";
const MCP_URL = "https://api.flashpoint.ai/mcp";
const PREFERRED_PROTOCOL_VERSION = "2025-11-25";
/** Refresh JWT this many seconds before exp. */
const JWT_REFRESH_SKEW_SEC = 5 * 60;

export type AnthropicTool = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
};

export type SpendCallRecord = {
  name: string;
  estimatedUsdc: number;
  chargedUsdc: number;
  at: string;
  success: boolean;
};

export type SpendSummary = {
  spentUsdc: number;
  budgetUsdc: number;
  remainingUsdc: number;
  calls: SpendCallRecord[];
};

export type CallToolResult = {
  content: string;
  isError: boolean;
  conversationId?: string | null;
  chargedUsdc: number;
  paymentUncertain?: boolean;
};

export type FlashpointMCPClientOptions = {
  /** 0x-prefixed private key. Defaults to process.env.WALLET_PRIVATE_KEY. */
  privateKey?: `0x${string}`;
  /** Hard USDC spend cap for paid MCP tools. */
  maxBudgetUsdc: number;
  /** Optional clientInfo name for MCP initialize. */
  clientName?: string;
  toolTimeoutMs?: number;
};

type JsonRpcId = string | number;
type FetchLike = typeof fetch;

type JsonRpcSuccess = {
  jsonrpc: "2.0";
  id?: JsonRpcId | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

type McpResponse = {
  httpStatus: number;
  headers: Headers;
  rpc: JsonRpcSuccess | null;
  rawText: string;
};

type CachedJwt = {
  token: string;
  expSec: number;
};

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length < 2) {
    throw new Error("JWT is malformed (expected 3 segments).");
  }
  const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
    string,
    unknown
  >;
}

function extractToken(body: Record<string, unknown>): string {
  for (const key of ["access_token", "token", "jwt"] as const) {
    const value = body[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  throw new Error("Token response missing access_token/token/jwt.");
}

function parseRpcBody(text: string, contentType: string | null): JsonRpcSuccess | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const tryParse = (raw: string): JsonRpcSuccess | null => {
    try {
      return JSON.parse(raw) as JsonRpcSuccess;
    } catch {
      return null;
    }
  };

  if (contentType?.includes("text/event-stream") || trimmed.includes("data:")) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== "[DONE]");

    for (let i = dataLines.length - 1; i >= 0; i -= 1) {
      const parsed = tryParse(dataLines[i]);
      if (parsed) return parsed;
    }
    if (dataLines.length > 0) {
      const joined = tryParse(dataLines.join("\n"));
      if (joined) return joined;
    }
  }

  return tryParse(trimmed);
}

async function postJson(
  url: string,
  body: unknown,
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // ignore
    }
  }
  return { status: res.status, json, text };
}

function getPaymentHeader(headers: Headers): string | null {
  return (
    headers.get("PAYMENT-RESPONSE") ??
    headers.get("payment-response") ??
    headers.get("X-PAYMENT-RESPONSE") ??
    headers.get("x-payment-response")
  );
}

function extractToolPayload(rpc: JsonRpcSuccess | null): unknown {
  if (!rpc?.result) return null;
  const result = rpc.result as Record<string, unknown>;

  if (Array.isArray(result.content)) {
    const texts = result.content
      .filter(
        (c): c is { type: string; text: string } =>
          !!c &&
          typeof c === "object" &&
          (c as { type?: string }).type === "text" &&
          typeof (c as { text?: unknown }).text === "string",
      )
      .map((c) => c.text);
    if (texts.length === 1) {
      try {
        return JSON.parse(texts[0]);
      } catch {
        return texts[0];
      }
    }
    if (texts.length > 1) return texts;
  }

  return result;
}

function findConversationId(value: unknown, depth = 0): string | null {
  if (depth > 6 || value == null) return null;
  if (typeof value === "string") {
    try {
      return findConversationId(JSON.parse(value), depth + 1);
    } catch {
      return null;
    }
  }
  if (typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findConversationId(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.conversation_id === "string" && obj.conversation_id.length > 0) {
    return obj.conversation_id;
  }
  for (const nested of Object.values(obj)) {
    const found = findConversationId(nested, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Estimate USDC cost before calling a paid tool. */
export function estimateToolCostUsdc(
  name: string,
  args: Record<string, unknown> = {},
): number {
  switch (name) {
    case "chat":
      return 0.01;
    case "demographics":
    case "get_demographics":
      return 0.05;
    case "presentation":
      return 0.25;
    case "tool_survey":
    case "surveys_agent":
    case "tool_qual":
      return 0.5;
    case "panel":
    case "create_panel":
      return args.action === "create_and_run" ? 0.6 : 0.5;
    case "payment_confirmation":
      return 0.5;
    default:
      return 0.5;
  }
}

function settleAmountUsdc(settle: unknown, fallback: number): number {
  if (!settle || typeof settle !== "object") return fallback;
  const obj = settle as Record<string, unknown>;

  // Common settle shapes
  for (const key of ["amount", "value", "usdc", "chargedUsdc"] as const) {
    const v = obj[key];
    if (typeof v === "number" && Number.isFinite(v)) {
      // amounts may be atomic (6 decimals) or already USDC
      return v > 1000 ? v / 1e6 : v;
    }
    if (typeof v === "string" && v.trim() && !Number.isNaN(Number(v))) {
      const n = Number(v);
      return n > 1000 ? n / 1e6 : n;
    }
  }

  const req = obj.paymentRequirements ?? obj.requirements;
  if (req && typeof req === "object") {
    const amount = (req as Record<string, unknown>).amount ?? (req as Record<string, unknown>).maxAmountRequired;
    if (typeof amount === "string" || typeof amount === "number") {
      const n = Number(amount);
      if (Number.isFinite(n)) return n > 1000 ? n / 1e6 : n;
    }
  }

  return fallback;
}

function requirePrivateKey(explicit?: `0x${string}`): `0x${string}` {
  const key = (explicit ?? process.env.WALLET_PRIVATE_KEY)?.trim();
  if (!key) {
    throw new Error(
      "WALLET_PRIVATE_KEY is missing. Set it in the environment or pass privateKey to FlashpointMCPClient.",
    );
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error("WALLET_PRIVATE_KEY must be a 0x-prefixed 32-byte hex private key.");
  }
  return key as `0x${string}`;
}

export class FlashpointMCPClient {
  readonly maxBudgetUsdc: number;
  private readonly account: PrivateKeyAccount;
  private readonly clientName: string;

  private jwt: CachedJwt | null = null;
  private jwtPending: Promise<string> | null = null;
  private sessionId: string | null = null;
  private protocolVersion: string = PREFERRED_PROTOCOL_VERSION;
  private sessionReady = false;
  private rpcId = 1;

  private paidFetch: FetchLike | null = null;
  private x402Http: x402HTTPClient | null = null;

  private spentUsdc = 0;
  private authorizedMicros = 0;
  private readonly toolTimeoutMs?: number;
  private readonly calls: SpendCallRecord[] = [];

  constructor(opts: FlashpointMCPClientOptions) {
    this.maxBudgetUsdc = opts.maxBudgetUsdc;
    this.toolTimeoutMs = opts.toolTimeoutMs;
    this.clientName = opts.clientName ?? "flashpoint-mcp-client";
    this.account = privateKeyToAccount(requirePrivateKey(opts.privateKey));
    log.info("fp", "client created", {
      clientName: this.clientName,
      wallet: this.account.address,
      maxBudgetUsdc: this.maxBudgetUsdc,
    });
  }

  get address(): string {
    return this.account.address;
  }

  getSpendSummary(): SpendSummary {
    return {
      spentUsdc: Number(this.spentUsdc.toFixed(6)),
      budgetUsdc: this.maxBudgetUsdc,
      remainingUsdc: Number(Math.max(0, this.maxBudgetUsdc - this.spentUsdc).toFixed(6)),
      calls: [...this.calls],
    };
  }

  async listTools(): Promise<AnthropicTool[]> {
    log.info("fp", "tools/list starting");
    await this.ensureSession();
    const listed = await this.mcpRequest({
      method: "tools/list",
      params: {},
      fetchImpl: fetch,
    });

    if (listed.httpStatus < 200 || listed.httpStatus >= 300 || !listed.rpc || listed.rpc.error) {
      throw new Error(
        `tools/list failed: HTTP ${listed.httpStatus} ${listed.rawText.slice(0, 400)}`,
      );
    }

    const toolsResult = (listed.rpc.result ?? {}) as {
      tools?: Array<{
        name: string;
        description?: string;
        inputSchema?: Record<string, unknown>;
        input_schema?: Record<string, unknown>;
      }>;
    };

    const tools = (toolsResult.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description ?? "",
      input_schema: t.input_schema ?? t.inputSchema ?? { type: "object", properties: {} },
    }));
    log.info("fp", "tools/list ok", { count: tools.length });
    return tools;
  }

  /**
   * Call an MCP tool with x402 payment wrapping and budget enforcement.
   * Budget violations return a structured error string (isError=true) instead of throwing.
   */
  async callTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<CallToolResult> {
    const estimated = estimateToolCostUsdc(name, args);
    log.info("fp", "callTool start", {
      tool: name,
      estimatedUsdc: estimated,
      spentUsdc: this.spentUsdc,
      remainingUsdc: Number((this.maxBudgetUsdc - this.spentUsdc).toFixed(4)),
      argsPreview: log.preview(args, 400),
    });

    if (this.spentUsdc + estimated > this.maxBudgetUsdc + 1e-9) {
      const err = {
        error: "budget_exceeded",
        message: `Calling ${name} (~$${estimated.toFixed(2)}) would exceed maxBudgetUsdc $${this.maxBudgetUsdc.toFixed(2)}. Spent so far: $${this.spentUsdc.toFixed(4)}.`,
        spentUsdc: this.spentUsdc,
        budgetUsdc: this.maxBudgetUsdc,
        estimatedUsdc: estimated,
        tool: name,
      };
      log.warn("fp", "budget_exceeded — refusing tool call", err);
      return {
        content: JSON.stringify(err),
        isError: true,
        chargedUsdc: 0,
      };
    }

    const beforeAuthorization = this.authorizedMicros;
    try {
      await this.ensureSession();
      const { fetchImpl, httpClient } = this.ensurePaidFetch();

      const call = await this.mcpRequest({
        method: "tools/call",
        params: { name, arguments: args },
        fetchImpl,
      });

      if (call.httpStatus < 200 || call.httpStatus >= 300) {
        return this.recordFailure(
          name,
          estimated,
          `HTTP ${call.httpStatus}: ${call.rawText.slice(0, 800)}`,
          this.authorizedMicros > beforeAuthorization,
        );
      }
      if (!call.rpc || call.rpc.error) {
        const msg = call.rpc?.error
          ? `${call.rpc.error.message}`
          : call.rawText.slice(0, 800);
        return this.recordFailure(name, estimated, `RPC error: ${msg}`, this.authorizedMicros > beforeAuthorization);
      }

      const payload = extractToolPayload(call.rpc);
      const settle = this.readSettle(call.headers, call.rpc.result, httpClient);
      // Flashpoint skips settlement on worker failure — only charge on success path.
      const isWorkerError =
        !!call.rpc.result &&
        typeof call.rpc.result === "object" &&
        (call.rpc.result as { isError?: boolean }).isError === true;

      const charged = isWorkerError
        ? 0
        : settleAmountUsdc(settle, (this.authorizedMicros - beforeAuthorization) / 1_000_000 || estimated);

      if (!isWorkerError) {
        this.spentUsdc += charged;
        this.calls.push({
          name,
          estimatedUsdc: estimated,
          chargedUsdc: charged,
          at: new Date().toISOString(),
          success: true,
        });
      } else {
        this.calls.push({
          name,
          estimatedUsdc: estimated,
          chargedUsdc: 0,
          at: new Date().toISOString(),
          success: false,
        });
      }

      const content =
        typeof payload === "string" ? payload : JSON.stringify(payload ?? call.rpc.result);
      const conversationId =
        findConversationId(payload) ?? findConversationId(call.rpc.result);

      log.info("fp", "callTool done", {
        tool: name,
        isError: isWorkerError,
        chargedUsdc: charged,
        spentUsdc: this.spentUsdc,
        conversationId,
        // Keep enough of final_text / public URL for publish parsers when debugging.
        preview: log.preview(content, 1600),
      });

      return {
        content,
        isError: isWorkerError,
        conversationId,
        chargedUsdc: charged,
      };
    } catch (err) {
      return this.recordFailure(
        name,
        estimated,
        err instanceof Error ? err.message : String(err),
        this.authorizedMicros > beforeAuthorization,
      );
    }
  }

  private recordFailure(
    name: string,
    estimated: number,
    message: string,
    paymentUncertain = false,
  ): CallToolResult {
    log.error("fp", "callTool failed", { tool: name, estimated, message });
    this.calls.push({
      name,
      estimatedUsdc: estimated,
      chargedUsdc: 0,
      at: new Date().toISOString(),
      success: false,
    });
    return {
      content: JSON.stringify({ error: "tool_call_failed", tool: name, message }),
      isError: true,
      chargedUsdc: 0,
      paymentUncertain,
    };
  }

  private readSettle(
    headers: Headers,
    rpcResult: unknown,
    httpClient: x402HTTPClient,
  ): unknown {
    const raw = getPaymentHeader(headers);
    if (raw) {
      try {
        return decodePaymentResponseHeader(raw);
      } catch {
        try {
          return httpClient.getPaymentSettleResponse((n) => headers.get(n));
        } catch {
          return raw;
        }
      }
    }
    try {
      return httpClient.getPaymentSettleResponse((n) => headers.get(n));
    } catch {
      // fall through
    }
    if (rpcResult && typeof rpcResult === "object") {
      const obj = rpcResult as Record<string, unknown>;
      return (
        obj._meta ??
        obj["payment-response"] ??
        obj.paymentResponse ??
        null
      );
    }
    return null;
  }

  private ensurePaidFetch(): { fetchImpl: FetchLike; httpClient: x402HTTPClient } {
    if (!this.paidFetch || !this.x402Http) {
      const client = new x402Client();
      registerExactEvmScheme(client, { signer: this.account });
      client.onBeforePaymentCreation(async ({ selectedRequirements }) => {
        const { amount, network, asset } = selectedRequirements;
        const isBase = network === "eip155:8453" || String(network) === "base";
        const isUsdc = asset.toLowerCase() === "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
        const micros = Number(amount);
        if (!isBase || !isUsdc || !Number.isSafeInteger(micros) || micros <= 0 ||
            this.authorizedMicros + micros > Math.round(this.maxBudgetUsdc * 1_000_000)) {
          return { abort: true, reason: "Payment terms exceeded the budget or were not Base USDC." };
        }
        this.authorizedMicros += micros;
      });
      this.paidFetch = wrapFetchWithPayment(fetch, client);
      this.x402Http = new x402HTTPClient(client);
    }
    return { fetchImpl: this.paidFetch, httpClient: this.x402Http };
  }

  private async ensureSession(): Promise<void> {
    await this.ensureJwt();
    if (this.sessionReady) {
      log.debug("fp", "MCP session already ready", {
        sessionId: this.sessionId ? `${this.sessionId.slice(0, 8)}…` : null,
      });
      return;
    }

    log.info("fp", "MCP initialize starting");
    const init = await this.mcpRequest({
      method: "initialize",
      params: {
        protocolVersion: PREFERRED_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: this.clientName, version: "0.1.0" },
      },
      fetchImpl: fetch,
      skipSessionHeaders: true,
    });

    if (init.httpStatus < 200 || init.httpStatus >= 300 || !init.rpc || init.rpc.error) {
      throw new Error(
        `MCP initialize failed: HTTP ${init.httpStatus} ${init.rawText.slice(0, 400)}`,
      );
    }

    const result = (init.rpc.result ?? {}) as Record<string, unknown>;
    this.protocolVersion =
      typeof result.protocolVersion === "string"
        ? result.protocolVersion
        : PREFERRED_PROTOCOL_VERSION;
    this.sessionId =
      init.headers.get("mcp-session-id") ?? init.headers.get("Mcp-Session-Id");

    const initialized = await this.mcpRequest({
      method: "notifications/initialized",
      notification: true,
      fetchImpl: fetch,
    });
    if (![200, 202, 204].includes(initialized.httpStatus)) {
      throw new Error(
        `MCP notifications/initialized failed: HTTP ${initialized.httpStatus}`,
      );
    }

    this.sessionReady = true;
    log.info("fp", "MCP session ready", {
      protocolVersion: this.protocolVersion,
      sessionId: this.sessionId ? `${this.sessionId.slice(0, 8)}…` : null,
    });
  }

  private async ensureJwt(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.jwt && this.jwt.expSec - JWT_REFRESH_SKEW_SEC > now) {
      log.debug("fp", "wallet JWT cache hit", {
        expiresInSec: this.jwt.expSec - now,
      });
      return this.jwt.token;
    }
    this.jwtPending ??= this.refreshJwt(now).finally(() => {
      this.jwtPending = null;
    });
    return this.jwtPending;
  }

  private async refreshJwt(now: number): Promise<string> {
    log.info("fp", "minting wallet JWT");
    const token = await this.mintWalletJwt();
    const payload = decodeJwtPayload(token);
    const expSec =
      typeof payload.exp === "number" ? payload.exp : now + 55 * 60;
    this.jwt = { token, expSec };
    // New JWT may require a fresh MCP session.
    this.sessionReady = false;
    this.sessionId = null;
    log.info("fp", "wallet JWT minted", {
      expiresInSec: expSec - now,
      // never log the token itself
    });
    return token;
  }

  private async mintWalletJwt(): Promise<string> {
    const challengePaths = [
      `${AUTH_BASE}/auth/wallet/challenge`,
      `${AUTH_BASE}/api/v1/auth/wallet/challenge`,
    ];
    const tokenPaths = [
      `${AUTH_BASE}/auth/wallet/token`,
      `${AUTH_BASE}/api/v1/auth/wallet/token`,
    ];

    let challenge: Record<string, unknown> | null = null;
    let challengeIdx = 0;

    for (let i = 0; i < challengePaths.length; i += 1) {
      const { status, json, text } = await postJson(challengePaths[i], {
        address: this.account.address,
      });
      if (status === 404 && i === 0) continue;
      if (status < 200 || status >= 300) {
        throw new Error(`Wallet challenge failed (${status}): ${text.slice(0, 400)}`);
      }
      challenge = json;
      challengeIdx = i;
      break;
    }
    if (!challenge) throw new Error("No wallet challenge endpoint responded.");

    const nonce = challenge.nonce;
    const messageToSign = challenge.message_to_sign;
    if (typeof nonce !== "string" || typeof messageToSign !== "string") {
      throw new Error("Challenge missing nonce or message_to_sign.");
    }

    const signature = await this.account.signMessage({ message: messageToSign });
    const { status, json, text } = await postJson(tokenPaths[challengeIdx], {
      address: this.account.address,
      nonce,
      signature,
    });
    if (status < 200 || status >= 300) {
      throw new Error(`Wallet token failed (${status}): ${text.slice(0, 400)}`);
    }

    const token = extractToken(json);
    const payload = decodeJwtPayload(token);
    if (payload.kind !== "wallet") {
      throw new Error(`Expected JWT kind=wallet, got ${String(payload.kind)}`);
    }
    const jwtAddress =
      typeof payload.address === "string" ? payload.address.toLowerCase() : "";
    if (jwtAddress !== this.account.address.toLowerCase()) {
      throw new Error(
        `JWT address ${jwtAddress} does not match signer ${this.account.address}`,
      );
    }
    return token;
  }

  /** Survey REST accepts a separate provider-issued bearer when configured. */
  async restGet(path: string): Promise<{
    ok: boolean;
    status: number;
    json: unknown;
    text: string;
  }> {
    const url = new URL(path, AUTH_BASE);
    if (url.origin !== AUTH_BASE) throw new Error("Flashpoint REST URL must use the Flashpoint API origin.");
    const bearer = process.env.FLASHPOINT_SURVEYS_BEARER_TOKEN?.trim() || await this.ensureJwt();
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${bearer}`,
      },
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    log.info("fp", "REST GET done", {
      status: res.status,
    });
    return { ok: res.ok, status: res.status, json, text };
  }

  private async mcpRequest(opts: {
    method: string;
    params?: Record<string, unknown>;
    fetchImpl: FetchLike;
    notification?: boolean;
    skipSessionHeaders?: boolean;
  }): Promise<McpResponse> {
    const bearer = await this.ensureJwt();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${bearer}`,
    };
    if (!opts.skipSessionHeaders) {
      if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
      if (this.protocolVersion) headers["MCP-Protocol-Version"] = this.protocolVersion;
    }

    const body: Record<string, unknown> = {
      jsonrpc: "2.0",
      method: opts.method,
    };
    if (!opts.notification) {
      body.id = this.rpcId++;
    }
    if (opts.params !== undefined) {
      body.params = opts.params;
    }

    const res = await opts.fetchImpl(MCP_URL, {
      method: "POST",
      signal: this.toolTimeoutMs ? AbortSignal.timeout(this.toolTimeoutMs) : undefined,
      headers,
      body: JSON.stringify(body),
    });
    const rawText = await res.text();
    const rpc = parseRpcBody(rawText, res.headers.get("content-type"));
    return { httpStatus: res.status, headers: res.headers, rpc, rawText };
  }
}
