import { z } from "zod";
import type { ResearchFocus, ResearchPlan, ResearchResult } from "@/lib/researchTypes";
import type { ParsedFrequencies } from "../analytics";

export const WASTE_LOOKBACK_DAYS = 7;
export const MAX_WASTE_ROWS = 200;

const focusLabels = {
  availability: "Review availability and sellouts",
  surplus: "Review surplus and closing waste",
  timing: "Review demand by time of day",
  menu: "Review menu preferences",
  general: "Review the evidence for this shop question",
} satisfies Record<ResearchFocus, string>;

const focusKeywords: Record<Exclude<ResearchFocus, "general">, RegExp> = {
  availability: /\b(sold out|sell(?:s|ing)? out|sellouts?|stockouts?|availability|unavailable|shortage|run(?:s|ning)? out|restock)\b/i,
  surplus: /\b(leftovers?|waste|surplus|discounts?|promos?|overprep|unsold|throw away|clear)\b/i,
  timing: /\b(timing|when|morning|afternoon|evening|opening|closing|weekends?|breakfast|lunch|dinner|noon|batches?|time|peak|hours?|\d{1,2}\s*[ap]\.?m\.?)\b/i,
  menu: /\b(menu|popular|prefer(?:ence|red)?|products?|substitut\w*|flavors?|demand|sells?|selling|buys?|buying)\b/i,
};

const stopWords = new Set([
  "the", "and", "for", "our", "are", "does", "what", "which", "when", "why", "how",
  "customers", "shop", "that", "about", "would", "this", "with", "have", "from", "should",
]);

function words(text: string) {
  const tokens = text.normalize("NFKC").toLocaleLowerCase("en").match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.map((word) => {
    if (word.length >= 6 && /(?<!k)ies$/.test(word)) return `${word.slice(0, -3)}y`;
    if (word.length >= 5 && /[a-z]s$/.test(word) && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
    return word;
  });
}

function contentWords(text: string) {
  return words(text).filter((word) => word.length >= 3 && !stopWords.has(word));
}

export function selectFocus(prompt: string): ResearchFocus {
  for (const focus of ["availability", "surplus", "timing", "menu"] as const) {
    if (focusKeywords[focus].test(prompt)) return focus;
  }
  return "general";
}

function menuItemsMentioned(prompt: string, menu: string[]) {
  const normalized = ` ${words(prompt).join(" ")} `;
  const keywords = contentWords(prompt);
  const exact = menu.filter((item) => {
    const phrase = words(item).join(" ");
    return phrase && normalized.includes(` ${phrase} `);
  });
  const matching = exact.length ? exact : menu.filter((item) =>
    contentWords(item).some((word) => keywords.includes(word)),
  );
  return matching.slice(0, 3);
}

const wasteEvidence = z.object({
  item: z.string(),
  soldOutCount: z.number().int().nonnegative(),
  leftoverUnits: z.number().int().nonnegative(),
  leftoverEvents: z.number().int().nonnegative(),
  hours: z.array(z.object({ hour: z.number().int().min(0).max(23), events: z.number().int().positive() })),
});

const surveyEvidence = z.object({
  sample: z.number().int().nonnegative().nullable(),
  syncedAt: z.string(),
  question: z.string().nullable(),
  questionSample: z.number().int().nonnegative().nullable(),
  topOption: z.object({ label: z.string(), count: z.number().int().nonnegative() }).nullable(),
});

export const storedPlanSchema = z.object({
  version: z.literal(1),
  focus: z.enum(["availability", "surplus", "timing", "menu", "general"]),
  objective: z.string(),
  items: z.array(z.string()),
  sources: z.object({
    periodDays: z.number().int(),
    wasteEvents: z.number().int(),
    qrResponses: z.number().int().nullable(),
    emailCompletes: z.number().int().nullable().optional(),
    syntheticCompletes: z.number().int().nullable().optional(),
    sopExcerpts: z.number().int(),
    evidenceAsOf: z.string(),
  }),
  steps: z.array(z.string()),
  evidence: z.object({
    waste: z.array(wasteEvidence),
    wasteLimitReached: z.boolean(),
    timezone: z.string(),
    qr: surveyEvidence.nullable(),
    email: surveyEvidence.nullable().optional(),
    synthetic: surveyEvidence.nullable().optional(),
    notes: z.array(z.object({ title: z.string(), excerpt: z.string() })),
  }),
});
export type StoredPlan = z.infer<typeof storedPlanSchema>;

export const researchResultSchema = z.object({
  summary: z.string(),
  findings: z.array(z.object({ source: z.string(), text: z.string() })),
  nextSteps: z.array(z.string()),
  surveyQuestions: z.array(z.string()),
});

type WasteRow = { itemName: string; status: string; quantity: number; timeNoted: Date };
type Snapshot = { frequencies: ParsedFrequencies; syncedAt: Date } | null;

function gatherWaste(rows: WasteRow[], selectedItems: string[], timezone: string) {
  const format = new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: timezone });
  const totals = new Map<string, z.infer<typeof wasteEvidence>>();
  for (const row of rows) {
    if ((selectedItems.length && !selectedItems.includes(row.itemName)) ||
        (row.status !== "SOLD_OUT" && row.status !== "LEFTOVER")) continue;
    const current = totals.get(row.itemName) ?? {
      item: row.itemName,
      soldOutCount: 0,
      leftoverUnits: 0,
      leftoverEvents: 0,
      hours: [],
    };
    if (row.status === "SOLD_OUT") {
      current.soldOutCount++;
      const hour = Number(format.format(row.timeNoted));
      const time = current.hours.find((entry) => entry.hour === hour);
      if (time) time.events++;
      else current.hours.push({ hour, events: 1 });
    } else {
      current.leftoverEvents++;
      current.leftoverUnits += row.quantity;
    }
    totals.set(row.itemName, current);
  }
  return [...totals.values()].sort((a, b) => b.soldOutCount + b.leftoverEvents - a.soldOutCount - a.leftoverEvents).slice(0, 5);
}

function nonnegativeInteger(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function gatherSurvey(snapshot: Snapshot, keywords: Set<string>) {
  if (!snapshot) return null;
  const { frequencies } = snapshot;
  const sample = nonnegativeInteger(frequencies.totalResponses);
  const questions = frequencies.questions?.length ? frequencies.questions : [frequencies];
  const relevant = questions
    .map((question) => ({
      question,
      score: [...new Set(contentWords(question.question ?? ""))].filter((word) => keywords.has(word)).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)[0]?.question;
  const topOption = relevant?.buckets
    .filter(({ count }) => nonnegativeInteger(count) !== null && count > 0)
    .sort((a, b) => b.count - a.count)[0];
  return {
    sample,
    syncedAt: snapshot.syncedAt.toISOString(),
    question: relevant?.question?.slice(0, 240) ?? null,
    questionSample: nonnegativeInteger(relevant?.totalResponses),
    topOption: topOption ? { label: topOption.label.slice(0, 120), count: topOption.count } : null,
  };
}

export function planResearch(input: {
  prompt: string;
  shop: { name: string; menuItems: string[]; timezone: string };
  now: Date;
  wasteRows: WasteRow[];
  qr: Snapshot;
  email: Snapshot;
  documents: { kind: string; title: string; excerpt: string }[];
}): StoredPlan {
  const focus = selectFocus(input.prompt);
  const items = menuItemsMentioned(input.prompt, input.shop.menuItems);
  const keywords = new Set(contentWords([input.prompt, ...items].join(" ")));
  const notes = input.documents
    .flatMap(({ kind, title, excerpt }) => {
      const line = excerpt.split(/\r?\n/).find((line) =>
        contentWords(line).some((word) => keywords.has(word)),
      );
      return line ? [{ title: title || kind, excerpt: line.trim().slice(0, 300) }] : [];
    })
    .slice(0, 3);
  const waste = input.wasteRows.slice(0, MAX_WASTE_ROWS);
  const qr = gatherSurvey(input.qr, keywords);
  const email = gatherSurvey(input.email, keywords);
  return {
    version: 1,
    focus,
    objective: `${focusLabels[focus]} at ${input.shop.name}`,
    items,
    sources: {
      periodDays: WASTE_LOOKBACK_DAYS,
      wasteEvents: waste.filter((row) => !items.length || items.includes(row.itemName)).length,
      qrResponses: qr?.sample ?? null,
      emailCompletes: email?.sample ?? null,
      sopExcerpts: notes.length,
      evidenceAsOf: input.now.toISOString(),
    },
    steps: [
      "Review the relevant waste logs, shop procedures, and saved survey results.",
      "Summarize the observations and their limits, keeping QR and email-list samples distinct.",
      "Draft questions the shop can ask customers to fill the evidence gaps.",
    ],
    evidence: {
      waste: gatherWaste(waste, items, input.shop.timezone),
      wasteLimitReached: input.wasteRows.length > MAX_WASTE_ROWS,
      timezone: input.shop.timezone,
      qr,
      email,
      notes,
    },
  };
}

export function publicPlan({ focus, objective, items, sources, steps }: StoredPlan): ResearchPlan {
  return {
    focus,
    objective,
    items,
    sources: {
      periodDays: sources.periodDays,
      wasteEvents: sources.wasteEvents,
      qrResponses: sources.qrResponses,
      emailCompletes: sources.emailCompletes ?? sources.syntheticCompletes ?? null,
      sopExcerpts: sources.sopExcerpts,
      evidenceAsOf: sources.evidenceAsOf,
    },
    steps,
    draftQuestions: surveyDraft(focus, items),
  };
}

function surveyDraft(focus: ResearchFocus, items: string[]) {
  const item = items.length ? items[0] : "the item you came for";
  const specific: Record<ResearchFocus, string> = {
    availability: `If ${item} was unavailable, what did you do next?`,
    surplus: "What would make you more likely to pick up an item near closing?",
    timing: `When would you usually want to buy ${item}?`,
    menu: "Which menu item would you most like to see available on your next visit?",
    general: "What made it easier or harder to buy what you came for today?",
  };
  return [
    "What did you plan to buy when you arrived today?",
    specific[focus],
    "What, if anything, would you change about your next visit?",
  ];
}

export function runLocalResearch(plan: StoredPlan): ResearchResult {
  const { evidence } = plan;
  const findings: ResearchResult["findings"] = [];
  for (const row of evidence.waste) {
    const peak = [...row.hours].sort((a, b) => b.events - a.events || a.hour - b.hour)[0];
    const timing = plan.focus === "timing" && peak
      ? ` The highest sellout log count was in the ${String(peak.hour).padStart(2, "0")}:00 hour (${peak.events} events, ${evidence.timezone}).`
      : "";
    findings.push({
      source: "Waste logs",
      text: `${row.item}: ${row.soldOutCount} sellout ${row.soldOutCount === 1 ? "log" : "logs"} and ${row.leftoverUnits} leftover ${row.leftoverUnits === 1 ? "unit" : "units"} across ${row.leftoverEvents} ${row.leftoverEvents === 1 ? "log" : "logs"}.${timing}`,
    });
  }

  const emailSnapshot = evidence.email ?? evidence.synthetic ?? null;
  const surveySources = [
    { label: "Customer QR", snapshot: evidence.qr, note: "QR visitors volunteered these answers." },
    { label: "Email list", snapshot: emailSnapshot, note: "First-party email invitees answered these." },
  ];
  for (const { label, snapshot, note } of surveySources) {
    if (!snapshot) continue;
    const syncedOn = snapshot.syncedAt.slice(0, 10);
    const sample = snapshot.sample === null ? "Sample size unavailable." : `${snapshot.sample} completes.`;
    const answer = snapshot.question && snapshot.topOption
      ? ` For “${snapshot.question}”, “${snapshot.topOption.label}” was the top recorded answer (${snapshot.topOption.count}${snapshot.questionSample === null ? "" : ` of ${snapshot.questionSample}`}).`
      : " The saved breakdown has no matching answers for this ask.";
    findings.push({ source: label, text: `Synced ${syncedOn}. ${sample}${answer} ${note}` });
  }
  for (const { title, excerpt } of evidence.notes) {
    findings.push({ source: `Shop document · ${title}`, text: excerpt });
  }

  const hasObservations = evidence.waste.length > 0 ||
    Boolean(evidence.qr?.topOption || emailSnapshot?.topOption);
  const nextSteps = [
    evidence.waste.length
      ? "Track sellout times and closing leftovers for the relevant items on comparable days."
      : "Log sellouts and closing leftovers for the relevant items to establish a baseline.",
    "Ask the draft questions at the counter or share them with your first-party list, then compare the responses with the shop logs.",
  ];
  if (evidence.wasteLimitReached) nextSteps.push(`The analysis used the ${MAX_WASTE_ROWS} newest waste logs; check older entries before changing prep.`);

  return {
    summary: hasObservations
      ? "The evidence below describes recorded events and survey answers. Use it to decide what to measure next before attributing a cause."
      : "There is too little matching operational or survey evidence to answer this question yet. The draft below can help collect it.",
    findings,
    nextSteps,
    surveyQuestions: surveyDraft(plan.focus, plan.items),
  };
}
