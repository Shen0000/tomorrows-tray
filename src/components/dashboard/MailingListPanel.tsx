"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

type Props = {
  initialEmails: string[];
  hasLiveSurvey: boolean;
  onSent?: () => void;
};

function splitEmails(raw: string): string[] {
  return [...new Set(
    raw
      .split(/[\s,;]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )];
}

export function MailingListPanel({ initialEmails, hasLiveSurvey, onSent }: Props) {
  const [raw, setRaw] = useState(initialEmails.join("\n"));
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<{
    surveyId: string;
    conversationId: string;
    emailCount: number;
    message: string;
  } | null>(null);

  const emails = splitEmails(raw);

  function saveList() {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/mailing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "save", emails }),
        });
        const data = await res.json() as { error?: string; emails?: string[] };
        if (!res.ok) {
          setError(data.error ?? "Could not save list");
          return;
        }
        setRaw((data.emails ?? emails).join("\n"));
        setMessage(`Saved ${data.emails?.length ?? emails.length} address(es).`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  function prepareSend() {
    setError(null);
    setMessage(null);
    setPreview(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/mailing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "prepare", emails }),
        });
        const data = await res.json() as {
          ok?: boolean;
          sent?: boolean;
          error?: string;
          surveyId?: string;
          conversationId?: string;
          emailCount?: number;
          message?: string;
        };
        if (!res.ok || !data.ok) {
          setError(data.error ?? data.message ?? "Could not prepare send");
          return;
        }
        if (data.sent) {
          setPreview(null);
          setMessage(data.message ?? "Survey invitations sent.");
          onSent?.();
          return;
        }
        if (!data.surveyId || !data.conversationId) {
          setError(data.error ?? data.message ?? "Could not prepare send");
          return;
        }
        setPreview({
          surveyId: data.surveyId,
          conversationId: data.conversationId,
          emailCount: data.emailCount ?? emails.length,
          message: data.message ?? "",
        });
        setMessage(`Ready to email ${data.emailCount ?? emails.length} address(es). Approve to send.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  function confirmSend() {
    if (!preview) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/mailing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "confirm",
            emails,
            surveyId: preview.surveyId,
            conversationId: preview.conversationId,
          }),
        });
        const data = await res.json() as {
          ok?: boolean;
          sent?: boolean;
          needsConfirm?: boolean;
          error?: string;
          message?: string;
          conversationId?: string;
          surveyId?: string;
          emailCount?: number;
        };
        if (!res.ok || !data.ok) {
          setError(data.error ?? data.message ?? "Send failed");
          return;
        }
        if (data.sent) {
          setPreview(null);
          setMessage(data.message ?? "Survey invitations sent.");
          onSent?.();
          return;
        }
        if (data.needsConfirm && data.conversationId) {
          setPreview({
            surveyId: data.surveyId ?? preview.surveyId,
            conversationId: data.conversationId,
            emailCount: data.emailCount ?? preview.emailCount,
            message: data.message ?? "",
          });
          setMessage(data.message ?? "Flashpoint needs another approval to finish sending.");
          return;
        }
        setError(data.message ?? "Send did not complete. Prepare again.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      }
    });
  }

  return (
    <section className="space-y-4" aria-labelledby="mailing-heading">
      <div>
        <h2
          id="mailing-heading"
          className="font-[family-name:var(--font-fraunces)] text-2xl text-ink"
        >
          Email list
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Paste first-party addresses (aliases like you+1@gmail.com work). Flashpoint sends tracked invites after you approve — no paid recruitment.
        </p>
      </div>

      <textarea
        className="min-h-28 w-full rounded-md border border-line bg-white/80 px-3 py-2 font-mono text-sm"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        placeholder={"you@example.com\nyou+1@example.com"}
        data-testid="mailing-emails"
      />

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={pending || emails.length === 0}
          onClick={saveList}
          data-testid="mailing-save"
        >
          Save list
        </Button>
        <Button
          type="button"
          disabled={pending || emails.length === 0 || !hasLiveSurvey}
          onClick={prepareSend}
          data-testid="mailing-prepare"
        >
          {pending && !preview ? "Preparing…" : "Prepare send"}
        </Button>
        {preview ? (
          <Button
            type="button"
            disabled={pending}
            onClick={confirmSend}
            data-testid="mailing-confirm"
          >
            {pending ? "Sending…" : `Approve send (${preview.emailCount})`}
          </Button>
        ) : null}
      </div>

      {!hasLiveSurvey ? (
        <p className="text-sm text-ink-muted">Publish a live pulse survey before emailing.</p>
      ) : null}
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
      {message ? <p className="text-sm text-ok" data-testid="mailing-ok">{message}</p> : null}
    </section>
  );
}
