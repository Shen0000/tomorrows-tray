"use client";

import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";

export type ActionItemsData = {
  items: string[];
  generatedAt: string;
  stale: boolean;
  source: "cache" | "claude" | "local";
};

type Props = {
  data: ActionItemsData | null;
  onRefresh: () => Promise<void> | void;
};

export function ActionItems({ data, onRefresh }: Props) {
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!data?.items?.length || data.stale) {
      startTransition(async () => { await onRefresh(); });
    }
    // Load once when Insights opens or cache is stale; parent refreshes `data`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="space-y-4" aria-labelledby="action-items-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="action-items-heading"
            className="font-[family-name:var(--font-fraunces)] text-2xl text-ink"
          >
            Top action items
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Auto-generated from today’s waste and latest survey evidence.
            {data?.generatedAt
              ? ` Updated ${new Date(data.generatedAt).toLocaleString()}.`
              : null}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => startTransition(async () => { await onRefresh(); })}
          data-testid="action-items-refresh"
        >
          {pending ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {!data?.items?.length ? (
        <p className="text-sm text-ink-muted">No action items yet.</p>
      ) : (
        <ol className="list-decimal space-y-2 pl-5 text-sm text-ink" data-testid="action-items-list">
          {data.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
