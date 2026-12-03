"use client";

import { useState } from "react";
import { QrModal } from "@/components/dashboard/QrModal";
import { Button } from "@/components/ui/button";
import type { ResearchJobView } from "@/lib/researchTypes";
import { SurveyResponses } from "./SurveyResponses";

export function ResearchSurvey({
  survey,
  busy,
  onResume,
}: {
  survey: NonNullable<ResearchJobView["flashpoint"]>;
  busy: boolean;
  onResume: () => void;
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
      {survey.canResume ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={onResume}>
          Resume publish · up to {survey.remainingUsdc.toFixed(2)} USDC
        </Button>
      ) : null}
      {survey.surveyUrl || survey.syncedAt || survey.frequencies.length ? <SurveyResponses {...survey} /> : null}
    </section>
  );
}
