import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";
import { findOwnedShop, getDemoShop } from "./shops";

export class OwnerAccessError extends Error {
  constructor(message: string, readonly status: 401 | 404 | 503) {
    super(message);
  }
}

export async function requireOwnerId() {
  if (!hasClerkConfig()) throw new OwnerAccessError("Clerk is not configured.", 503);
  const { userId } = await auth();
  if (!userId) throw new OwnerAccessError("Sign in to manage your shop.", 401);
  return userId;
}

export async function requireOwnedShop() {
  if (usesDemoShop()) return getDemoShop();
  const shop = await findOwnedShop(await requireOwnerId());
  if (!shop) throw new OwnerAccessError("Set up your shop first.", 404);
  return shop;
}

export async function requireOwnerPage() {
  if (!hasClerkConfig()) return null;
  const session = await auth();
  if (!session.userId) redirect("/sign-in");
  return session.userId;
}

export function ownerAccessResponse(error: unknown) {
  if (!(error instanceof OwnerAccessError)) return null;
  return NextResponse.json({ error: error.message }, { status: error.status });
}
