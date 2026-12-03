"use client";

import { useState } from "react";
import { QrModal } from "@/components/dashboard/QrModal";
import { Button } from "@/components/ui/button";
import type { ResearchJobView } from "@/lib/researchTypes";

export function ResearchSurvey({
  survey,
  busy,
  onSync,
  onResume,
  onWalletSync,
}: {
  survey: NonNullable<ResearchJobView["flashpoint"]>;
  busy: boolean;
  onSync: () => void;
  onResume: () => void;
  onWalletSync: () => void;
}) {
  const [showQr, setShowQr] = useState(false);

  return (
    <section className="space-y-3 border-t border-line pt-4 text-sm" aria-label="Flashpoint survey">
      <h4 className="font-medium">Flashpoint survey {survey.mode === "mock" ? "· Demo" : ""}</h4>
      {survey.message ? <p className="text-ink-muted">{survey.message}</p> : null}
      {survey.spendingUnconfirmed ? <p className="text-ink-muted">Some spending could not be confirmed. Check Flashpoint before starting another run.</p> : null}
      {survey.surveyUrl ? (
        <div className="flex flex-wrap items-center gap-3">
          <a className="text-teal underline" href={survey.surveyUrl} target="_blank" rel="noreferrer">Open survey link</a>
          <Button size="sm" variant="outline" onClick={() => setShowQr(true)}>Show survey QR</Button>
          <QrModal url={survey.surveyUrl} open={showQr} onClose={() => setShowQr(false)} />
        </div>
      ) : null}
      {survey.canSync ? (
        <Button size="sm" variant="secondary" disabled={busy} onClick={onSync}>
          {survey.surveyUrl ? "Sync survey responses" : "Check survey status"}
        </Button>
      ) : null}
      {survey.canResume || survey.canWalletSync ? (
        <div className="flex flex-wrap gap-2">
          {survey.canResume ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={onResume}>
              Resume publish · up to {survey.remainingUsdc.toFixed(2)} USDC
            </Button>
          ) : null}
          {survey.canWalletSync ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={onWalletSync}>
              Wallet sync · up to 0.50 USDC
            </Button>
          ) : null}
        </div>
      ) : null}
      {survey.syncedAt ? (
        <p className="text-ink-muted">
          {survey.confirmedResponses === null ? "Response count unavailable" : `${survey.confirmedResponses} public-link responses`}
          {" · "}<time dateTime={survey.syncedAt}>Last synced {survey.syncedAt.slice(0, 10)}</time>
        </p>
      ) : null}
      {survey.frequencies.length ? (
        <dl className="space-y-2">
          {survey.frequencies.map(({ question, total, answers }, index) => (
            <div key={index}>
              <dt className="font-medium">{question}{total === null ? "" : ` (n=${total})`}</dt>
              <dd className="text-ink-muted">{answers.map(({ label, count }) => `${label}: ${count}`).join(" · ")}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
