import { NextResponse } from "next/server";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { redeemPromoCode } from "@/server/claim";

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const body = await request.json().catch(() => null) as { promoCode?: unknown } | null;
    const code = typeof body?.promoCode === "string" ? body.promoCode.trim().toUpperCase() : "";
    if (!/^SP-(?:[A-F0-9]{6}|[A-F0-9]{12})$/.test(code)) {
      return NextResponse.json({ error: "Enter a valid ShelfPulse code." }, { status: 400 });
    }

    return await redeemPromoCode(code, shop.id)
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "This code is unknown or already redeemed." }, { status: 409 });
  } catch (error) {
    return ownerAccessResponse(error) ??
      NextResponse.json({ error: "Could not redeem promo." }, { status: 500 });
  }
}
