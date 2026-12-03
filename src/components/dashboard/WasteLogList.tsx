"use client";

import { fetchApi } from "@/lib/browserApi";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

export type WasteLogRow = {
  id: string;
  itemName: string;
  status: string;
  quantity: number;
  timeNoted: string;
};

type Props = {
  menuItems: string[];
  timezone: string;
  todayLogs: WasteLogRow[];
  onChanged?: () => void;
};

function localDateKey(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function formatTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function summarize(row: Pick<WasteLogRow, "itemName" | "status" | "quantity">) {
  return row.status === "SOLD_OUT"
    ? `Sold out · ${row.itemName}`
    : `${row.quantity}× leftover · ${row.itemName}`;
}

export function WasteLogList({ menuItems, timezone, todayLogs, onChanged }: Props) {
  const [history, setHistory] = useState<WasteLogRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{
    itemName: string;
    status: "LEFTOVER" | "SOLD_OUT";
    quantity: number;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetchApi("/api/waste?days=14");
      const data = (await res.json()) as { logs?: WasteLogRow[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not load history");
        return;
      }
      setHistory(
        (data.logs ?? []).map((row) => ({
          ...row,
          timeNoted: typeof row.timeNoted === "string"
            ? row.timeNoted
            : new Date(row.timeNoted as unknown as string).toISOString(),
        })),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, todayLogs]);

  const todayKey = localDateKey(new Date().toISOString(), timezone);
  const historyGroups = history.reduce<Record<string, WasteLogRow[]>>((acc, row) => {
    const key = localDateKey(row.timeNoted, timezone);
    if (key === todayKey) return acc;
    (acc[key] ??= []).push(row);
    return acc;
  }, {});
  const historyDates = Object.keys(historyGroups).sort((a, b) => b.localeCompare(a));

  function beginEdit(row: WasteLogRow) {
    setEditingId(row.id);
    setDraft({
      itemName: row.itemName,
      status: row.status === "LEFTOVER" ? "LEFTOVER" : "SOLD_OUT",
      quantity: row.quantity,
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(null);
  }

  function saveEdit(id: string) {
    if (!draft) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetchApi(`/api/waste/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            itemName: draft.itemName,
            status: draft.status,
            quantity: draft.status === "SOLD_OUT" ? 1 : draft.quantity,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setError(data.error ?? "Could not update log");
          return;
        }
        cancelEdit();
        await loadHistory();
        onChanged?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  function remove(id: string) {
    if (!window.confirm("Delete this waste log?")) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetchApi(`/api/waste/${id}`, { method: "DELETE" });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setError(data.error ?? "Could not delete log");
          return;
        }
        if (editingId === id) cancelEdit();
        await loadHistory();
        onChanged?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  function renderRow(row: WasteLogRow) {
    const editing = editingId === row.id && draft;
    return (
      <li
        key={row.id}
        className="border-b border-line py-2"
        data-testid={`waste-log-row-${row.id}`}
      >
        {editing ? (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
            <label className="block text-sm">
              <span className="mb-1 block text-ink-muted">Item</span>
              <select
                className="h-9 w-full rounded-md border border-line bg-white/80 px-2"
                value={draft.itemName}
                onChange={(e) => setDraft({ ...draft, itemName: e.target.value })}
                data-testid="waste-edit-item"
              >
                {[...new Set([draft.itemName, ...menuItems])].map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>
            <fieldset className="text-sm">
              <legend className="mb-1 text-ink-muted">Status</legend>
              <div className="flex h-9 gap-1">
                {(["LEFTOVER", "SOLD_OUT"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    className={`rounded-md border px-2 text-xs ${
                      draft.status === status
                        ? "border-teal bg-teal text-white"
                        : "border-line bg-white/70 text-ink"
                    }`}
                    onClick={() => setDraft({ ...draft, status })}
                    data-testid={`waste-edit-status-${status}`}
                  >
                    {status === "LEFTOVER" ? "Leftover" : "Sold out"}
                  </button>
                ))}
              </div>
            </fieldset>
            {draft.status === "LEFTOVER" ? (
              <label className="block text-sm">
                <span className="mb-1 block text-ink-muted">Qty</span>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  className="h-9 w-20 rounded-md border border-line bg-white/80 px-2"
                  value={draft.quantity}
                  onChange={(e) => setDraft({ ...draft, quantity: Number(e.target.value) || 1 })}
                  data-testid="waste-edit-qty"
                />
              </label>
            ) : <div />}
            <div className="flex gap-2">
              <Button type="button" size="sm" disabled={pending} onClick={() => saveEdit(row.id)} data-testid="waste-edit-save">
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={cancelEdit}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div>
              <span className="font-medium text-ink">{summarize(row)}</span>
              <span className="ml-2 text-ink-muted">{formatTime(row.timeNoted, timezone)}</span>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => beginEdit(row)}
                data-testid={`waste-edit-${row.id}`}
              >
                Edit
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={pending}
                onClick={() => remove(row.id)}
                data-testid={`waste-delete-${row.id}`}
              >
                Delete
              </Button>
            </div>
          </div>
        )}
      </li>
    );
  }

  const todayRows = todayLogs.map((row) => ({
    ...row,
    timeNoted: row.timeNoted || new Date().toISOString(),
  }));

  return (
    <div className="space-y-8">
      <section className="space-y-2" aria-labelledby="today-logs-heading">
        <h2
          id="today-logs-heading"
          className="font-display text-2xl tracking-tight text-forest"
        >
          Today’s logs
        </h2>
        {todayRows.length ? (
          <ul className="text-ink-muted" data-testid="waste-log-list">
            {todayRows.map(renderRow)}
          </ul>
        ) : (
          <p className="rounded-xl border border-line bg-oat px-4 py-3 text-sm text-ink-muted">No waste logged yet today.</p>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="history-logs-heading">
        <div>
          <h2
            id="history-logs-heading"
            className="font-display text-2xl tracking-tight text-forest"
          >
            History
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Entries from the last 14 days in your shop&rsquo;s time zone.
          </p>
        </div>
        {historyDates.length === 0 ? (
          <p className="text-sm text-ink-muted" data-testid="waste-history-empty">
            No earlier logs in the last 14 days.
          </p>
        ) : (
          <div className="space-y-4" data-testid="waste-history">
            {historyDates.map((date) => (
              <div key={date}>
                <h3 className="text-sm font-medium text-ink">{date}</h3>
                <ul className="text-ink-muted">
                  {historyGroups[date]!.map(renderRow)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
