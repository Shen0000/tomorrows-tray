import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { refreshResearchJob, ResearchUnavailableError } from "@/server/research/jobs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const shop = await requireOwnedShop();
    const { id } = await params;
    const job = /^[a-z0-9]{1,64}$/.test(id) ? await refreshResearchJob(shop.id, id) : null;
    return job
      ? NextResponse.json({ job })
      : NextResponse.json({ error: "Research job not found." }, { status: 404 });
  } catch (error) {
    const access = ownerAccessResponse(error);
    if (access) return access;
    if (error instanceof ResearchUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
    log.warn("research", "survey sync failed", { error: String(error) });
    return NextResponse.json({ error: "Could not sync the survey. Try again shortly." }, { status: 502 });
  }
}
