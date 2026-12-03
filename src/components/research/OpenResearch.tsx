"use client";

import { fetchApi, logApiResult } from "@/lib/browserApi";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  FLASHPOINT_SURVEY_BUDGET_USDC,
  type FlashpointResearchMode,
  type ResearchHistory,
  type ResearchJobView,
  type ResearchResult,
} from "@/lib/researchTypes";
import { ResearchSurvey } from "./ResearchSurvey";

const statusLabels: Record<ResearchJobView["status"], string> = {
  AWAITING_APPROVAL: "Awaiting approval",
  RUNNING: "Running",
  DONE: "Complete",
  FAILED: "Failed",
};

function ResearchFindings({ result }: { result: ResearchResult }) {
  const [copyStatus, setCopyStatus] = useState("");
  return (
    <div className="space-y-4 text-sm">
      <h4 className="font-medium">Research findings</h4>
      <p>{result.summary}</p>
      {result.findings.length ? (
        <dl className="space-y-2">
          {result.findings.map((finding, index) => (
            <div key={index}>
              <dt className="font-medium">{finding.source}</dt>
              <dd className="text-ink-muted">{finding.text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div>
        <h4 className="font-medium">Next steps</h4>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-muted">
          {result.nextSteps.map((step) => <li key={step}>{step}</li>)}
        </ul>
      </div>
      <div className="space-y-2 border-t border-line pt-3">
        <h4 className="font-medium">Customer survey draft</h4>
        <ol className="list-decimal space-y-1 pl-5">
          {result.surveyQuestions.map((question) => <li key={question}>{question}</li>)}
        </ol>
        <Button size="sm" variant="secondary" onClick={async () => {
          try {
            await navigator.clipboard.writeText(result.surveyQuestions.map((question, i) => `${i + 1}. ${question}`).join("\n"));
            setCopyStatus("Questions copied.");
          } catch {
            setCopyStatus("Select the questions above to copy them.");
          }
        }}>Copy survey questions</Button>
        {copyStatus ? <p role="status">{copyStatus}</p> : null}
      </div>
    </div>
  );
}

function ResearchDetails({
  job,
  pending,
  onApprove,
  onReuse,
  onRecover,
}: {
  job: ResearchJobView;
  pending: boolean;
  onApprove: () => void;
  onReuse: () => void;
  onRecover: (action: "resume") => void;
}) {
  const { plan } = job;
  return (
    <div className="space-y-4 border-t border-line pt-4">
      {plan ? (
        <div className="space-y-2 text-sm">
          <h4 className="font-medium">{plan.objective}</h4>
          {plan.items.length ? <p>Menu items · {plan.items.join(", ")}</p> : null}
          <p className="text-ink-muted">
            {plan.sources.wasteEvents} waste logs in the past {plan.sources.periodDays} days
            {" · "}QR: {plan.sources.qrResponses ?? "no saved count"}
            {" · "}Email: {plan.sources.emailCompletes ?? "no saved count"}
            {" · "}{plan.sources.sopExcerpts} relevant excerpts
          </p>
          {job.status === "AWAITING_APPROVAL" ? (
            <>
              <ul className="list-disc space-y-1 pl-5 text-ink-muted">
                {plan.steps.map((step) => <li key={step}>{step}</li>)}
              </ul>
              {job.flashpoint ? (
                <details className="text-ink-muted">
                  <summary className="cursor-pointer">Preview survey questions</summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5">
                    {plan.draftQuestions.map((question) => <li key={question}>{question}</li>)}
                  </ol>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      {job.status === "AWAITING_APPROVAL" && plan ? (
        <Button disabled={pending} onClick={onApprove}>
          {pending ? "Running…" : job.flashpoint
            ? job.flashpoint.mode === "mock"
              ? "Approve Flashpoint demo"
              : `Approve up to ${job.maxBudgetUsdc.toFixed(2)} USDC`
            : "Approve and run for $0"}
        </Button>
      ) : null}
      {job.status === "FAILED" ? (
        <Button variant="secondary" disabled={pending} onClick={onReuse}>Reuse question</Button>
      ) : null}
      {job.flashpoint && job.status !== "AWAITING_APPROVAL" ? (
        <ResearchSurvey
          survey={job.flashpoint}
          busy={pending}
          onResume={() => onRecover("resume")}
        />
      ) : null}
      {job.result ? <ResearchFindings result={job.result} /> : null}
    </div>
  );
}

export function OpenResearch({ flashpointMode }: { flashpointMode: FlashpointResearchMode | null }) {
  const [prompt, setPrompt] = useState("");
  const [method, setMethod] = useState<"local" | "flashpoint">("local");
  const [jobs, setJobs] = useState<ResearchJobView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");

  const readHistory = useCallback(async (cursor?: string, signal?: AbortSignal) => {
    setLoading(true);
    setHistoryError("");
    try {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const response = await fetchApi(`/api/research${query}`, { signal });
      const data = await response.json() as ResearchHistory & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not load research history.");
      if (signal?.aborted) return;
      setJobs((current) => cursor
        ? [...current, ...data.jobs.filter((job) => !current.some(({ id }) => id === job.id))]
        : data.jobs);
      setNextCursor(data.nextCursor);
    } catch (err) {
      if (!signal?.aborted) setHistoryError(err instanceof Error ? err.message : "Could not load research history.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void readHistory(undefined, request.signal);
    return () => request.abort();
  }, [readHistory]);

  function remember(job: ResearchJobView) {
    setJobs((current) => current.some(({ id }) => id === job.id)
      ? current.map((entry) => entry.id === job.id ? job : entry)
      : [job, ...current]);
    setOpenId(job.id);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetchApi("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, maxBudgetUsdc: method === "flashpoint" ? FLASHPOINT_SURVEY_BUDGET_USDC : 0 }),
      });
      const data = await response.json() as { job?: ResearchJobView; error?: string };
      logApiResult(response, "Research quote result", {
        jobId: data.job?.id,
        status: data.job?.status,
        maxBudgetUsdc: data.job?.maxBudgetUsdc,
      });
      if (!response.ok || !data.job) throw new Error(data.error ?? "Could not create the plan.");
      remember(data.job);
      setPrompt("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the plan.");
    } finally {
      setBusy(false);
    }
  }

  async function updateJob(id: string, action: "approve" | "recover", recovery?: { action: "resume"; expectedSpentUsdc: number }) {
    setBusy(true);
    setError("");
    try {
      const response = await fetchApi(`/api/research/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        ...(recovery ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(recovery) } : {}),
      });
      const data = await response.json() as { job?: ResearchJobView; error?: string };
      logApiResult(response, `Research ${action} result`, {
        jobId: id,
        status: data.job?.status,
        spentUsdc: data.job?.spentUsdc,
        maxBudgetUsdc: data.job?.maxBudgetUsdc,
        spendingUnconfirmed: data.job?.flashpoint?.spendingUnconfirmed,
        canResume: data.job?.flashpoint?.canResume,
      });
      if (data.job) remember(data.job);
      if (!response.ok || !data.job) throw new Error(data.error ?? "Could not update the research job.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the research job.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="open-research-title" className="space-y-5">
      <form onSubmit={submit} className="space-y-3">
        <h2 id="open-research-title" className="font-[family-name:var(--font-fraunces)] text-2xl text-ink">Open research</h2>
        <p id="research-description" className="text-sm text-ink-muted">
          Ask a question about your shop. Review local evidence or approve a Flashpoint survey to collect new responses.
        </p>
        <label className="block text-sm font-medium" htmlFor="research-question">Research question</label>
        <textarea
          id="research-question"
          aria-describedby="research-description"
          className="block w-full rounded-md border border-line bg-white/80 px-3 py-2 text-ink"
          rows={3}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Why are we running out of croissants before lunch?"
          minLength={5}
          maxLength={1200}
          required
        />
        {flashpointMode ? (
          <label className="block text-sm">
            Research method
            <select
              className="mt-1 block rounded-md border border-line bg-white/80 px-3 py-2"
              value={method}
              onChange={(event) => setMethod(event.target.value === "flashpoint" ? "flashpoint" : "local")}
            >
              <option value="local">Analyze saved evidence · $0</option>
              <option value="flashpoint">
                {flashpointMode === "mock" ? "Flashpoint survey · Demo" : `Flashpoint survey · Up to ${FLASHPOINT_SURVEY_BUDGET_USDC.toFixed(2)} USDC`}
              </option>
            </select>
          </label>
        ) : null}
        <Button type="submit" disabled={busy || loading || prompt.trim().length < 5}>
          {method === "flashpoint" ? "Preview Flashpoint plan" : "Preview $0 plan"}
        </Button>
      </form>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="space-y-3">
        <h3 className="font-medium">Research history</h3>
        {loading ? <p role="status" className="text-sm text-ink-muted">Loading history…</p> : null}
        {historyError ? (
          <p role="alert" className="text-sm text-danger">
            {historyError} <button type="button" className="underline" disabled={loading || busy} onClick={() => void readHistory()}>Reload history</button>
          </p>
        ) : null}
        {!loading && !jobs.length && !historyError ? <p className="text-sm text-ink-muted">Your plans and results will appear here.</p> : null}
        <div className="space-y-2">
          {jobs.map((job) => (
            <article key={job.id} aria-label={job.prompt} aria-busy={openId === job.id && busy} className="space-y-3 rounded-md border border-line bg-white/70 p-4">
              <button
                className="block w-full space-y-1 text-left"
                type="button"
                aria-expanded={openId === job.id}
                onClick={() => setOpenId(openId === job.id ? null : job.id)}
              >
                <span className="block break-words font-medium">{job.prompt}</span>
                <span className="block text-sm text-ink-muted">
                  {statusLabels[job.status]} · {job.flashpoint?.mode === "mock" && job.status === "AWAITING_APPROVAL"
                    ? "Demo · 0.00 USDC"
                    : job.status === "DONE" || job.status === "FAILED"
                      ? `Spent ${job.spentUsdc.toFixed(2)} USDC`
                      : `Quote ${job.maxBudgetUsdc.toFixed(2)} USDC`}
                </span>
              </button>
              {openId === job.id ? <ResearchDetails
                job={job}
                pending={busy}
                onApprove={() => void updateJob(job.id, "approve")}
                onRecover={() => void updateJob(job.id, "recover", { action: "resume", expectedSpentUsdc: job.spentUsdc })}
                onReuse={() => {
                  setPrompt(job.prompt);
                  setMethod(job.flashpoint && flashpointMode ? "flashpoint" : "local");
                }}
              /> : null}
            </article>
          ))}
        </div>
        {nextCursor ? <Button variant="secondary" disabled={busy || loading} onClick={() => void readHistory(nextCursor)}>Load older research</Button> : null}
      </div>
    </section>
  );
}
