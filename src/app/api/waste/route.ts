import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { log } from "@/lib/log";
import { createWasteLog, listWasteLogsInRange } from "@/server/waste";

export async function GET(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const rawDays = new URL(request.url).searchParams.get("days");
    const days = rawDays ? Number(rawDays) : 1;
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      return NextResponse.json({ error: "days must be an integer from 1 to 90." }, { status: 400 });
    }
    log.info("api", "GET /api/waste", { days });
    const logs = await listWasteLogsInRange(shop.id, { days });
    return NextResponse.json({ logs, days });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/waste 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const body = (await request.json()) as unknown;
    log.info("api", "POST /api/waste", { body });
    const row = await createWasteLog(
      body as Parameters<typeof createWasteLog>[0],
      shop.id,
    );
    return NextResponse.json({ log: row }, { status: 201 });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    if (err instanceof ZodError) {
      log.warn("api", "POST /api/waste invalid", err.flatten());
      return NextResponse.json(
        { error: "Invalid waste log", details: err.flatten() },
        { status: 400 },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "POST /api/waste 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
