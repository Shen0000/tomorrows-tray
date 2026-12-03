"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

type Action = "pulse_survey" | "neighborhood_baseline" | "prep_notes";

type CopilotResult = {
  ok: boolean;
  message: string;
  spentUsdc: number;
  budgetUsdc: number;
  publicLinkUrl?: string | null;
  surveyId?: string | null;
  panelId?: string | null;
  error?: string;
  code?: string;
};

type Props = {
  mode: "local" | "mock" | "paid";
  onResult?: (result: CopilotResult & { action: Action }) => void;
};

const CHIPS: { action: Action; label: string; hint: string }[] = [
  {
    action: "pulse_survey",
    label: "Generate pulse survey",
    hint: "From today's waste · ≤ $2.00",
  },
  {
    action: "neighborhood_baseline",
    label: "Neighborhood baseline",
    hint: "Synthetic panel · ≤ $0.70",
  },
  {
    action: "prep_notes",
    label: "Tomorrow's prep notes",
    hint: "Local Claude · $0 Flashpoint",
  },
];

export function CopilotPanel({ mode, onResult }: Props) {
  const [pending, startTransition] = useTransition();
  const [active, setActive] = useState<Action | null>(null);
  const [result, setResult] = useState<(CopilotResult & { action: Action }) | null>(
    null,
  );

  function run(action: Action) {
    if (action !== "prep_notes" && mode === "local") return;
    setActive(action);
    setResult(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/copilot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const data = (await res.json()) as CopilotResult;
        const packed = { ...data, action };
        setResult(packed);
        onResult?.(packed);
      } catch (err) {
        setResult({
          action,
          ok: false,
          message: err instanceof Error ? err.message : "Request failed",
          spentUsdc: 0,
          budgetUsdc: 0,
          error: "NETWORK",
        });
      } finally {
        setActive(null);
      }
    });
  }

  return (
    <section className="space-y-4" aria-labelledby="copilot-heading">
      <div>
        <h2
          id="copilot-heading"
          className="font-[family-name:var(--font-fraunces)] text-2xl text-ink"
        >
          Copilot
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          {mode === "local"
            ? "Local prep notes are available. Use Open research to plan a survey."
            : mode === "mock"
              ? "Survey and baseline actions use local fixtures."
              : "Live pulse and baseline actions spend USDC via Flashpoint. Claude prep notes can incur API charges."}
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {CHIPS.map((chip) => (
          <Button
            key={chip.action}
            type="button"
            variant={chip.action === "prep_notes" ? "secondary" : "default"}
            disabled={pending || (mode === "local" && chip.action !== "prep_notes")}
            onClick={() => run(chip.action)}
            data-testid={`copilot-${chip.action}`}
            className="justify-start sm:max-w-xs"
          >
            <span className="flex flex-col items-start gap-0.5 text-left">
              <span>
                {pending && active === chip.action ? "Working…" : chip.label}
              </span>
              <span className="text-[11px] font-normal opacity-80">
                {mode === "paid"
                  ? chip.hint
                  : chip.action === "prep_notes" ? "Local rules · $0"
                    : mode === "mock" ? "Demo fixture · $0" : "Live credentials required"}
              </span>
            </span>
          </Button>
        ))}
      </div>

      {result ? (
        <div
          className="rounded-md border border-line bg-white/70 p-4"
          data-testid="copilot-result"
        >
          <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-ink-muted">
            <span className={result.ok ? "text-ok" : "text-danger"}>
              {result.ok ? "Done" : "Failed"}
            </span>
            <span>
              Spend ${result.spentUsdc.toFixed(2)} / ${result.budgetUsdc.toFixed(2)}
            </span>
            {result.surveyId ? <span>survey {result.surveyId}</span> : null}
            {result.panelId ? <span>panel {result.panelId}</span> : null}
          </div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-sm text-ink">
            {result.message || result.error}
          </pre>
        </div>
      ) : null}
    </section>
  );
}
