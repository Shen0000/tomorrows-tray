import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { z } from "zod";
import { log } from "@/lib/log";
import { parseAndCreateWasteLogs } from "@/server/wasteParse";

const bodySchema = z.object({
  text: z.string().trim().min(3).max(2_000),
});

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const { text } = bodySchema.parse(await request.json());
    log.info("api", "POST /api/waste/parse", { shopId: shop.id, chars: text.length });
    const result = await parseAndCreateWasteLogs(shop, text);
    if (!result.ok && result.created.length === 0) {
      return NextResponse.json(result, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid body", details: err.flatten() }, { status: 400 });
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "POST /api/waste/parse 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
