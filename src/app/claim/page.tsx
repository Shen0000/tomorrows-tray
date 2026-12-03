import Link from "next/link";

export default function ClaimPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-16">
      <p className="font-[family-name:var(--font-fraunces)] text-3xl text-ink">Tomorrow&apos;s Tray</p>
      <h1 className="mt-4 text-xl text-ink">Promos are disabled</h1>
      <p className="mt-2 text-ink-muted">
        Survey completion redirects no longer issue promo codes. Thanks for sharing your answers.
      </p>
      <Link href="/" className="mt-8 text-teal underline">
        Back to Tomorrow&apos;s Tray
      </Link>
    </main>
  );
}
