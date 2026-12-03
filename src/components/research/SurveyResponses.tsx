import type { SurveyHistoryItem } from "@/lib/surveyTypes";

const formatDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function SurveyResponses({ confirmedResponses, syncedAt, frequencies }: Pick<
  SurveyHistoryItem, "confirmedResponses" | "syncedAt" | "frequencies"
>) {
  return (
    <div className="space-y-3">
      <dl className="flex flex-wrap items-start gap-x-8 gap-y-3 rounded-2xl bg-oat px-4 py-3">
        <div>
          <dt className="text-xs font-medium text-ink-muted">Public-link responses</dt>
          <dd className="mt-1 font-semibold text-forest tabular-nums">{confirmedResponses ?? "Unavailable"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-ink-muted">Last synced</dt>
          <dd className="mt-1 font-semibold text-ink">
            {syncedAt ? <time dateTime={syncedAt}>{formatDate.format(new Date(syncedAt))}</time> : "Not synced yet"}
          </dd>
        </div>
      </dl>
      {frequencies.length ? (
        <ol role="list" aria-label="Responses by question" className="space-y-3">
          {frequencies.map(({ question, total, answers }, index) => (
            <li key={index} className="rounded-xl border border-line px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 flex-1 font-semibold wrap-break-word text-ink">{question}</p>
                {total !== null ? (
                  <span className="rounded-full bg-paper-deep px-2.5 py-1 text-xs font-semibold text-forest tabular-nums">
                    {total} {total === 1 ? "response" : "responses"}
                  </span>
                ) : null}
              </div>
              {answers.length ? (
                <dl className="mt-2 divide-y divide-line">
                  {answers.map(({ label, count }, answerIndex) => (
                    <div key={answerIndex} className="flex items-baseline justify-between gap-4 py-1.5">
                      <dt className="min-w-0 wrap-break-word text-ink-muted">{label}</dt>
                      <dd className="shrink-0 font-semibold text-forest tabular-nums">{count}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p className="mt-2 text-ink-muted">No answers for this question yet.</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-ink-muted">
          {syncedAt ? "No answer breakdown is available yet." : "Sync responses in Insights to see a question-by-question breakdown."}
        </p>
      )}
    </div>
  );
}
