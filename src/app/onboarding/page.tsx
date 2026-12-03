import { UserButton } from "@clerk/nextjs";
import { redirect } from "next/navigation";
import { OwnerSetup } from "@/components/onboarding/OwnerSetup";
import { usesDemoShop } from "@/lib/demoMode";
import { listBusinessDocuments } from "@/server/documents";
import { requireOwnerPage } from "@/server/ownerAccess";
import { findOwnedShop } from "@/server/shops";

export default async function OnboardingPage() {
  if (usesDemoShop()) redirect("/dashboard");
  const owner = await requireOwnerPage();
  if (!owner) redirect("/sign-in");
  const shop = await findOwnedShop(owner);
  const documents = shop ? await listBusinessDocuments(shop.id) : [];

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-10 sm:px-6">
      <OwnerSetup
        accountControl={<UserButton />}
        initialShop={shop}
        initialDocuments={documents.map((document) => ({ ...document, createdAt: document.createdAt.toISOString() }))}
      />
    </main>
  );
}
