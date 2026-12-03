"use client";

import { fetchApi, logApiResult } from "@/lib/browserApi";
import type { FlashpointToolResultSummary } from "@/lib/researchTypes";
import { useState, useTransition } from "react";
import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SurveyCardHeader } from "./SurveyCardHeader";

type Action = "pulse_survey";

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
  flashpointCalls?: FlashpointToolResultSummary[];
};

type Props = {
  mode: "local" | "mock" | "paid";
  onResult?: (result: CopilotResult & { action: Action }) => void;
};

export function CopilotPanel({ mode, onResult }: Props) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<(CopilotResult & { action: Action }) | null>(
    null,
  );

  function run() {
    if (mode === "local") return;
    setResult(null);
    startTransition(async () => {
      try {
        const res = await fetchApi("/api/copilot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "pulse_survey" }),
        });
        const data = (await res.json()) as CopilotResult;
        logApiResult(res, "Pulse survey result", {
          ok: data.ok,
          code: data.code,
          surveyId: data.surveyId,
          spentUsdc: data.spentUsdc,
          budgetUsdc: data.budgetUsdc,
          flashpointCalls: data.flashpointCalls,
        });
        const packed = { ...data, action: "pulse_survey" as const };
        setResult(packed);
        onResult?.(packed);
      } catch (err) {
        setResult({
          action: "pulse_survey",
          ok: false,
          message: err instanceof Error ? err.message : "Request failed",
          spentUsdc: 0,
          budgetUsdc: 0,
          error: "NETWORK",
        });
      }
    });
  }

  return (
    <section className="workspace-card grid content-start gap-4" aria-labelledby="copilot-heading">
      <SurveyCardHeader id="copilot-heading" title="Pulse survey" icon={MessageSquare}>
        {mode === "local"
          ? "Live pulse is disabled. Use Open research for a $0 plan."
          : mode === "mock"
            ? "Generate a demo survey using sample data at no cost."
            : "Create a short customer survey based on today’s waste for up to $2.00."}
      </SurveyCardHeader>

      <Button
        type="button"
        disabled={pending || mode === "local"}
        onClick={run}
        data-testid="copilot-pulse_survey"
        className="w-fit"
      >
        {pending ? "Working…" : "Generate pulse survey"}
      </Button>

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
          </div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-sm text-ink">
            {result.message || result.error}
          </pre>
        </div>
      ) : null}
    </section>
  );
}
