import { NextResponse } from "next/server";
import { ownerAccessResponse, requireOwnerId } from "@/server/ownerAccess";
import { findOwnedShop, saveOwnedShop, shopProfileSchema } from "@/server/shops";

export async function GET() {
  try {
    return NextResponse.json({ shop: await findOwnedShop(await requireOwnerId()) });
  } catch (error) {
    return ownerAccessResponse(error) ??
      NextResponse.json({ error: "Could not load your shop." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const owner = await requireOwnerId();
    const data = shopProfileSchema.safeParse(await request.json().catch(() => null));
    if (!data.success) {
      return NextResponse.json({ error: data.error.issues[0].message }, { status: 400 });
    }

    return NextResponse.json({ shop: await saveOwnedShop(owner, data.data) });
  } catch (error) {
    return ownerAccessResponse(error) ??
      NextResponse.json({ error: "Could not save your shop." }, { status: 500 });
  }
}
