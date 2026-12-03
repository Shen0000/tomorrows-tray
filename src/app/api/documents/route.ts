import { NextResponse } from "next/server";
import { log } from "@/lib/log";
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
    const access = ownerAccessResponse(error);
    if (access) return access;
    log.error("documents", "Upload failed", {
      name: error instanceof Error ? error.name : undefined,
      code: error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined,
    });
    return NextResponse.json({ error: "Could not save the document." }, { status: 500 });
  }
}
