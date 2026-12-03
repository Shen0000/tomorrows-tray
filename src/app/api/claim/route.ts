import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { claimByResponseId } from "@/server/claim";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const responseId = searchParams.get("response_id");
  log.info("api", "GET /api/claim", { responseId });
  const result = await claimByResponseId(responseId);
  if (!result.ok) {
    const status =
      result.code === "MISSING_RESPONSE_ID"
        ? 400
        : result.code === "UNKNOWN_RESPONSE"
          ? 404
          : 400;
    log.warn("api", `GET /api/claim → ${status}`, { code: result.code });
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  let responseId: string | null = null;
  try {
    const body = (await request.json()) as { response_id?: string };
    responseId = body.response_id ?? null;
  } catch {
    responseId = null;
  }

  log.info("api", "POST /api/claim", { responseId });
  const result = await claimByResponseId(responseId);
  if (!result.ok) {
    const status =
      result.code === "MISSING_RESPONSE_ID"
        ? 400
        : result.code === "UNKNOWN_RESPONSE"
          ? 404
          : 400;
    log.warn("api", `POST /api/claim → ${status}`, { code: result.code });
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}
