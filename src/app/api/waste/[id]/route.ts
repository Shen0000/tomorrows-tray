import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { log } from "@/lib/log";
import {
  WasteLogNotFoundError,
  deleteWasteLog,
  updateWasteLog,
} from "@/server/waste";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  try {
    const shop = await requireOwnedShop();
    const { id } = await params;
    const body = (await request.json()) as unknown;
    log.info("api", "PATCH /api/waste/[id]", { id, body });
    const row = await updateWasteLog(shop.id, id, body as Parameters<typeof updateWasteLog>[2]);
    return NextResponse.json({ log: row });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    if (err instanceof WasteLogNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid waste log update", details: err.flatten() },
        { status: 400 },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "PATCH /api/waste/[id] 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const shop = await requireOwnedShop();
    const { id } = await params;
    log.info("api", "DELETE /api/waste/[id]", { id });
    await deleteWasteLog(shop.id, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    if (err instanceof WasteLogNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "DELETE /api/waste/[id] 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
