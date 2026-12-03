import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json(
    { ok: false, error: "Promos are disabled.", code: "PROMOS_DISABLED" },
    { status: 410 },
  );
}

export async function POST() {
  return NextResponse.json(
    { ok: false, error: "Promos are disabled.", code: "PROMOS_DISABLED" },
    { status: 410 },
  );
}
