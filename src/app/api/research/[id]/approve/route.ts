import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { approveResearchJob, ResearchUnavailableError } from "@/server/research/jobs";

// Claude orchestrator + Flashpoint tool_survey (build + confirms) can run several minutes.
export const maxDuration = 2000;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const shop = await requireOwnedShop();
    const { id } = await params;
    const job = /^[a-z0-9]{1,64}$/.test(id) ? await approveResearchJob(shop.id, id) : null;
    if (!job) return NextResponse.json({ error: "Research job not found." }, { status: 404 });
    if (job.status === "AWAITING_APPROVAL" || job.status === "FAILED") {
      return NextResponse.json({ job, error: job.flashpoint?.message ?? "This plan could not run. Create a new plan from your question." }, { status: 409 });
    }
    return NextResponse.json({ job });
  } catch (error) {
    const access = ownerAccessResponse(error);
    if (access) return access;
    if (error instanceof ResearchUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
    log.error("research", "research approval failed", { error: String(error) });
    return NextResponse.json({ error: "Could not approve the plan. Try again." }, { status: 500 });
  }
}
