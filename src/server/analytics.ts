import { usesDemoShop } from "@/lib/demoMode";
import { prisma } from "./db";
import { log } from "@/lib/log";

export type SnapshotSourceType = "QR_REAL" | "EMAIL_LIST";

export type FrequencyBucket = {
  label: string;
  count: number;
};

export type QuestionFrequency = {
  questionId?: string;
  question?: string;
  buckets: FrequencyBucket[];
  totalResponses?: number;
};

export type ParsedFrequencies = QuestionFrequency & {
  questions?: QuestionFrequency[];
};

export async function upsertAnalyticsSnapshot(opts: {
  shopId: string;
  surveyId: string;
  sourceType: SnapshotSourceType;
  panelId: string;
  rawJson: string;
}) {
  const existing = await prisma.analyticsSnapshot.findFirst({
    where: {
      shopId: opts.shopId,
      surveyId: opts.surveyId,
      sourceType: opts.sourceType,
      panelId: opts.panelId,
    },
    orderBy: { syncedAt: "desc" },
  });

  if (existing) {
    return prisma.analyticsSnapshot.update({
      where: { id: existing.id },
      data: {
        rawJson: opts.rawJson,
        syncedAt: new Date(),
      },
    });
  }

  return prisma.analyticsSnapshot.create({
    data: {
      shopId: opts.shopId,
      surveyId: opts.surveyId,
      sourceType: opts.sourceType,
      panelId: opts.panelId,
      rawJson: opts.rawJson,
    },
  });
}

export async function getLatestSnapshotPair(
  shopId: string,
  surveyId: string,
  emailPanelId: string | null = null,
) {
  const scope = usesDemoShop() ? { OR: [{ shopId }, { shopId: null }] } : { shopId };
  const [qr, email] = await Promise.all([
    prisma.analyticsSnapshot.findFirst({
      where: { ...scope, surveyId, sourceType: "QR_REAL", panelId: "open" },
      orderBy: { syncedAt: "desc" },
    }),
    emailPanelId
      ? prisma.analyticsSnapshot.findFirst({
          where: { ...scope, surveyId, sourceType: "EMAIL_LIST", panelId: emailPanelId },
          orderBy: { syncedAt: "desc" },
        })
      : null,
  ]);
  return { qr, email, /** @deprecated alias */ synthetic: email };
}

/** Pull the first JSON object from free text / markdown fences. */
export function extractJsonObject(text: string): unknown | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? text;
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    // fall through
  }
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(candidate.slice(start, end + 1)) as unknown;
    } catch {
      return null;
    }
  }
  const arrStart = candidate.indexOf("[");
  const arrEnd = candidate.lastIndexOf("]");
  if (arrStart >= 0 && arrEnd > arrStart) {
    try {
      return JSON.parse(candidate.slice(arrStart, arrEnd + 1)) as unknown;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Best-effort parse of frequency tables from Flashpoint REST, tool_survey
 * narration, or our own normalized snapshots.
 */
export function parseFrequencies(rawJson: string): ParsedFrequencies {
  try {
    const data = JSON.parse(rawJson) as unknown;
    return extractFrequencies(data);
  } catch {
    const recovered = extractJsonObject(rawJson);
    if (recovered) return extractFrequencies(recovered);
    return { buckets: [] };
  }
}

function extractFrequencies(data: unknown): ParsedFrequencies {
  if (!data) return { buckets: [] };

  // Flashpoint REST: array of { text, distribution: [{ value, count }] }
  if (Array.isArray(data)) {
    const questions = data
      .map((item) => questionFromUnknown(item))
      .filter((q): q is QuestionFrequency => !!q);
    return packQuestions(questions, undefined);
  }

  if (typeof data !== "object") return { buckets: [] };
  const obj = data as Record<string, unknown>;
  const totalResponses = readTotalResponses(obj);

  // Already normalized by us
  if (Array.isArray(obj.buckets)) {
    return {
      question: typeof obj.question === "string" ? obj.question : undefined,
      buckets: normalizeBuckets(obj.buckets),
      totalResponses,
      questions: Array.isArray(obj.questions)
        ? obj.questions
            .map((q) => questionFromUnknown(q))
            .filter((q): q is QuestionFrequency => !!q)
        : undefined,
    };
  }

  if (Array.isArray(obj.chart)) {
    return {
      question: typeof obj.question === "string" ? obj.question : undefined,
      buckets: normalizeBuckets(obj.chart),
      totalResponses,
    };
  }

  // Claude / agent map: { frequencies: { Q1: { n: 3, "Yes": 2, "No": 1 }, ... } }
  if (obj.frequencies && typeof obj.frequencies === "object" && !Array.isArray(obj.frequencies)) {
    const questions = Object.entries(obj.frequencies as Record<string, unknown>).map(
      ([key, value]) => questionFromMapEntry(key, value),
    );
    return packQuestions(questions, totalResponses);
  }

  // Array of frequency rows under frequencies
  if (Array.isArray(obj.frequencies)) {
    // Could be REST-like objects OR flat {label,count} rows
    if (obj.frequencies.some((f) => f && typeof f === "object" && "distribution" in (f as object))) {
      const questions = obj.frequencies
        .map((item) => questionFromUnknown(item))
        .filter((q): q is QuestionFrequency => !!q);
      return packQuestions(questions, totalResponses);
    }
    return {
      question: typeof obj.question === "string" ? obj.question : undefined,
      buckets: normalizeBuckets(obj.frequencies),
      totalResponses,
    };
  }

  // Nested questions array
  if (Array.isArray(obj.questions) && obj.questions.length > 0) {
    const questions = obj.questions
      .map((item) => questionFromUnknown(item))
      .filter((q): q is QuestionFrequency => !!q);
    return packQuestions(questions, totalResponses);
  }

  // Single REST frequency object
  const single = questionFromUnknown(obj);
  if (single && single.buckets.length) {
    return { ...single, totalResponses };
  }

  return { buckets: [], totalResponses };
}

function packQuestions(
  questions: Array<QuestionFrequency>,
  totalResponses: number | undefined,
): ParsedFrequencies {
  const usable = questions.filter((q) => q.buckets.length > 0);
  if (!usable.length) return { buckets: [], totalResponses, questions };
  // Prefer first closed-ended question with 2+ options for the dashboard chart
  const primary =
    usable.find((q) => q.buckets.length >= 2) ?? usable[0];
  return {
    question: primary.question,
    buckets: primary.buckets,
    questions: usable,
    totalResponses,
  };
}

function questionFromUnknown(
  item: unknown,
): QuestionFrequency | null {
  if (!item || typeof item !== "object") return null;
  const row = item as Record<string, unknown>;
  const metadata = {
    questionId: typeof row.question_id === "string"
      ? row.question_id
      : typeof row.questionId === "string" ? row.questionId : undefined,
    totalResponses: readTotalResponses(row),
  };

  if (Array.isArray(row.distribution)) {
    return {
      ...metadata,
      question:
        (typeof row.text === "string" && row.text) ||
        (typeof row.label === "string" && row.label) ||
        (typeof row.question_id === "string" && row.question_id) ||
        undefined,
      buckets: normalizeBuckets(
        row.distribution.map((d) => {
          if (!d || typeof d !== "object") return d;
          const x = d as Record<string, unknown>;
          return {
            label: x.value ?? x.label ?? x.option ?? x.answer,
            count: x.count ?? x.n,
          };
        }),
      ),
    };
  }

  if (Array.isArray(row.options)) {
    return {
      ...metadata,
      question:
        (typeof row.text === "string" && row.text) ||
        (typeof row.question === "string" && row.question) ||
        undefined,
      buckets: normalizeBuckets(row.options),
    };
  }

  if (Array.isArray(row.buckets)) {
    return {
      ...metadata,
      question:
        (typeof row.question === "string" && row.question) ||
        (typeof row.text === "string" && row.text) ||
        undefined,
      buckets: normalizeBuckets(row.buckets),
    };
  }

  if (Array.isArray(row.frequencies)) {
    return {
      ...metadata,
      question:
        (typeof row.text === "string" && row.text) ||
        (typeof row.question === "string" && row.question) ||
        undefined,
      buckets: normalizeBuckets(row.frequencies),
    };
  }

  // MCP wallet sync shape: { question, total, answers: [{ label, count }] }
  if (Array.isArray(row.answers)) {
    return {
      ...metadata,
      question:
        (typeof row.question === "string" && row.question) ||
        (typeof row.text === "string" && row.text) ||
        undefined,
      buckets: normalizeBuckets(row.answers),
      totalResponses:
        metadata.totalResponses ??
        (typeof row.total === "number" && Number.isFinite(row.total) ? row.total : undefined),
    };
  }

  return null;
}

function questionFromMapEntry(
  key: string,
  value: unknown,
): QuestionFrequency {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { question: key, buckets: [] };
  }
  const map = value as Record<string, unknown>;
  const buckets: FrequencyBucket[] = [];
  for (const [label, countRaw] of Object.entries(map)) {
    if (label === "n" || label === "total" || label === "N") continue;
    const count =
      typeof countRaw === "number"
        ? countRaw
        : typeof countRaw === "string"
          ? Number(countRaw)
          : NaN;
    if (Number.isFinite(count)) buckets.push({ label, count });
  }
  return { question: key, buckets };
}

function readTotalResponses(obj: Record<string, unknown>): number | undefined {
  for (const key of ["n_responses", "total_responses", "totalResponses", "complete", "n"] as const) {
    const v = obj[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return undefined;
}

function normalizeBuckets(items: unknown[]): FrequencyBucket[] {
  const out: FrequencyBucket[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const label =
      (typeof row.label === "string" && row.label) ||
      (typeof row.option === "string" && row.option) ||
      (typeof row.answer === "string" && row.answer) ||
      (typeof row.value === "string" && row.value) ||
      (typeof row.name === "string" && row.name) ||
      null;
    const countRaw = row.count ?? row.n ?? row.responses;
    const count =
      typeof countRaw === "number"
        ? countRaw
        : typeof countRaw === "string"
          ? Number(countRaw)
          : NaN;
    if (label && Number.isFinite(count)) {
      out.push({ label, count });
    }
  }
  return out;
}

/**
 * Normalize any sync payload into a stable snapshot JSON the chart can read.
 */
export function normalizeAnalyticsPayload(raw: unknown): {
  question?: string;
  buckets: FrequencyBucket[];
  questions: Array<QuestionFrequency>;
  totalResponses?: number;
  responseIds: string[];
  raw: unknown;
} {
  const parsed = extractFrequencies(raw);
  const responseIds = extractResponseIds(raw);
  const totalResponses =
    parsed.totalResponses ??
    (responseIds.length > 0 ? responseIds.length : undefined);

  const normalized = {
    question: parsed.question,
    buckets: parsed.buckets,
    questions: parsed.questions ?? (parsed.buckets.length ? [{ question: parsed.question, buckets: parsed.buckets }] : []),
    totalResponses,
    response_ids: responseIds,
    source: "normalized",
    raw,
  };

  log.info("analytics", "normalized payload", {
    question: normalized.question,
    bucketCount: normalized.buckets.length,
    questionCount: normalized.questions.length,
    totalResponses: normalized.totalResponses,
    responseIds: responseIds.length,
  });

  return {
    question: normalized.question,
    buckets: normalized.buckets,
    questions: normalized.questions,
    totalResponses: normalized.totalResponses,
    responseIds,
    raw: normalized,
  };
}

export function extractResponseIds(raw: unknown): string[] {
  const ids = new Set<string>();

  const visit = (node: unknown, keyHint?: string) => {
    if (!node) return;
    if (typeof node === "string") {
      const looksLikeId =
        /^resp[_-]?[a-zA-Z0-9-]{6,}$/i.test(node) ||
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(node);
      const keySuggests =
        keyHint === "response_id" ||
        keyHint === "responseId" ||
        keyHint === "id";
      if (looksLikeId && (keySuggests || /^resp/i.test(node))) {
        ids.add(node);
      } else if (
        keyHint === "response_id" ||
        keyHint === "responseId"
      ) {
        if (node.length > 8) ids.add(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      // response_ids: ["uuid", ...]
      if (keyHint === "response_ids" || keyHint === "responseIds") {
        for (const item of node) {
          if (typeof item === "string" && item.length > 8) ids.add(item);
          else visit(item, "response_id");
        }
        return;
      }
      for (const item of node) visit(item, keyHint);
      return;
    }
    if (typeof node === "object") {
      const obj = node as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) {
        if (k === "survey_id" || k === "surveyId") continue;
        visit(v, k);
      }
    }
  };

  visit(raw);
  return [...ids];
}
