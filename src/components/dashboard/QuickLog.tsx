"use client";

import { fetchApi } from "@/lib/browserApi";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

type Props = {
  menuItems: string[];
  onLogged?: () => void;
};

const STATUSES = [
  { value: "LEFTOVER", label: "Leftover" },
  { value: "SOLD_OUT", label: "Sold out" },
] as const;

export function QuickLog({ menuItems, onLogged }: Props) {
  const [itemName, setItemName] = useState(menuItems[0] ?? "");
  const [status, setStatus] = useState<"LEFTOVER" | "SOLD_OUT">("SOLD_OUT");
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    setOk(null);
    const qty = status === "SOLD_OUT" ? 1 : quantity;
    startTransition(async () => {
      try {
        const res = await fetchApi("/api/waste", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemName, status, quantity: qty }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setError(data.error ?? "Failed to log");
          return;
        }
        setOk(
          status === "SOLD_OUT"
            ? `Logged sold out: ${itemName}`
            : `Logged ${qty}× ${itemName} leftover`,
        );
        onLogged?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  return (
    <section className="space-y-4" aria-labelledby="quick-log-heading">
      <div>
        <h2
          id="quick-log-heading"
          className="font-[family-name:var(--font-fraunces)] text-2xl text-ink"
        >
          Quick log
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Item → status{status === "LEFTOVER" ? " → qty" : ""}. Capture unmet demand or surplus.
        </p>
      </div>

      <div className={`grid gap-3 ${status === "LEFTOVER" ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        <label className="block text-sm">
          <span className="mb-1 block text-ink-muted">Item</span>
          <select
            className="h-10 w-full rounded-md border border-line bg-white/80 px-3"
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            data-testid="quick-log-item"
          >
            {menuItems.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="text-sm">
          <legend className="mb-1 text-ink-muted">Status</legend>
          <div className="flex h-10 gap-2">
            {STATUSES.map((s) => (
              <button
                key={s.value}
                type="button"
                data-testid={`quick-log-status-${s.value}`}
                className={`flex-1 rounded-md border px-2 text-sm transition-colors ${
                  status === s.value
                    ? "border-teal bg-teal text-white"
                    : "border-line bg-white/70 text-ink"
                }`}
                onClick={() => setStatus(s.value)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </fieldset>

        {status === "LEFTOVER" ? (
          <label className="block text-sm">
            <span className="mb-1 block text-ink-muted">Qty</span>
            <input
              type="number"
              min={1}
              max={1000}
              className="h-10 w-full rounded-md border border-line bg-white/80 px-3"
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value) || 1)}
              data-testid="quick-log-qty"
            />
          </label>
        ) : null}
      </div>

      <Button
        type="button"
        onClick={submit}
        disabled={pending || !itemName}
        data-testid="quick-log-submit"
      >
        {pending ? "Logging…" : "Log waste"}
      </Button>

      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {ok ? (
        <p className="text-sm text-ok" data-testid="quick-log-ok">
          {ok}
        </p>
      ) : null}
    </section>
  );
}
