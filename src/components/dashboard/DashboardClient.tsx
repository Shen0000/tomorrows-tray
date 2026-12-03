"use client";

import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { QuickLog } from "./QuickLog";
import { CopilotPanel } from "./CopilotPanel";
import { QrModal } from "./QrModal";
import { SegmentChart } from "./SegmentChart";
import { OpenResearch } from "@/components/research/OpenResearch";
import { RedeemPromo } from "./RedeemPromo";
import type { FlashpointResearchMode } from "@/lib/researchTypes";
import type { ParsedFrequencies } from "@/server/analytics";

type DashboardData = {
  legacyResearchMode: "local" | "mock" | "paid";
  flashpointResearchMode: FlashpointResearchMode | null;
  shop: {
    id: string;
    name: string;
    zipCode: string;
    menuItems: string[];
  };
  metrics: {
    wasteToday: number;
    qrResponses: number;
    syntheticCompletes: number | null;
  };
  activeCampaign: {
    id: string;
    publicLinkUrl: string;
    surveyId: string;
  } | null;
  chart: {
    qr: ParsedFrequencies | null;
    synthetic: ParsedFrequencies | null;
  };
};

export function DashboardClient({ showOwnerControls = false }: { showOwnerControls?: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [syncPending, startSync] = useTransition();

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard");
      const json = (await res.json()) as DashboardData & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Failed to load dashboard");
        return;
      }
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function syncAnalytics() {
    startSync(async () => {
      setSyncError(null);
      try {
        const response = await fetch("/api/analytics/sync", { method: "POST" });
        if (!response.ok) {
          const result = await response.json() as { message?: string };
          setSyncError(result.message ?? "Analytics sync failed.");
        }
        await refresh();
      } catch {
        setSyncError("Could not reach ShelfPulse. Try syncing again.");
      }
    });
  }

  if (error && !data) {
    return (
      <p className="p-8 text-danger" role="alert">
        {error}
      </p>
    );
  }

  if (!data) {
    return (
      <p className="p-8 text-ink-muted" data-testid="dashboard-loading">
        Loading ShelfPulse…
      </p>
    );
  }

  const publicUrl = data.activeCampaign?.publicLinkUrl ?? null;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <header className="mb-10">
        {showOwnerControls ? (
          <nav aria-label="Owner controls" className="mb-3 flex items-center justify-end gap-4">
            <Link href="/onboarding" className="text-sm text-teal underline">Shop settings</Link>
            <UserButton />
          </nav>
        ) : null}
        <p className="text-sm font-medium tracking-[0.18em] text-teal uppercase">
          ShelfPulse
        </p>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-4xl tracking-tight text-ink sm:text-5xl">
          {data.shop.name}
        </h1>
        <p className="mt-2 max-w-xl text-ink-muted">
          Waste signals → Flashpoint pulse → synthetic neighborhood baseline →
          late-day promo claim.
        </p>
      </header>

      <section
        className="mb-10 grid grid-cols-1 gap-4 sm:grid-cols-3"
        aria-label="Today's counts"
      >
        {[
          { label: "Waste today", value: data.metrics.wasteToday },
          { label: "QR responses", value: data.metrics.qrResponses },
          {
            label: "Synth completes",
            value: data.metrics.syntheticCompletes,
          },
        ].map((m) => (
          <div
            key={m.label}
            className="border-b border-line pb-3"
            data-testid={`metric-${m.label}`}
          >
            <p className="text-xs tracking-wide text-ink-muted uppercase">
              {m.label}
            </p>
            <p className="mt-1 font-[family-name:var(--font-fraunces)] text-4xl text-ink">
              {m.value ?? "Pending"}
            </p>
          </div>
        ))}
      </section>

      <div className="space-y-12">
        <QuickLog menuItems={data.shop.menuItems} onLogged={() => void refresh()} />

        <OpenResearch flashpointMode={data.flashpointResearchMode} />

        <CopilotPanel
          mode={data.legacyResearchMode ?? "local"}
          onResult={(r) => {
            void refresh();
            if (r.ok && r.action === "pulse_survey" && r.publicLinkUrl) {
              setQrOpen(true);
            }
          }}
        />

        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-[family-name:var(--font-fraunces)] text-2xl text-ink">
              Survey QR
            </h2>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!publicUrl}
              onClick={() => setQrOpen(true)}
              data-testid="open-qr"
            >
              {publicUrl ? "Show QR" : "No live campaign"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={syncPending}
              onClick={syncAnalytics}
              data-testid="sync-analytics"
            >
              {syncPending ? "Syncing…" : "Sync analytics"}
            </Button>
          </div>
          {syncError ? <p role="alert" className="text-sm text-danger">{syncError}</p> : null}
          {publicUrl ? (
            <p className="break-all text-sm text-ink-muted">{publicUrl}</p>
          ) : (
            <p className="text-sm text-ink-muted">
              Run “Generate pulse survey” to publish a counter link.
            </p>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="font-[family-name:var(--font-fraunces)] text-2xl text-ink">
            QR vs synthetic
          </h2>
          <SegmentChart qr={data.chart.qr} synthetic={data.chart.synthetic} />
        </section>
        <RedeemPromo />
      </div>

      <QrModal
        url={publicUrl}
        open={qrOpen}
        onClose={() => setQrOpen(false)}
      />
    </div>
  );
}
