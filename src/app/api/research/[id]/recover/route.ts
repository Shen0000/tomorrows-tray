import { NextResponse } from "next/server";
import { z } from "zod";
import { log } from "@/lib/log";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { recoverResearchJob, ResearchUnavailableError } from "@/server/research/jobs";

export const maxDuration = 2000;

const requestSchema = z.object({
  action: z.enum(["resume", "wallet_sync"]),
  expectedSpentUsdc: z.number().finite().nonnegative(),
}).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const shop = await requireOwnedShop();
    const { id } = await params;
    const payload = requestSchema.safeParse(await request.json().catch(() => null));
    if (!payload.success) return NextResponse.json({ error: "Approve the wallet action from the research job." }, { status: 400 });
    const job = /^[a-z0-9]{1,64}$/.test(id)
      ? await recoverResearchJob(shop.id, id, payload.data.action, payload.data.expectedSpentUsdc)
      : null;
    if (!job) return NextResponse.json({ error: "Research job not found." }, { status: 404 });
    return NextResponse.json({ job });
  } catch (error) {
    const access = ownerAccessResponse(error);
    if (access) return access;
    if (error instanceof ResearchUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
    log.error("research", "survey recovery failed", { error: String(error) });
    return NextResponse.json({ error: "Could not continue the research job." }, { status: 500 });
  }
}
