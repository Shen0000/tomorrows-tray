import { SignUp } from "@clerk/nextjs";
import { redirect } from "next/navigation";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";

export default function SignUpPage() {
  if (usesDemoShop()) redirect("/dashboard");
  if (!hasClerkConfig()) redirect("/sign-in");
  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-content-center px-4">
      <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" fallbackRedirectUrl="/dashboard" />
    </main>
  );
}
