import { Suspense } from "react";
import { ClaimClient } from "@/components/claim/ClaimClient";

export default function ClaimPage() {
  return (
    <Suspense
      fallback={
        <p className="p-8 text-ink-muted" data-testid="claim-suspense">
          Loading claim…
        </p>
      }
    >
      <ClaimClient />
    </Suspense>
  );
}
