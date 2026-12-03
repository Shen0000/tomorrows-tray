/**
 * Flashpoint MCP tool_survey replies are often a JSON envelope whose real
 * agent prose lives in result.final_text (sometimes fenced ```json).
 * Gate detection / publish evidence / analytics parsing must read that text.
 */

function collectStrings(value: unknown, depth: number, out: string[]) {
  if (depth > 8 || value == null) return;
  if (typeof value === "string") {
    out.push(value);
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        collectStrings(JSON.parse(trimmed), depth + 1, out);
      } catch {
        /* plain text */
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, depth + 1, out);
    return;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of ["final_text", "message", "text", "content", "output", "reply"] as const) {
      if (key in obj) collectStrings(obj[key], depth + 1, out);
    }
    for (const nested of Object.values(obj)) {
      if (typeof nested === "object" && nested) collectStrings(nested, depth + 1, out);
    }
  }
}

/** Flatten MCP envelopes so regexes see agent prose + inner JSON. */
export function unwrapFlashpointAgentText(content: string): string {
  if (!content) return "";
  const chunks = [content];
  try {
    collectStrings(JSON.parse(content), 0, chunks);
  } catch {
    /* not JSON */
  }
  return chunks.join("\n");
}

/**
 * Prefer JSON from final_text / fenced blocks inside an MCP envelope.
 * Falls back to the first parseable object in the unwrapped text.
 */
export function extractFlashpointAgentJson(content: string): unknown | null {
  if (!content) return null;

  const tryParse = (raw: string): unknown | null => {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced?.[1] ?? raw).trim();
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      /* continue */
    }
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as unknown;
      } catch {
        return null;
      }
    }
    return null;
  };

  try {
    const envelope = JSON.parse(content) as unknown;
    if (envelope && typeof envelope === "object") {
      const result = (envelope as { result?: unknown }).result;
      if (result && typeof result === "object") {
        const finalText = (result as { final_text?: unknown }).final_text;
        if (typeof finalText === "string") {
          const fromFinal = tryParse(finalText);
          if (fromFinal && typeof fromFinal === "object" && !("task_name" in (fromFinal as object))) {
            return fromFinal;
          }
        }
      }
    }
  } catch {
    /* plain / non-envelope */
  }

  const unwrapped = unwrapFlashpointAgentText(content);
  const parsed = tryParse(unwrapped);
  if (parsed && typeof parsed === "object" && !("task_name" in (parsed as object))) {
    return parsed;
  }
  return tryParse(content);
}
