"use client";

import { fetchApi, logApiResult } from "@/lib/browserApi";
import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/ui/button";

type ShopForm = {
  name: string;
  category: string | null;
  zipCode: string;
  timezone: string;
  menuItems: string[];
};

type DocumentEntry = {
  id: string;
  title: string;
  kind: string;
  fileName: string;
  createdAt: string;
};

const field = "mt-1 w-full rounded-md border border-line bg-white/80 px-3 py-2";

export function OwnerSetup({
  initialShop,
  initialDocuments,
  accountControl,
}: {
  initialShop: ShopForm | null;
  initialDocuments: DocumentEntry[];
  accountControl: ReactNode;
}) {
  const [hasShop, setHasShop] = useState(Boolean(initialShop));
  const [documents, setDocuments] = useState(initialDocuments);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState("");
  const [uploadFeedback, setUploadFeedback] = useState("");

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setProfileFeedback("");
    try {
      const response = await fetchApi("/api/shop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          category: form.get("category"),
          zipCode: form.get("zipCode"),
          timezone: form.get("timezone"),
          menuItems: String(form.get("menu") ?? "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
        }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not save your shop.");
      setHasShop(true);
      setProfileFeedback("Shop profile saved.");
    } catch (error) {
      setProfileFeedback(error instanceof Error ? error.message : "Could not save your shop.");
    } finally {
      setSaving(false);
    }
  }

  async function uploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    setUploading(true);
    setUploadFeedback("");
    try {
      const response = await fetchApi("/api/documents", { method: "POST", body: form });
      const result = await response.json() as { document?: DocumentEntry; error?: string };
      logApiResult(response, "Document upload result", {
        saved: response.ok && Boolean(result.document),
        kind: result.document?.kind,
      });
      if (!response.ok || !result.document) throw new Error(result.error ?? "Could not upload document.");
      const document = result.document;
      setDocuments((current) => [document, ...current]);
      setUploadFeedback("Document uploaded.");
      element.reset();
    } catch (error) {
      setUploadFeedback(error instanceof Error ? error.message : "Could not upload document.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <Brand />
          <h1 className="mt-3 font-display text-4xl tracking-tight text-forest">
            {initialShop ? "Shop settings" : "Set up your shop"}
          </h1>
        </div>
        <nav aria-label="Owner controls" className="flex items-center gap-3">
          {hasShop ? (
            <Link href="/dashboard" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-forest px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-forest-hover">
              Open dashboard <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          ) : null}
          {accountControl}
        </nav>
      </header>
      <form onSubmit={saveProfile} className="space-y-4 border-y border-line py-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm">Shop name
            <input name="name" className={field} defaultValue={initialShop?.name} maxLength={100} required />
          </label>
          <label className="text-sm">Business type
            <input name="category" className={field} defaultValue={initialShop?.category ?? ""} placeholder="Bakery" maxLength={60} required />
          </label>
          <label className="text-sm">ZIP code
            <input name="zipCode" className={field} defaultValue={initialShop?.zipCode} inputMode="numeric" pattern="[0-9]{5}" required />
          </label>
          <label className="text-sm">Time zone
            <input name="timezone" className={field} list="shop-timezones" defaultValue={initialShop?.timezone ?? "America/New_York"} required />
            <datalist id="shop-timezones">
              {["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"].map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </label>
        </div>
        <label className="block text-sm">Menu items (one per line)
          <textarea name="menu" className={field} rows={4} defaultValue={initialShop?.menuItems.join("\n")} required />
        </label>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save shop profile"}</Button>
        {profileFeedback ? <p role="status" className="text-sm">{profileFeedback}</p> : null}
      </form>

      {hasShop ? (
        <section className="space-y-4">
          <h2 className="font-[family-name:var(--font-fraunces)] text-2xl">Business documents</h2>
          <p className="text-sm text-ink-muted">Add a menu or operating procedure to guide research and prep notes. Upload .txt, .md, .csv, or a PDF with selectable text, up to 256 KB. PDFs can be up to 20 pages.</p>
          <form onSubmit={uploadDocument} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm">Title (optional)
                <input name="title" className={field} maxLength={120} />
              </label>
              <label className="text-sm">Document type
                <select name="kind" className={field}>
                  <option value="SOP">Operating procedure</option>
                  <option value="MENU">Menu</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
            </div>
            <label className="block text-sm">Document file
              <input name="file" type="file" className={field} accept=".txt,.md,.csv,.pdf" required />
            </label>
            <Button type="submit" disabled={uploading}>{uploading ? "Uploading…" : "Upload document"}</Button>
            {uploadFeedback ? <p role="status" className="text-sm">{uploadFeedback}</p> : null}
          </form>
          {documents.length ? (
            <ul className="divide-y divide-line border-y border-line" aria-label="Uploaded documents">
              {documents.map((document) => (
                <li key={document.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                  <span className="font-medium">{document.title}</span>
                  <span className="text-ink-muted">{document.kind} · {document.fileName}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
