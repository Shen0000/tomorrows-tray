import { SignIn } from "@clerk/nextjs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";

export default function SignInPage() {
  if (usesDemoShop()) redirect("/dashboard");
  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-content-center px-4">
      {hasClerkConfig() ? (
        <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" fallbackRedirectUrl="/dashboard" />
      ) : (
        <div className="space-y-3">
          <h1 className="font-[family-name:var(--font-fraunces)] text-3xl">Tomorrow&apos;s Tray sign-in</h1>
          <p>Configure Clerk to sign in to your shop.</p>
          <Link href="/" className="text-teal underline">Return home</Link>
        </div>
      )}
    </main>
  );
}
