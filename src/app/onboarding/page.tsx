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
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-widest text-teal">Tomorrow&apos;s Tray</p>
          <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-4xl">
            {shop ? "Shop settings" : "Set up your shop"}
          </h1>
        </div>
        <UserButton />
      </header>
      <OwnerSetup
        initialShop={shop}
        initialDocuments={documents.map((document) => ({ ...document, createdAt: document.createdAt.toISOString() }))}
      />
    </main>
  );
}
