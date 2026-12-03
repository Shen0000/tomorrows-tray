import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { createResearchJob, createResearchSchema, listResearchJobs, ResearchUnavailableError } from "@/server/research/jobs";

function researchError(error: unknown) {
  const access = ownerAccessResponse(error);
  if (access) return access;
  if (error instanceof ResearchUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
  log.error("research", "research request failed", { error: String(error) });
  return NextResponse.json({ error: "Could not load or save research. Try again." }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const cursor = new URL(request.url).searchParams.get("cursor");
    if (cursor !== null && !/^[a-z0-9]{1,64}$/.test(cursor)) {
      return NextResponse.json({ error: "Invalid history cursor." }, { status: 400 });
    }
    const history = await listResearchJobs(shop.id, cursor);
    return history
      ? NextResponse.json(history, { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "Research history page not found." }, { status: 404 });
  } catch (error) {
    return researchError(error);
  }
}

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const input = createResearchSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) {
      return NextResponse.json({ error: input.error.issues[0]?.message ?? "Enter a shop question." }, { status: 400 });
    }
    const job = await createResearchJob(shop, input.data);
    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    return researchError(error);
  }
}
