import { NextResponse } from "next/server";
import { DocumentInputError, listBusinessDocuments, saveBusinessDocument } from "@/server/documents";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";

export async function GET() {
  try {
    const shop = await requireOwnedShop();
    return NextResponse.json({ documents: await listBusinessDocuments(shop.id) });
  } catch (error) {
    return ownerAccessResponse(error) ??
      NextResponse.json({ error: "Could not load your documents." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const document = await saveBusinessDocument(shop.id, request);
    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    if (error instanceof DocumentInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return ownerAccessResponse(error) ??
      NextResponse.json({ error: "Could not save the document." }, { status: 500 });
  }
}
