import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { ORCHESTRATOR_MODEL } from "@/lib/orchestrator";
import { log } from "@/lib/log";
import { createWasteLog, createWasteLogSchema, wasteStatusSchema } from "./waste";
import type { ShopProfile } from "./shops";

const parsedEntrySchema = z.object({
  itemName: z.string().trim().min(1).max(120),
  status: wasteStatusSchema,
  quantity: z.number().int().positive().max(10_000).optional(),
});

const parseResultSchema = z.object({
  entries: z.array(parsedEntrySchema).max(20),
  ambiguous: z.array(z.string()).default([]),
  notes: z.string().optional(),
});

export type WasteParseResult = {
  ok: boolean;
  created: { id: string; itemName: string; status: string; quantity: number }[];
  ambiguous: string[];
  notes?: string;
  error?: string;
};

function matchMenuItem(raw: string, menuItems: string[]): string | null {
  const needle = raw.trim().toLowerCase();
  const exact = menuItems.find((item) => item.toLowerCase() === needle);
  if (exact) return exact;
  const partial = menuItems.filter(
    (item) => item.toLowerCase().includes(needle) || needle.includes(item.toLowerCase()),
  );
  return partial.length === 1 ? partial[0]! : null;
}

function localParse(text: string, menuItems: string[]) {
  const entries: z.infer<typeof parsedEntrySchema>[] = [];
  const ambiguous: string[] = [];
  const chunks = text.split(/[,;\n]+/).map((c) => c.trim()).filter(Boolean);

  for (const chunk of chunks) {
    const soldOut = /\b(sold\s*out|out of|o\.?o\.?s\.?)\b/i.test(chunk);
    const leftover = /\b(leftover|left over|remaining|waste|unsold)\b/i.test(chunk);
    if (!soldOut && !leftover) {
      ambiguous.push(chunk);
      continue;
    }
    const qtyMatch = chunk.match(/\b(\d{1,4})\b/);
    const status = soldOut ? "SOLD_OUT" as const : "LEFTOVER" as const;
    const withoutStatus = chunk
      .replace(/\b(sold\s*out|out of|o\.?o\.?s\.?|leftover|left over|remaining|waste|unsold)\b/gi, " ")
      .replace(/\b\d{1,4}\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const itemName = matchMenuItem(withoutStatus, menuItems);
    if (!itemName) {
      ambiguous.push(chunk);
      continue;
    }
    entries.push({
      itemName,
      status,
      quantity: status === "SOLD_OUT" ? 1 : Number(qtyMatch?.[1] ?? 1),
    });
  }

  return { entries, ambiguous, notes: undefined as string | undefined };
}

async function claudeParse(text: string, shop: ShopProfile): Promise<z.infer<typeof parseResultSchema>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || process.env.MOCK_FLASHPOINT === "1") return localParse(text, shop.menuItems);

  const anthropic = new Anthropic({ apiKey });
  const message = await anthropic.messages.create({
    model: ORCHESTRATOR_MODEL,
    max_tokens: 800,
    system: [
      "Extract bakery waste / sellout logs from the owner message.",
      "Return ONLY JSON: {\"entries\":[{\"itemName\":\"...\",\"status\":\"LEFTOVER\"|\"SOLD_OUT\",\"quantity\":number?}],\"ambiguous\":[\"...\"],\"notes\":\"...\"}.",
      "itemName must be one of the provided menu items (exact spelling). Put unclear phrases in ambiguous.",
      "SOLD_OUT quantity is optional (default 1). LEFTOVER should include quantity when present.",
    ].join(" "),
    messages: [
      {
        role: "user",
        content: JSON.stringify({
          menuItems: shop.menuItems,
          message: text,
        }),
      },
    ],
  });

  const raw = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? raw;
  try {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    const json = JSON.parse(start >= 0 ? candidate.slice(start, end + 1) : candidate) as unknown;
    const parsed = parseResultSchema.parse(json);
    const entries = parsed.entries.flatMap((entry) => {
      const itemName = matchMenuItem(entry.itemName, shop.menuItems);
      if (!itemName) return [];
      return [{
        ...entry,
        itemName,
        quantity: entry.status === "SOLD_OUT" ? 1 : entry.quantity ?? 1,
      }];
    });
    return { ...parsed, entries };
  } catch (err) {
    log.warn("waste", "claude parse failed — local fallback", {
      error: err instanceof Error ? err.message : String(err),
    });
    return localParse(text, shop.menuItems);
  }
}

export async function parseAndCreateWasteLogs(
  shop: ShopProfile,
  text: string,
): Promise<WasteParseResult> {
  const trimmed = text.trim();
  if (trimmed.length < 3) {
    return { ok: false, created: [], ambiguous: [], error: "Enter a short waste note." };
  }

  const parsed = await claudeParse(trimmed, shop);
  const created: WasteParseResult["created"] = [];
  for (const entry of parsed.entries) {
    const input = createWasteLogSchema.parse({
      itemName: entry.itemName,
      status: entry.status,
      quantity: entry.status === "SOLD_OUT" ? 1 : entry.quantity ?? 1,
    });
    const row = await createWasteLog(input, shop.id);
    created.push({
      id: row.id,
      itemName: row.itemName,
      status: row.status,
      quantity: row.quantity,
    });
  }

  return {
    ok: created.length > 0 || parsed.ambiguous.length > 0,
    created,
    ambiguous: parsed.ambiguous,
    notes: parsed.notes,
    error: created.length === 0 && parsed.ambiguous.length === 0
      ? "Could not find leftover or sold-out items to log."
      : undefined,
  };
}
