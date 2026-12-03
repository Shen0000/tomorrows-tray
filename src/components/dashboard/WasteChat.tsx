"use client";

import { fetchApi } from "@/lib/browserApi";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

type Props = {
  onLogged?: () => void;
};

type ParseResponse = {
  ok?: boolean;
  created?: { itemName: string; status: string; quantity: number }[];
  ambiguous?: string[];
  notes?: string;
  error?: string;
};

export function WasteChat({ onLogged }: Props) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ParseResponse | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    setResult(null);
    startTransition(async () => {
      try {
        const res = await fetchApi("/api/waste/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        const data = (await res.json()) as ParseResponse;
        if (!res.ok && !data.created?.length) {
          setError(data.error ?? "Could not parse waste note");
          return;
        }
        setResult(data);
        if (data.created?.length) {
          setText("");
          onLogged?.();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  return (
    <section className="space-y-4" aria-labelledby="waste-chat-heading">
      <div>
        <h2
          id="waste-chat-heading"
          className="font-[family-name:var(--font-fraunces)] text-2xl text-ink"
        >
          Log in plain language
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Example: “sold out of croissants, leftover 6 matcha”. Claude formats the entries.
        </p>
      </div>

      <textarea
        className="min-h-24 w-full rounded-md border border-line bg-white/80 px-3 py-2 text-sm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Describe today’s sellouts and leftovers…"
        data-testid="waste-chat-input"
      />

      <Button
        type="button"
        onClick={submit}
        disabled={pending || text.trim().length < 3}
        data-testid="waste-chat-submit"
      >
        {pending ? "Parsing…" : "Parse & log"}
      </Button>

      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {result?.created?.length ? (
        <ul className="space-y-1 text-sm text-ok" data-testid="waste-chat-created">
          {result.created.map((row, i) => (
            <li key={`${row.itemName}-${i}`}>
              Logged {row.status === "SOLD_OUT" ? "sold out" : `${row.quantity}× leftover`}: {row.itemName}
            </li>
          ))}
        </ul>
      ) : null}

      {result?.ambiguous?.length ? (
        <p className="text-sm text-ink-muted" data-testid="waste-chat-ambiguous">
          Need clarification: {result.ambiguous.join("; ")}
        </p>
      ) : null}
    </section>
  );
}
