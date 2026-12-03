"use client";

import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import {
  ArrowDown, ArrowUpRight, CalendarDays, ChartColumnIncreasing, ClipboardList,
  LayoutDashboard, Mail, MessageSquare, QrCode, Settings2,
} from "lucide-react";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/ui/button";
import { OpenResearch } from "@/components/research/OpenResearch";
import { fetchApi } from "@/lib/browserApi";
import type { FlashpointResearchMode } from "@/lib/researchTypes";
import { ActionItems, type ActionItemsData } from "./ActionItems";
import { CopilotPanel } from "./CopilotPanel";
import { MailingListPanel } from "./MailingListPanel";
import { QrModal } from "./QrModal";
import { QuickLog } from "./QuickLog";
import { SurveyHistory } from "./SurveyHistory";
import { WasteChat } from "./WasteChat";
import { WasteLogList } from "./WasteLogList";

const tabs = [
  { id: "ops", label: "Overview", icon: LayoutDashboard },
  { id: "research", label: "Research", icon: MessageSquare },
  { id: "insights", label: "Insights", icon: ChartColumnIncreasing },
] as const;

type Tab = (typeof tabs)[number]["id"];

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
  metrics: {
    wasteToday: number;
    qrResponses: number;
    emailResponses: number | null;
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

export function DashboardClient({ showOwnerControls = false }: { showOwnerControls?: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("ops");
  const [verticalTabs, setVerticalTabs] = useState(false);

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

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 1024px)");
    const update = () => setVerticalTabs(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);

  const refreshActionItems = useCallback(async (force = true) => {
    const res = await fetchApi(force ? "/api/action-items?refresh=1" : "/api/action-items");
    if (!res.ok) return;
    const items = (await res.json()) as ActionItemsData;
    setData((prev) => (prev ? { ...prev, actionItems: items } : prev));
  }, []);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const nextKey = verticalTabs ? "ArrowDown" : "ArrowRight";
    const previousKey = verticalTabs ? "ArrowUp" : "ArrowLeft";
    const nextIndex = event.key === nextKey ? (index + 1) % tabs.length
      : event.key === previousKey ? (index - 1 + tabs.length) % tabs.length
      : event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex].id;
    setTab(nextTab);
    document.getElementById(`tab-${nextTab}`)?.focus();
  }

  const publicUrl = data?.activeCampaign?.publicLinkUrl ?? null;
  const shopDate = data && new Intl.DateTimeFormat("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: data.shop.timezone,
  }).format(new Date());

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line bg-paper px-4 sm:px-6 lg:sticky lg:top-0 lg:h-screen lg:flex-col lg:flex-nowrap lg:items-stretch lg:justify-start lg:border-r lg:border-b-0 lg:px-5 lg:py-6">
        <Link href="/dashboard" aria-label="Tomorrow’s Tray dashboard" className="order-1 flex min-h-16 w-fit items-center lg:min-h-10">
          <Brand />
        </Link>

        <div
          role="tablist"
          aria-label="Dashboard sections"
          aria-orientation={verticalTabs ? "vertical" : "horizontal"}
          className="order-3 grid w-full grid-cols-3 gap-1 pb-3 lg:order-2 lg:mt-9 lg:flex lg:flex-col lg:gap-1.5"
        >
          {tabs.map(({ id, label, icon: Icon }, index) => (
            <button
              key={id}
              id={`tab-${id}`}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              data-testid={`tab-${id}`}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-1.5 text-xs font-semibold transition-colors sm:gap-2.5 sm:text-sm lg:justify-start lg:px-3.5 ${
                tab === id ? "bg-forest text-white" : "text-ink-muted hover:bg-oat hover:text-forest"
              }`}
              onClick={() => setTab(id)}
              onKeyDown={(event) => moveTab(event, index)}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label}
            </button>
          ))}
        </div>

        {showOwnerControls ? (
          <nav aria-label="Owner controls" className="order-2 flex items-center gap-2.5 lg:order-3 lg:mt-auto lg:justify-between lg:border-t lg:border-line lg:pt-4">
            <Link href="/onboarding" aria-label="Shop settings" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold text-forest hover:bg-oat lg:px-2.5">
              <Settings2 aria-hidden="true" className="size-4" />
              <span className="hidden lg:inline">Shop settings</span>
            </Link>
            <UserButton />
          </nav>
        ) : null}
      </aside>

      <main id="main-content" className="min-w-0 px-4 pt-6 pb-12 sm:px-6 sm:pt-8 lg:px-9 xl:px-11">
        <div className="mx-auto max-w-6xl">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-3 sm:mb-7">
            <h1 className="min-w-0 text-balance font-display text-[clamp(2rem,4vw,3rem)] leading-tight tracking-[-0.04em] text-forest">
              {data?.shop.name ?? "Shop dashboard"}
            </h1>
            {shopDate ? (
              <p className="flex items-center gap-2 text-sm font-medium text-ink-muted sm:pb-1">
                <CalendarDays aria-hidden="true" className="size-4" />{shopDate}
              </p>
            ) : null}
          </header>

          {error ? (
            <div className="workspace-card mb-5 flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-danger" role="alert">{error}</p>
              <Button type="button" size="sm" variant="secondary" onClick={() => void refresh()}>Try again</Button>
            </div>
          ) : null}
          {!data && !error ? (
            <p className="workspace-card text-sm text-ink-muted" role="status" data-testid="dashboard-loading">
              Loading Tomorrow&rsquo;s Tray…
            </p>
          ) : null}

          <section id="panel-ops" role="tabpanel" aria-labelledby="tab-ops" tabIndex={0} hidden={tab !== "ops"} data-testid="panel-ops">
            {data && tab === "ops" ? (
              <div className="space-y-5 sm:space-y-6">
                <div className="forest-panel relative isolate overflow-hidden rounded-[1.75rem] bg-forest px-5 py-6 text-white sm:px-8 sm:py-8">
                  <div aria-hidden="true" className="pointer-events-none absolute -right-10 -bottom-24 -z-10 size-52 rounded-full bg-sunrise opacity-90 sm:right-10 sm:-bottom-36 sm:size-72" />
                  <div className="relative max-w-lg pr-8">
                    <h2 className="font-display text-3xl leading-tight tracking-[-0.03em] sm:text-4xl">Today&rsquo;s activity</h2>
                    <p className="mt-2 max-w-[24rem] text-pretty text-sm leading-relaxed text-white/85 sm:text-base">
                      Keep track of what sold out and what was left at the counter.
                    </p>
                    <a href="#quick-log-heading" className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-sunrise px-4 py-2 text-sm font-bold text-ink hover:bg-sunrise-tint">
                      Log an item <ArrowDown aria-hidden="true" className="size-4" />
                    </a>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3" aria-label="Shop activity counts">
                  {[
                    { label: "Waste entries", value: data.metrics.wasteToday, detail: "Recorded today", icon: ClipboardList, tone: "bg-paper-deep text-forest" },
                    { label: "QR responses", value: data.metrics.qrResponses, detail: publicUrl ? "Current pulse survey" : "No live pulse", icon: QrCode, tone: "bg-sunrise-tint text-accent" },
                    { label: "Email responses", value: data.metrics.emailResponses, detail: data.metrics.emailResponses === null ? "Pending sync" : "Current pulse survey", icon: Mail, tone: "bg-paper-deep text-forest" },
                  ].map(({ label, value, detail, icon: Icon, tone }) => (
                    <div key={label} className="flex min-w-0 items-start gap-3 rounded-2xl border border-line bg-paper p-4 sm:flex-col sm:gap-4 xl:flex-row">
                      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tone}`}><Icon aria-hidden="true" className="size-4.5" /></span>
                      <dl className="min-w-0">
                        <dt className="text-sm font-semibold text-ink">{label}</dt>
                        <dd className="mt-1 text-2xl leading-none font-bold tracking-tight text-forest tabular-nums">{value ?? "—"}</dd>
                        <dd className="mt-1.5 text-xs text-ink-muted">{detail}</dd>
                      </dl>
                    </div>
                  ))}
                </div>

                <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
                  <div className="workspace-card"><QuickLog menuItems={data.shop.menuItems} onLogged={() => void refresh()} /></div>
                  <div className="workspace-card"><WasteChat onLogged={() => void refresh()} /></div>
                </div>
                <div className="workspace-card">
                  <WasteLogList
                    menuItems={data.shop.menuItems}
                    timezone={data.shop.timezone}
                    todayLogs={data.logs}
                    onChanged={() => void refresh()}
                  />
                </div>
              </div>
            ) : null}
          </section>

          <section id="panel-research" role="tabpanel" aria-labelledby="tab-research" tabIndex={0} hidden={tab !== "research"} data-testid="panel-research">
            {data && tab === "research" ? (
              <div className="space-y-5 sm:space-y-6">
                <div className="workspace-card"><OpenResearch flashpointMode={data.flashpointResearchMode} /></div>
                <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
                  <div className="workspace-card">
                    <CopilotPanel
                      mode={data.legacyResearchMode ?? "local"}
                      onResult={(result) => {
                        void refresh();
                        if (result.ok && result.publicLinkUrl) setQrOpen(true);
                      }}
                    />
                  </div>
                  <section className="workspace-card space-y-4" aria-labelledby="survey-qr-heading">
                    <div className="grid size-10 place-items-center rounded-xl bg-sunrise-tint text-accent"><QrCode aria-hidden="true" className="size-5" /></div>
                    <h2 id="survey-qr-heading" className="font-display text-2xl tracking-tight text-forest">Survey QR</h2>
                    <p className="text-sm leading-relaxed text-ink-muted">
                      {publicUrl ? "Show this code at the counter so customers can open your pulse survey." : "Generate a pulse survey to get a QR code for the counter."}
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <Button type="button" disabled={!publicUrl} onClick={() => setQrOpen(true)} data-testid="open-qr">Show QR</Button>
                      {publicUrl ? (
                        <a href={publicUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-forest hover:underline">
                          Open survey <ArrowUpRight aria-hidden="true" className="size-4" />
                        </a>
                      ) : null}
                    </div>
                  </section>
                </div>
                <div className="workspace-card">
                  <MailingListPanel
                    initialEmails={data.mailingEmails}
                    activeSurveyId={data.activeCampaign?.surveyId}
                    onSent={() => void refresh()}
                  />
                </div>
              </div>
            ) : null}
          </section>

          <section id="panel-insights" role="tabpanel" aria-labelledby="tab-insights" tabIndex={0} hidden={tab !== "insights"} data-testid="panel-insights">
            {data && tab === "insights" ? (
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                <div className="workspace-card"><ActionItems data={data.actionItems} onRefresh={() => refreshActionItems(true)} /></div>
                <div className="workspace-card"><SurveyHistory /></div>
              </div>
            ) : null}
          </section>

          <QrModal url={publicUrl} open={qrOpen} onClose={() => setQrOpen(false)} />
        </div>
      </main>
    </div>
  );
}
