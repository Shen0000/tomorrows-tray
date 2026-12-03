/**
 * Server-side verbose logging for ShelfPulse / Flashpoint flows.
 * Never log secrets (API keys, private keys, JWTs).
 */

type LogMeta = Record<string, unknown>;

function preview(value: unknown, max = 500): string {
  const text =
    typeof value === "string" ? value : JSON.stringify(value, null, 0) ?? String(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

function write(
  level: "debug" | "info" | "warn" | "error",
  scope: string,
  message: string,
  meta?: LogMeta,
): void {
  const prefix = `[shelfpulse:${scope}]`;
  const payload = meta && Object.keys(meta).length ? meta : undefined;
  if (level === "error") {
    console.error(prefix, message, payload ?? "");
  } else if (level === "warn") {
    console.warn(prefix, message, payload ?? "");
  } else {
    console.log(prefix, message, payload ?? "");
  }
}

export const log = {
  debug: (scope: string, message: string, meta?: LogMeta) =>
    write("debug", scope, message, meta),
  info: (scope: string, message: string, meta?: LogMeta) =>
    write("info", scope, message, meta),
  warn: (scope: string, message: string, meta?: LogMeta) =>
    write("warn", scope, message, meta),
  error: (scope: string, message: string, meta?: LogMeta) =>
    write("error", scope, message, meta),
  preview,
};
