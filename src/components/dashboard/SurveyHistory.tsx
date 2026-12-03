"use client";

import { fetchApi, logApiResult } from "@/lib/browserApi";
import { useCallback, useEffect, useState, useTransition } from "react";
import { QrModal } from "@/components/dashboard/QrModal";
import { Button } from "@/components/ui/button";
import type { SurveyHistoryItem, SurveyHistoryPage, SurveySyncResult } from "@/lib/surveyTypes";

export function SurveyHistory() {
  const [page, setPage] = useState<SurveyHistoryPage | null>(null);
  const [error, setError] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();

  const load = useCallback(async (cursor?: string | null) => {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const response = await fetchApi(`/api/surveys${query}`);
    const data = await response.json() as SurveyHistoryPage & { error?: string };
    if (!response.ok) throw new Error(data.error ?? "Could not load surveys.");
    setPage((current) => cursor && current
      ? { surveys: [...current.surveys, ...data.surveys], nextCursor: data.nextCursor }
      : data);
  }, []);

  useEffect(() => {
    void load().catch((err) => setError(err instanceof Error ? err.message : "Could not load surveys."));
  }, [load]);

  function syncAll() {
    setError("");
    setSyncMessage("");
    startBusy(async () => {
      try {
        const response = await fetchApi("/api/surveys/sync", { method: "POST" });
        const data = await response.json() as SurveySyncResult & { error?: string };
        logApiResult(response, "Survey sync result", {
          ok: data.ok,
          spentUsdc: data.spentUsdc,
          surveys: data.results?.map(({ surveyId, ok, responses, chargedUsdc }) => ({
            surveyId, ok, responses, chargedUsdc,
          })),
        });
        if (!response.ok && response.status !== 207) {
          throw new Error(data.error ?? data.message ?? "Sync failed.");
        }
        setSyncMessage(data.message);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Sync failed.");
      }
    });
  }

  return (
    <section className="space-y-4" aria-labelledby="survey-history-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="survey-history-title" className="font-[family-name:var(--font-fraunces)] text-2xl text-ink">
            Survey history
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Active and past Flashpoint surveys. Sync pulls public-link responses via MCP.
          </p>
        </div>
        <Button type="button" size="sm" disabled={busy} onClick={syncAll} data-testid="sync-all-surveys">
          {busy ? "Syncing…" : "Sync all responses"}
        </Button>
      </div>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {syncMessage ? <p className="text-sm text-ink-muted">{syncMessage}</p> : null}
      {!page ? (
        <p className="text-sm text-ink-muted">Loading surveys…</p>
      ) : page.surveys.length === 0 ? (
        <p className="text-sm text-ink-muted">No surveys yet. Publish a pulse or approve open research.</p>
      ) : (
        <ul className="space-y-2">
          {page.surveys.map((survey) => (
            <SurveyRow
              key={survey.id}
              survey={survey}
              open={openId === survey.id}
              onToggle={() => setOpenId((id) => id === survey.id ? null : survey.id)}
              onShowQr={(url) => setQrUrl(url)}
            />
          ))}
        </ul>
      )}
      {page?.nextCursor ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => startBusy(async () => {
            try {
              await load(page.nextCursor);
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not load more.");
            }
          })}
        >
          Load more
        </Button>
      ) : null}
      <QrModal url={qrUrl} open={Boolean(qrUrl)} onClose={() => setQrUrl(null)} />
    </section>
  );
}

function SurveyRow({
  survey,
  open,
  onToggle,
  onShowQr,
}: {
  survey: SurveyHistoryItem;
  open: boolean;
  onToggle: () => void;
  onShowQr: (url: string) => void;
}) {
  return (
    <li className="border-b border-line pb-3">
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 text-left"
        onClick={onToggle}
        aria-expanded={open}
      >
        <span>
          <span className="font-medium text-ink">{survey.title}</span>
          <span className="mt-1 block text-xs text-ink-muted">
            {survey.source} · {survey.status}
            {survey.confirmedResponses !== null ? ` · ${survey.confirmedResponses} responses` : ""}
          </span>
        </span>
        <span className="text-xs text-ink-muted">{open ? "Hide" : "Results"}</span>
      </button>
      {open ? (
        <div className="mt-3 space-y-3 text-sm">
          {survey.publicLinkUrl ? (
            <div className="flex flex-wrap gap-3">
              <a className="text-teal underline" href={survey.publicLinkUrl} target="_blank" rel="noreferrer">
                Open survey
              </a>
              <Button type="button" size="sm" variant="outline" onClick={() => onShowQr(survey.publicLinkUrl!)}>
                Show QR
              </Button>
            </div>
          ) : null}
          {survey.syncedAt ? (
            <p className="text-ink-muted">
              Last synced <time dateTime={survey.syncedAt}>{survey.syncedAt.slice(0, 10)}</time>
            </p>
          ) : (
            <p className="text-ink-muted">Not synced yet.</p>
          )}
          {survey.frequencies.length ? (
            <dl className="space-y-2">
              {survey.frequencies.map(({ question, total, answers }, index) => (
                <div key={index}>
                  <dt className="font-medium">{question}{total === null ? "" : ` (n=${total})`}</dt>
                  <dd className="text-ink-muted">
                    {answers.map(({ label, count }) => `${label}: ${count}`).join(" · ") || "No answers yet"}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-ink-muted">No frequency data yet. Use Sync all responses.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}
