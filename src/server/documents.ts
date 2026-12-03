import { dirname, join, sep } from "node:path";
import { z } from "zod";
import { prisma } from "./db";

export const DOCUMENT_MAX_BYTES = 256 * 1024;
const MULTIPART_MAX_BYTES = DOCUMENT_MAX_BYTES + 8 * 1024;
const MAX_DOCUMENT_CHARS = 60_000;
const DOCUMENT_FILE_NAME = /\.(txt|md|csv|pdf)$/i;
const PDF_MAX_PAGES = 20;
const documentFields = z.object({
  title: z.string().trim().min(1).max(120),
  kind: z.enum(["SOP", "MENU", "OTHER"]),
});

const metadata = { id: true, title: true, kind: true, fileName: true, createdAt: true } as const;

export class DocumentInputError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function listBusinessDocuments(shopId: string) {
  return prisma.businessDocument.findMany({
    where: { shopId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: metadata,
  });
}

async function readDocumentForm(request: Request): Promise<FormData> {
  const type = request.headers.get("content-type");
  if (!type?.startsWith("multipart/form-data;") || !request.body) {
    throw new DocumentInputError("Upload a document using the upload form.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MULTIPART_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new DocumentInputError("The file must be 256 KB or smaller.", 413);
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }

  try {
    return await new Response(new Blob(chunks), { headers: { "Content-Type": type } }).formData();
  } catch {
    throw new DocumentInputError("Could not read the upload.");
  }
}

async function extractPdfText(bytes: Uint8Array<ArrayBuffer>) {
  if (!new TextDecoder("ascii").decode(bytes.subarray(0, 1024)).includes("%PDF-")) {
    throw new DocumentInputError("Choose a valid PDF file.");
  }

  const { getDocument, PasswordException } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Vercel traces the PDF.js module and assets, so resolve the module's path in the deployed function.
  const resolveFromApp = process.getBuiltinModule("module").createRequire(join(process.cwd(), "package.json")).resolve;
  const pdfModule = resolveFromApp("pdfjs-dist/legacy/build/pdf.mjs");
  const pdfAssets = join(dirname(pdfModule), "..", "..");
  const task = getDocument({
    // PDF.js can take ownership of this buffer. Keep the original for storage.
    data: bytes.slice(),
    cMapUrl: join(pdfAssets, "cmaps") + sep,
    standardFontDataUrl: join(pdfAssets, "standard_fonts") + sep,
    useWorkerFetch: false,
    useWasm: false,
    enableXfa: false,
    stopAtErrors: true,
  });

  try {
    const pdf = await task.promise;
    if (pdf.numPages > PDF_MAX_PAGES) {
      throw new DocumentInputError(`The PDF must be ${PDF_MAX_PAGES} pages or fewer.`, 413);
    }
    const pages: string[] = [];
    let chars = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      const text = items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
      page.cleanup();
      if (!text) continue;
      chars += text.length + (pages.length ? 1 : 0);
      if (chars > MAX_DOCUMENT_CHARS) {
        throw new DocumentInputError("The document must be 60,000 characters or fewer.", 413);
      }
      pages.push(text);
    }
    if (!pages.length) {
      throw new DocumentInputError("This PDF has no selectable text. Upload a text-based PDF or a UTF-8 text file.");
    }
    return pages.join("\n");
  } catch (error) {
    if (error instanceof DocumentInputError) throw error;
    if (error instanceof PasswordException) {
      throw new DocumentInputError("Upload a PDF without password protection.");
    }
    throw new DocumentInputError("Could not read this PDF. Try exporting it again.");
  } finally {
    await task.destroy();
  }
}

export async function saveBusinessDocument(shopId: string, request: Request) {
  const form = await readDocumentForm(request);
  const file = form.get("file");
  if (!(file instanceof File) || !DOCUMENT_FILE_NAME.test(file.name)) {
    throw new DocumentInputError("Choose a .txt, .md, .csv, or .pdf file.");
  }
  if (file.size > DOCUMENT_MAX_BYTES) {
    throw new DocumentInputError("The file must be 256 KB or smaller.", 413);
  }
  const fileName = file.name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").slice(-120);
  const fields = documentFields.safeParse({
    title: String(form.get("title") ?? "").trim() || fileName,
    kind: form.get("kind"),
  });
  if (!fields.success) throw new DocumentInputError("Enter a title and choose a document type.");

  const fileBytes = new Uint8Array(await file.arrayBuffer());
  let textContent: string;
  if (/\.pdf$/i.test(file.name)) {
    textContent = await extractPdfText(fileBytes);
  } else {
    try {
      textContent = new TextDecoder("utf-8", { fatal: true }).decode(fileBytes).trim();
    } catch {
      throw new DocumentInputError("The document must contain UTF-8 text.");
    }
  }
  if (!textContent || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(textContent)) {
    throw new DocumentInputError("The document must contain readable text.");
  }
  if (textContent.length > MAX_DOCUMENT_CHARS) {
    throw new DocumentInputError("The document must be 60,000 characters or fewer.", 413);
  }

  return prisma.businessDocument.create({
    data: { shopId, ...fields.data, fileName, fileBytes, textContent },
    select: metadata,
  });
}

export function sanitizeDocumentExcerpt(text: string) {
  return text
    .normalize("NFKC")
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, "[redacted]")
    .replace(/\b(?:password|passphrase|api[_ -]?key|private[_ -]?key|secret|token)\s*[:=][^\r\n]*/gi, "[redacted]")
    .replace(/\b(?:Bearer\s+[\w.+/-]+=*|sk[-_][\w-]{8,}|0x[a-f0-9]{64}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi, "[redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[link removed]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email removed]")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
}

export async function loadDocumentExcerpts(shopId: string) {
  const documents = await prisma.businessDocument.findMany({
    where: { shopId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 6,
    select: { textContent: true, kind: true, title: true },
  });
  return documents
    .map(({ kind, title, textContent }) => ({ kind, title: sanitizeDocumentExcerpt(title), excerpt: sanitizeDocumentExcerpt(textContent).slice(0, 800) }))
    .filter(({ excerpt }) => excerpt.length > 0);
}
