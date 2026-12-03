import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { log } from "@/lib/log";
import { createWasteLog, listWasteLogsToday } from "@/server/waste";

export async function GET() {
  try {
    log.info("api", "GET /api/waste");
    const logs = await listWasteLogsToday();
    return NextResponse.json({ logs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/waste 500", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as unknown;
    log.info("api", "POST /api/waste", { body });
    const row = await createWasteLog(
      body as Parameters<typeof createWasteLog>[0],
    );
    return NextResponse.json({ log: row }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError) {
      log.warn("api", "POST /api/waste invalid", err.flatten());
      return NextResponse.json(
        { error: "Invalid waste log", details: err.flatten() },
        { status: 400 },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "POST /api/waste 500", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
