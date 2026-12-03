import { NextResponse } from "next/server";
import { claimByResponseId, type ClaimResult } from "@/server/claim";

function respond(result: ClaimResult) {
  const status = result.ok ? 200 : {
    MISSING_RESPONSE_ID: 400,
    UNKNOWN_RESPONSE: 404,
    VERIFY_UNAVAILABLE: 503,
    OFFER_LIMIT: 410,
  }[result.code];
  return NextResponse.json(result, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return respond(await claimByResponseId(params.get("response_id"), params.get("campaign")));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { response_id?: unknown; campaign?: unknown } | null;
  const responseId = typeof body?.response_id === "string" ? body.response_id : null;
  const claimKey = typeof body?.campaign === "string" ? body.campaign : null;
  return respond(await claimByResponseId(responseId, claimKey));
}
