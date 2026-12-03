"use client";

import { fetchApi } from "@/lib/browserApi";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

export function RedeemPromo() {
  const [code, setCode] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        setResult(null);
        startTransition(async () => {
          try {
            const response = await fetchApi("/api/redeem", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ promoCode: code }),
            });
            const data = await response.json() as { error?: string };
            setResult({
              ok: response.ok,
              message: response.ok ? "Promo redeemed." : data.error ?? "Could not redeem promo.",
            });
            if (response.ok) setCode("");
          } catch {
            setResult({ ok: false, message: "Could not reach ShelfPulse. Try again." });
          }
        });
      }}
    >
      <h2 className="font-[family-name:var(--font-fraunces)] text-2xl text-ink">Redeem a promo</h2>
      <p className="text-sm text-ink-muted">Verify the late-day offer applies before redeeming.</p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="cashier-code" className="sr-only">Promo code</label>
        <input
          id="cashier-code"
          className="rounded-md border border-line px-3 py-2"
          autoComplete="off"
          placeholder="Promo code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          maxLength={15}
          required
        />
        <Button type="submit" disabled={pending || !code.trim()}>Redeem code</Button>
      </div>
      {result ? <p role={result.ok ? "status" : "alert"}>{result.message}</p> : null}
    </form>
  );
}
