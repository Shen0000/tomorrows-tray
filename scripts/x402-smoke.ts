/**
 * Flashpoint MCP + x402 wallet smoke test.
 *
 * Phases:
 *  1. Wallet JWT auth (EIP-191 challenge)
 *  2. MCP Streamable HTTP handshake + tools/list
 *  3. Paid demographics tools/call via x402 USDC on Base
 */
import { config as loadEnv } from "dotenv";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodePaymentResponseHeader,
  wrapFetchWithPayment,
  x402Client,
  x402HTTPClient,
} from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

loadEnv();

const AUTH_BASE = "https://api.flashpoint.ai";
const MCP_URL = "https://api.flashpoint.ai/mcp";
const PREFERRED_PROTOCOL_VERSION = "2025-11-25";
const DEMOGRAPHICS_LOCATION = "Amherst, MA";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS_DIR = path.resolve(__dirname, "..", "artifacts");

type JsonRpcId = string | number;
type FetchLike = typeof fetch;

interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id?: JsonRpcId | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface McpRequestOptions {
  method: string;
  params?: Record<string, unknown>;
  id?: JsonRpcId;
  bearer: string;
  sessionId?: string | null;
  protocolVersion?: string | null;
  fetchImpl?: FetchLike;
  notification?: boolean;
}

interface McpResponse {
  httpStatus: number;
  headers: Headers;
  rpc: JsonRpcSuccess | null;
  rawText: string;
}

class SmokeError extends Error {
  constructor(
    readonly phase: string,
    message: string,
    readonly detail?: unknown,
  ) {
    super(`[${phase}] ${message}`);
    this.name = "SmokeError";
  }
}

function fail(phase: string, message: string, detail?: unknown): never {
  throw new SmokeError(phase, message, detail);
}

function log(phase: string, message: string, extra?: unknown): void {
  if (extra === undefined) {
    console.log(`✓ [${phase}] ${message}`);
    return;
  }
  console.log(`✓ [${phase}] ${message}`);
  console.dir(extra, { depth: 6 });
}

function requirePrivateKey(): `0x${string}` {
  const key = process.env.WALLET_PRIVATE_KEY?.trim();
  if (!key) {
    fail(
      "env",
      "WALLET_PRIVATE_KEY is missing. Copy .env.example to .env and set a Base-funded key.",
    );
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    fail("env", "WALLET_PRIVATE_KEY must be a 0x-prefixed 32-byte hex private key.");
  }
  return key as `0x${string}`;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length < 2) {
    fail("auth", "JWT is malformed (expected 3 segments).");
  }
  const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
  try {
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;
  } catch (err) {
    fail("auth", "Failed to decode JWT payload.", err);
  }
}

function extractToken(body: Record<string, unknown>): string {
  for (const key of ["access_token", "token", "jwt"] as const) {
    const value = body[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  fail("auth", "Token response missing access_token/token/jwt.", body);
}

async function postJson(
  url: string,
  body: unknown,
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // leave json empty; caller may fail on status
    }
  }
  return { status: res.status, json, text };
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

    // Some servers concatenate multi-line data frames
    if (dataLines.length > 0) {
      const joined = tryParse(dataLines.join("\n"));
      if (joined) return joined;
    }
  }

  return tryParse(trimmed);
}

async function mcpRequest(opts: McpRequestOptions): Promise<McpResponse> {
  const {
    method,
    params,
    id,
    bearer,
    sessionId,
    protocolVersion,
    fetchImpl = fetch,
    notification = false,
  } = opts;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${bearer}`,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;

  const body: Record<string, unknown> = {
    jsonrpc: "2.0",
    method,
  };
  if (!notification) {
    body.id = id ?? 1;
  }
  if (params !== undefined) {
    body.params = params;
  }

  const res = await fetchImpl(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  const rpc = parseRpcBody(rawText, res.headers.get("content-type"));

  return {
    httpStatus: res.status,
    headers: res.headers,
    rpc,
    rawText,
  };
}

async function walletAuth(account: PrivateKeyAccount): Promise<string> {
  const challengePaths = [
    `${AUTH_BASE}/auth/wallet/challenge`,
    `${AUTH_BASE}/api/v1/auth/wallet/challenge`,
  ];
  const tokenPaths = [
    `${AUTH_BASE}/auth/wallet/token`,
    `${AUTH_BASE}/api/v1/auth/wallet/token`,
  ];

  let challenge: Record<string, unknown> | null = null;
  let challengeIdx = -1;

  for (let i = 0; i < challengePaths.length; i += 1) {
    const { status, json, text } = await postJson(challengePaths[i], {
      address: account.address,
    });
    if (status === 404 && i === 0) {
      console.log("[auth] /auth/wallet/challenge returned 404; trying /api/v1 fallback…");
      continue;
    }
    if (status < 200 || status >= 300) {
      fail("auth", `Challenge failed (${status}).`, text.slice(0, 500));
    }
    challenge = json;
    challengeIdx = i;
    break;
  }

  if (!challenge) {
    fail("auth", "No challenge endpoint responded successfully.");
  }

  const nonce = challenge.nonce;
  const messageToSign = challenge.message_to_sign;
  if (typeof nonce !== "string" || typeof messageToSign !== "string") {
    fail("auth", "Challenge missing nonce or message_to_sign.", challenge);
  }

  const signature = await account.signMessage({ message: messageToSign });

  const tokenUrl = tokenPaths[challengeIdx] ?? tokenPaths[0];
  const { status, json, text } = await postJson(tokenUrl, {
    address: account.address,
    nonce,
    signature,
  });
  if (status < 200 || status >= 300) {
    fail("auth", `Token exchange failed (${status}).`, text.slice(0, 500));
  }

  const token = extractToken(json);
  const payload = decodeJwtPayload(token);

  if (payload.kind !== "wallet") {
    fail("auth", `Expected JWT kind=wallet, got ${String(payload.kind)}.`, payload);
  }

  const jwtAddress =
    typeof payload.address === "string" ? payload.address.toLowerCase() : "";
  if (jwtAddress !== account.address.toLowerCase()) {
    fail(
      "auth",
      `JWT address ${jwtAddress} does not match signer ${account.address}.`,
      payload,
    );
  }

  log("auth", `Wallet JWT minted for ${account.address}`, {
    user_id: payload.user_id,
    team_id: payload.team_id,
    exp: payload.exp,
  });

  return token;
}

async function mcpHandshake(bearer: string): Promise<{
  sessionId: string | null;
  protocolVersion: string;
  tools: Array<{ name: string; description?: string; inputSchema?: unknown }>;
}> {
  const init = await mcpRequest({
    method: "initialize",
    id: 1,
    bearer,
    params: {
      protocolVersion: PREFERRED_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "flashpoint-x402-smoke", version: "0.1.0" },
    },
  });

  if (init.httpStatus < 200 || init.httpStatus >= 300) {
    fail(
      "mcp-init",
      `initialize HTTP ${init.httpStatus}`,
      init.rawText.slice(0, 800),
    );
  }
  if (!init.rpc || init.rpc.error) {
    fail("mcp-init", "initialize RPC error.", init.rpc ?? init.rawText.slice(0, 800));
  }

  const result = (init.rpc.result ?? {}) as Record<string, unknown>;
  const negotiated =
    typeof result.protocolVersion === "string"
      ? result.protocolVersion
      : PREFERRED_PROTOCOL_VERSION;
  const sessionId =
    init.headers.get("mcp-session-id") ?? init.headers.get("Mcp-Session-Id");

  log("mcp-init", `Negotiated protocol ${negotiated}`, {
    sessionId: sessionId ?? "(none)",
    serverInfo: result.serverInfo,
  });

  const initialized = await mcpRequest({
    method: "notifications/initialized",
    bearer,
    sessionId,
    protocolVersion: negotiated,
    notification: true,
  });

  // Spec: 202 Accepted with empty body; some servers may return 200/204.
  if (![200, 202, 204].includes(initialized.httpStatus)) {
    fail(
      "mcp-init",
      `notifications/initialized HTTP ${initialized.httpStatus}`,
      initialized.rawText.slice(0, 500),
    );
  }
  log("mcp-init", `notifications/initialized → HTTP ${initialized.httpStatus}`);

  const listed = await mcpRequest({
    method: "tools/list",
    id: 2,
    bearer,
    sessionId,
    protocolVersion: negotiated,
    params: {},
  });

  if (listed.httpStatus < 200 || listed.httpStatus >= 300) {
    fail(
      "mcp-list",
      `tools/list HTTP ${listed.httpStatus}`,
      listed.rawText.slice(0, 800),
    );
  }
  if (!listed.rpc || listed.rpc.error) {
    fail("mcp-list", "tools/list RPC error.", listed.rpc ?? listed.rawText.slice(0, 800));
  }

  const toolsResult = (listed.rpc.result ?? {}) as {
    tools?: Array<{ name: string; description?: string; inputSchema?: unknown }>;
  };
  const tools = toolsResult.tools ?? [];
  const names = tools.map((t) => t.name);

  await mkdir(ARTIFACTS_DIR, { recursive: true });
  await writeFile(
    path.join(ARTIFACTS_DIR, "tools-list.json"),
    JSON.stringify(listed.rpc.result, null, 2),
  );

  if (!names.includes("demographics")) {
    fail("mcp-list", "tools/list missing demographics.", names);
  }

  log("mcp-list", `Found ${names.length} tools`, names);
  return { sessionId, protocolVersion: negotiated, tools };
}

function getPaymentHeader(headers: Headers): string | null {
  return (
    headers.get("PAYMENT-RESPONSE") ??
    headers.get("payment-response") ??
    headers.get("X-PAYMENT-RESPONSE") ??
    headers.get("x-payment-response")
  );
}

function softCheckDemographicsPayload(payload: unknown): boolean {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
  const lowered = text.toLowerCase();
  const needles = [
    "population",
    "age",
    "income",
    "education",
    "gender",
    "census",
    "amherst",
  ];
  return needles.some((n) => lowered.includes(n)) && text.trim().length > 20;
}

function extractToolPayload(rpc: JsonRpcSuccess | null): unknown {
  if (!rpc?.result) return null;
  const result = rpc.result as Record<string, unknown>;

  // Common MCP content shape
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

async function paidDemographics(
  account: PrivateKeyAccount,
  bearer: string,
  sessionId: string | null,
  protocolVersion: string,
): Promise<void> {
  const client = new x402Client();
  registerExactEvmScheme(client, { signer: account });
  const fetchWithPayment = wrapFetchWithPayment(fetch, client);
  const httpClient = new x402HTTPClient(client);

  const call = await mcpRequest({
    method: "tools/call",
    id: 3,
    bearer,
    sessionId,
    protocolVersion,
    fetchImpl: fetchWithPayment,
    params: {
      name: "demographics",
      arguments: { location: DEMOGRAPHICS_LOCATION },
    },
  });

  if (call.httpStatus < 200 || call.httpStatus >= 300) {
    fail(
      "x402",
      `demographics HTTP ${call.httpStatus}`,
      call.rawText.slice(0, 1000),
    );
  }
  if (!call.rpc || call.rpc.error) {
    fail("x402", "demographics RPC error.", call.rpc ?? call.rawText.slice(0, 1000));
  }

  const payload = extractToolPayload(call.rpc);
  if (payload == null || (typeof payload === "object" && Object.keys(payload as object).length === 0)) {
    fail("x402", "demographics returned empty payload.", call.rpc);
  }

  await mkdir(ARTIFACTS_DIR, { recursive: true });
  await writeFile(
    path.join(ARTIFACTS_DIR, "demographics.json"),
    JSON.stringify(call.rpc.result, null, 2),
  );

  const softOk = softCheckDemographicsPayload(payload);
  if (!softOk) {
    console.warn(
      "[x402] Warning: payload did not soft-match census-like keywords; inspect artifacts/demographics.json",
    );
  }

  const rawPaymentHeader = getPaymentHeader(call.headers);
  let settleReceipt: unknown = null;

  if (rawPaymentHeader) {
    try {
      settleReceipt = decodePaymentResponseHeader(rawPaymentHeader);
    } catch {
      try {
        settleReceipt = httpClient.getPaymentSettleResponse((name) =>
          call.headers.get(name),
        );
      } catch {
        settleReceipt = rawPaymentHeader;
      }
    }
  } else {
    try {
      settleReceipt = httpClient.getPaymentSettleResponse((name) =>
        call.headers.get(name),
      );
    } catch {
      // leave null
    }
  }

  if (settleReceipt == null) {
    // MCP may put payment meta on the JSON-RPC result; accept that as a fallback signal.
    const resultObj = call.rpc.result as Record<string, unknown> | undefined;
    const meta =
      resultObj && typeof resultObj === "object"
        ? ((resultObj._meta as Record<string, unknown> | undefined) ??
          (resultObj["payment-response"] as unknown) ??
          resultObj.paymentResponse)
        : undefined;
    if (meta != null) {
      settleReceipt = meta;
    }
  }

  if (settleReceipt == null) {
    fail(
      "x402",
      "Missing PAYMENT-RESPONSE / settlement receipt. Payment may not have settled.",
      {
        headerNames: [...call.headers.keys()],
        rpcKeys:
          call.rpc.result && typeof call.rpc.result === "object"
            ? Object.keys(call.rpc.result as object)
            : typeof call.rpc.result,
      },
    );
  }

  log("x402", `demographics for "${DEMOGRAPHICS_LOCATION}" succeeded`, {
    softCensusMatch: softOk,
    settleReceipt,
    payloadPreview:
      typeof payload === "string"
        ? payload.slice(0, 400)
        : JSON.stringify(payload).slice(0, 400),
  });
}

async function main(): Promise<void> {
  console.log("Flashpoint MCP + x402 smoke test\n");

  const privateKey = requirePrivateKey();
  const account = privateKeyToAccount(privateKey);
  console.log(`Signer: ${account.address}\n`);

  const bearer = await walletAuth(account);
  const { sessionId, protocolVersion } = await mcpHandshake(bearer);
  await paidDemographics(account, bearer, sessionId, protocolVersion);

  console.log("\nAll phases passed.");
  console.log(`Artifacts written to ${ARTIFACTS_DIR}`);
}

main().catch((err) => {
  if (err instanceof SmokeError) {
    console.error(`\n✗ ${err.message}`);
    if (err.detail !== undefined) {
      console.error("Detail:");
      console.dir(err.detail, { depth: 6 });
    }
  } else {
    console.error("\n✗ Unexpected error:");
    console.error(err);
  }
  process.exit(1);
});
