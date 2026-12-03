import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";

export default async function HomePage() {
  if (usesDemoShop()) redirect("/dashboard");
  if (hasClerkConfig()) {
    try {
      const session = await auth();
      if (session.userId) redirect("/dashboard");
    } catch {
      // Clerk misconfig — still show landing
    }
  }

  return (
    <main className="relative min-h-screen overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_20%_0%,rgba(15,118,110,0.22),transparent_55%),radial-gradient(ellipse_at_90%_10%,rgba(194,120,60,0.18),transparent_45%),linear-gradient(165deg,#f7f3eb_0%,#ebe4d6_48%,#e2ddd2_100%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.35] [background-image:repeating-linear-gradient(0deg,transparent,transparent_23px,rgba(40,36,28,0.04)_24px)]"
      />

      <div className="relative mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16 sm:px-10">
        <p className="font-[family-name:var(--font-fraunces)] text-5xl leading-none tracking-tight text-ink sm:text-7xl">
          Tomorrow&apos;s Tray
        </p>
        <h1 className="mt-8 max-w-xl font-[family-name:var(--font-fraunces)] text-2xl leading-snug text-ink sm:text-3xl">
          Know what to bake tomorrow before the morning rush.
        </h1>
        <p className="mt-4 max-w-lg text-base leading-relaxed text-ink-muted sm:text-lg">
          Log today&apos;s sellouts and leftovers, ask a short counter survey, and turn real
          customer answers into prep decisions — without a research team.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-4">
          {hasClerkConfig() ? (
            <>
              <Link
                href="/sign-up"
                className="inline-flex items-center justify-center rounded-md bg-teal px-5 py-3 text-sm font-medium text-white transition hover:bg-teal/90"
              >
                Start free
              </Link>
              <Link href="/sign-in" className="text-sm font-medium text-teal underline-offset-4 hover:underline">
                Owner sign-in
              </Link>
            </>
          ) : (
            <p className="text-sm text-ink-muted">Configure Clerk to enable owner sign-up.</p>
          )}
        </div>
      </div>
    </main>
  );
}
