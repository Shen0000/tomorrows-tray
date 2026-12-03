"use client";

import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";

type Props = {
  url: string | null;
  open: boolean;
  onClose: () => void;
};

export function QrModal({ url, open, onClose }: Props) {
  if (!open || !url) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-title"
      data-testid="qr-modal"
    >
      <div className="w-full max-w-sm rounded-lg bg-paper p-6 shadow-lg">
        <h2
          id="qr-title"
          className="font-[family-name:var(--font-fraunces)] text-xl text-ink"
        >
          Counter QR
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Print or show at checkout for the pulse survey.
        </p>
        <div className="mt-6 flex justify-center rounded-md bg-white p-4">
          <QRCodeSVG value={url} size={200} level="M" includeMargin />
        </div>
        <a href={url} className="mt-3 block break-all text-center text-xs text-teal underline">Open pulse survey</a>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
