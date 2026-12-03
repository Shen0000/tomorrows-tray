import Link from "next/link";
import { redirect } from "next/navigation";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";

export default function HomePage() {
  if (usesDemoShop() || hasClerkConfig()) redirect("/dashboard");

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-5">
      <h1 className="font-[family-name:var(--font-fraunces)] text-4xl">ShelfPulse</h1>
      <p>Demand intelligence for local food shops.</p>
      <Link className="text-teal underline" href="/sign-in">Owner sign-in</Link>
    </main>
  );
}
