"use client";

import { fetchApi } from "@/lib/browserApi";
import { useEffect, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";

type ClaimOk = {
  ok: true;
  promoCode: string;
  rewardOfferText: string;
  alreadyMinted: boolean;
  redeemed: boolean;
};

type ClaimErr = {
  ok: false;
  error: string;
  code?: string;
};

export function ClaimClient() {
  const params = useSearchParams();
  const responseId = params.get("response_id") ?? "";
  const claimKey = params.get("campaign");
  const [result, setResult] = useState<ClaimOk | ClaimErr | null>(null);
  const [pending, startTransition] = useTransition();

  function claim(id: string) {
    startTransition(async () => {
      try {
        const res = await fetchApi("/api/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ response_id: id, campaign: claimKey }),
        });
        const data = (await res.json()) as ClaimOk | ClaimErr;
        setResult(data);
      } catch (err) {
        setResult({
          ok: false,
          error: err instanceof Error ? err.message : "Network error",
        });
      }
    });
  }

  useEffect(() => {
    if (responseId) {
      claim(responseId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- claim once on mount when id present
  }, [responseId, claimKey]);

  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-16">
      <p className="text-sm font-medium tracking-[0.18em] text-teal uppercase">
        ShelfPulse
      </p>
      <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-4xl text-ink">
        Claim your late-day deal
      </h1>
      <p className="mt-2 text-ink-muted">
        Complete the pulse survey to get your one-time promo code.
      </p>

      {!responseId ? (
        <p className="mt-8 text-sm text-danger" role="alert">
          Missing response_id. Open this page from the survey complete redirect.
        </p>
      ) : null}

      {pending ? (
        <p className="mt-8 text-ink-muted" data-testid="claim-loading">
          Minting promo…
        </p>
      ) : null}

      {result?.ok ? (
        <div
          className="mt-8 border-b border-line pb-6"
          data-testid="claim-success"
        >
          <p className="text-xs tracking-wide text-ink-muted uppercase">
            {result.alreadyMinted ? "Your code (already minted)" : "Your code"}
          </p>
          <p className="mt-2 break-all font-[family-name:var(--font-fraunces)] text-4xl tracking-wide text-teal" data-testid="promo-code">
            {result.promoCode}
          </p>
          <p className="mt-4 text-ink">{result.redeemed ? "This code has already been redeemed." : result.rewardOfferText}</p>
        </div>
      ) : null}

      {result && !result.ok ? (
        <div className="mt-8" data-testid="claim-error" role="alert">
          <p className="text-danger">{result.error}</p>
          <Button
            type="button"
            className="mt-4"
            variant="secondary"
            onClick={() => claim(responseId)}
            disabled={!responseId || pending}
          >
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
