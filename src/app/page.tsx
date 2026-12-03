import Image from "next/image";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { ArrowDown, ArrowRight, ClipboardList, MessageSquare, Sunrise } from "lucide-react";
import { Brand } from "@/components/Brand";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";

const workflow = [
  {
    icon: ClipboardList,
    title: "Log what sold out",
    description: "Capture sellouts and leftovers during a shift, even when the counter is busy.",
    tone: "bg-paper-deep text-forest",
  },
  {
    icon: MessageSquare,
    title: "Ask your customers",
    description: "Share a short survey at the counter or by email to find out what shoppers want.",
    tone: "bg-sunrise-tint text-accent",
  },
  {
    icon: Sunrise,
    title: "Plan the next bake",
    description: "Use shop records and customer responses to decide what to make more or less of tomorrow.",
    tone: "bg-paper-deep text-forest",
  },
];

const primaryLink = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-forest px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-forest-hover";

export default async function HomePage() {
  if (usesDemoShop()) redirect("/dashboard");
  const ownerSignUpEnabled = hasClerkConfig();
  if (ownerSignUpEnabled) {
    const session = await auth().catch(() => null);
    if (session?.userId) redirect("/dashboard");
  }

  return (
    <div className="bg-oat">
      <header className="border-b border-line">
        <div className="mx-auto flex min-h-[4.75rem] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8 lg:px-12">
          <Link href="/" aria-label="Tomorrow’s Tray home"><Brand /></Link>
          <nav aria-label="Main navigation" className="flex items-center gap-5 sm:gap-8">
            <a href="#how-it-works" className="hidden text-sm font-medium text-ink-muted hover:text-forest sm:inline-flex">
              How it works
            </a>
            {ownerSignUpEnabled ? (
              <Link href="/sign-in" className="inline-flex min-h-11 items-center rounded-full border border-line bg-paper px-4 text-sm font-semibold text-forest transition-colors hover:bg-paper-deep sm:px-5">
                Owner sign-in
              </Link>
            ) : null}
          </nav>
        </div>
      </header>

      <main id="main-content">
        <section aria-labelledby="landing-title" className="mx-auto grid max-w-7xl items-center gap-9 px-5 py-11 sm:px-8 sm:py-14 lg:grid-cols-[1fr_1.05fr] lg:gap-14 lg:px-12 lg:py-18">
          <div className="max-w-[35rem]">
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-forest">
              <span className="size-2 rounded-full bg-sunrise" aria-hidden="true" />
              For independent bakeries and cafés
            </p>
            <h1 id="landing-title" className="mt-5 text-balance font-display text-[clamp(3.1rem,7.1vw,6.1rem)] leading-[0.98] tracking-[-0.055em] text-forest">
              Bake what sells.<br />
              Waste less.
            </h1>
            <p className="mt-6 max-w-[28rem] text-pretty text-base leading-relaxed text-ink-muted sm:text-lg">
              Track sellouts and leftovers, ask shoppers what they want, and use both to plan tomorrow&rsquo;s bake.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3 sm:mt-9">
              {ownerSignUpEnabled ? (
                <Link href="/sign-up" className={primaryLink}>Set up your shop <ArrowRight aria-hidden="true" className="size-4" /></Link>
              ) : null}
              <a href="#how-it-works" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-forest hover:underline">
                See how it works <ArrowDown aria-hidden="true" className="size-4" />
              </a>
            </div>
            {!ownerSignUpEnabled ? <p className="mt-3 text-sm text-ink-muted">Owner sign-up is currently unavailable.</p> : null}
          </div>

          <figure className="relative isolate min-h-[23rem] overflow-hidden rounded-[2rem] bg-paper-deep sm:min-h-[29rem] lg:min-h-[34rem]">
            <Image
              src="/brand/bakery-prep.webp"
              alt="A baker reviewing prep notes beside trays of fresh croissants"
              fill
              priority
              sizes="(min-width: 1280px) 560px, (min-width: 1024px) 48vw, 100vw"
              className="object-cover object-[50%_47%]"
            />
            <figcaption className="forest-panel absolute right-4 bottom-4 left-4 rounded-2xl bg-forest p-4 text-white shadow-[0_12px_32px_#18241e38] sm:right-auto sm:bottom-6 sm:left-6 sm:max-w-[19rem] sm:p-5">
              <p className="text-xs font-semibold text-sunrise">Example prep note</p>
              <p className="mt-1.5 text-sm leading-relaxed text-white/90">Croissants sold out by noon. Try one more tray tomorrow.</p>
            </figcaption>
          </figure>
        </section>

        <section id="how-it-works" aria-labelledby="workflow-title" className="scroll-mt-6 border-t border-line bg-paper">
          <div className="mx-auto max-w-7xl px-5 py-12 sm:px-8 sm:py-16 lg:px-12">
            <h2 id="workflow-title" className="max-w-2xl text-balance font-display text-4xl leading-tight tracking-[-0.045em] text-forest sm:text-5xl">
              From today&rsquo;s counter to tomorrow&rsquo;s tray.
            </h2>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {workflow.map(({ icon: Icon, title, description, tone }) => (
                <article key={title} className="rounded-[1.5rem] border border-line bg-oat p-6">
                  <div className={`grid size-12 place-items-center rounded-[1rem] ${tone}`}>
                    <Icon aria-hidden="true" className="size-5.5" strokeWidth={1.8} />
                  </div>
                  <h3 className="mt-5 text-xl font-bold tracking-tight text-ink">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-paper">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-6 sm:px-8 lg:px-12">
          <Link href="/" aria-label="Tomorrow’s Tray home"><Brand /></Link>
          {ownerSignUpEnabled ? (
            <Link href="/sign-up" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-forest hover:underline">
              Set up your shop <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
