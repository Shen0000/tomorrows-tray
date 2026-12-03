"use client";

import { fetchApi } from "@/lib/browserApi";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { QuickLog } from "./QuickLog";
import { WasteChat } from "./WasteChat";
import { WasteLogList } from "./WasteLogList";
import { CopilotPanel } from "./CopilotPanel";
import { QrModal } from "./QrModal";
import { ActionItems, type ActionItemsData } from "./ActionItems";
import { MailingListPanel } from "./MailingListPanel";
import { SurveyHistory } from "./SurveyHistory";
import { OpenResearch } from "@/components/research/OpenResearch";
import type { FlashpointResearchMode } from "@/lib/researchTypes";

type Tab = "ops" | "research" | "insights";

type DashboardData = {
  legacyResearchMode: "local" | "mock" | "paid";
  flashpointResearchMode: FlashpointResearchMode | null;
  shop: {
    id: string;
    name: string;
    zipCode: string;
    timezone: string;
    menuItems: string[];
  };
  mailingEmails: string[];
  actionItems: ActionItemsData | null;
  logs: { id: string; itemName: string; status: string; quantity: number; timeNoted: string }[];
  activeCampaign: {
    id: string;
    publicLinkUrl: string;
    surveyId: string;
    emailListId?: string | null;
    emailPanelId?: string | null;
  } | null;
};

const TABS: { id: Tab; label: string }[] = [
  { id: "ops", label: "Ops" },
  { id: "research", label: "Research" },
  { id: "insights", label: "Insights" },
];

export function DashboardClient({ showOwnerControls = false }: { showOwnerControls?: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("ops");

  const refresh = useCallback(async () => {
    try {
      const res = await fetchApi("/api/dashboard");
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

  const refreshActionItems = useCallback(async (force = true) => {
    const res = await fetchApi(force ? "/api/action-items?refresh=1" : "/api/action-items");
    if (!res.ok) return;
    const items = (await res.json()) as ActionItemsData;
    setData((prev) => (prev ? { ...prev, actionItems: items } : prev));
  }, []);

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
        Loading Tomorrow&apos;s Tray…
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
        <p className="font-[family-name:var(--font-fraunces)] text-2xl tracking-tight text-teal sm:text-3xl">
          Tomorrow&apos;s Tray
        </p>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-3xl tracking-tight text-ink sm:text-4xl">
          {data.shop.name}
        </h1>
        <p className="mt-2 max-w-xl text-ink-muted">
          Waste signals → counter surveys → prep decisions for tomorrow.
        </p>
      </header>

      <div
        role="tablist"
        aria-label="Dashboard sections"
        className="mb-10 flex gap-2 border-b border-line"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            data-testid={`tab-${item.id}`}
            className={`min-h-12 flex-1 px-4 py-3 text-base font-medium transition-colors sm:text-lg ${
              tab === item.id
                ? "border-b-2 border-teal text-ink"
                : "text-ink-muted hover:text-ink"
            }`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "ops" ? (
        <div className="space-y-12" role="tabpanel" data-testid="panel-ops">
          <QuickLog menuItems={data.shop.menuItems} onLogged={() => void refresh()} />
          <WasteChat onLogged={() => void refresh()} />
          <WasteLogList
            menuItems={data.shop.menuItems}
            timezone={data.shop.timezone}
            todayLogs={data.logs.map((row) => ({
              ...row,
              timeNoted: typeof row.timeNoted === "string"
                ? row.timeNoted
                : new Date(row.timeNoted).toISOString(),
            }))}
            onChanged={() => void refresh()}
          />
        </div>
      ) : null}

      {tab === "research" ? (
        <div className="space-y-12" role="tabpanel" data-testid="panel-research">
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
            </div>
            {publicUrl ? (
              <p className="break-all text-sm text-ink-muted">{publicUrl}</p>
            ) : (
              <p className="text-sm text-ink-muted">
                Run “Generate pulse survey” to publish a counter link.
              </p>
            )}
          </section>
          <MailingListPanel
            initialEmails={data.mailingEmails}
            onSent={() => void refresh()}
          />
        </div>
      ) : null}

      {tab === "insights" ? (
        <div className="space-y-12" role="tabpanel" data-testid="panel-insights">
          <ActionItems
            data={data.actionItems}
            onRefresh={() => refreshActionItems(true)}
          />
          <SurveyHistory />
        </div>
      ) : null}

      <QrModal
        url={publicUrl}
        open={qrOpen}
        onClose={() => setQrOpen(false)}
      />
    </div>
  );
}
