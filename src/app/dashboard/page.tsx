import { redirect } from "next/navigation";
import { DashboardClient } from "@/components/dashboard/DashboardClient";
import { usesDemoShop } from "@/lib/demoMode";
import { requireOwnerPage } from "@/server/ownerAccess";
import { findOwnedShop } from "@/server/shops";

export default async function DashboardPage() {
  if (usesDemoShop()) return <DashboardClient />;
  const owner = await requireOwnerPage();
  if (!owner) redirect("/sign-in");
  if (!(await findOwnedShop(owner))) redirect("/onboarding");
  return <DashboardClient showOwnerControls />;
}
