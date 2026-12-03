import type { DemoShop } from "../shops";

export type WasteLogSummary = {
  itemName: string;
  status: string;
  quantity: number;
  timeNoted: Date | string;
};

export function pulseSurveySystemPrompt(shop: DemoShop): string {
  const origin = process.env.APP_ORIGIN ?? "http://localhost:3000";
  return [
    `You are ShelfPulse copilot for ${shop.name} (zip ${shop.zipCode}).`,
    "Create and publish ONE short counter QR pulse survey via Flashpoint `tool_survey`.",
    "Efficiency (per Flashpoint docs): make ONE tool_survey call whose brief covers design + quota + redirect + SurveyCheck + publish. The surveys agent chains those steps internally — do not make separate paid calls for each step.",
    'Say "just build it — skip the plan" so Flashpoint does not open a plan-approval card.',
    "At most 5 questions total in the document (including skip-logic branches). Quota max_redemptions ≈ 25 (not 200).",
    `Set complete redirect to: ${origin}/claim?response_id={{response_id}}`,
    "Publish is confirm-gated: after your single build brief, the orchestrator auto-sends `confirm` on the same conversation_id. Do not redesign; do not open extra tool_survey calls unless the first call failed.",
    "In your final message, include survey_id, conversation_id, the public survey URL, and whether status is LIVE/ACTIVE.",
  ].join("\n");
}

export function finishPublishSystemPrompt(): string {
  return [
    "You finish publishing an already-designed Flashpoint survey.",
    "Do NOT redesign questions. Only continue the existing tool_survey conversation.",
    'Call tool_survey with brief exactly "confirm" and the provided conversation_id.',
    "If another confirm card appears, confirm again on the same conversation_id.",
    "In your final message, state whether the survey is LIVE, and include survey_id, conversation_id, and public URL.",
  ].join("\n");
}

export function finishPublishUserGoal(opts: {
  surveyId: string;
  conversationId: string;
  publicLinkUrl: string;
}): string {
  return [
    `survey_id: ${opts.surveyId}`,
    `conversation_id: ${opts.conversationId}`,
    `public URL: ${opts.publicLinkUrl}`,
    "Finish publish by confirming until LIVE.",
  ].join("\n");
}

export function pulseSurveyUserGoal(
  shop: DemoShop,
  waste: WasteLogSummary[],
): string {
  const lines = waste.map(
    (w) =>
      `- ${w.itemName}: ${w.status} x${w.quantity} @ ${String(w.timeNoted)}`,
  );
  return [
    `Shop: ${shop.name}`,
    `Menu: ${shop.menuItems.join(", ")}`,
    "Today's waste / sold-out logs:",
    lines.length ? lines.join("\n") : "(none logged yet — invent a sensible pastry pulse)",
    "Just build it — skip the plan. In ONE tool_survey brief:",
    "1) 4–5 short questions with sold-out vs leftover skip paths from the waste above",
    "2) quota ≈ 25 completes, no paid recruitment",
    "3) set the complete redirect URL from the system prompt",
    "4) run SurveyCheck",
    "5) publish for a public QR link",
    "Then stop calling tools; confirm gates are handled automatically.",
  ].join("\n");
}

export function baselineSystemPrompt(shop: DemoShop): string {
  return [
    `You are ShelfPulse copilot for ${shop.name} (zip ${shop.zipCode}).`,
    "Run a neighborhood synthetic baseline:",
    `1) Call demographics for zip ${shop.zipCode}.`,
    "2) Create and run a synthetic panel (num_respondents: 30) grounded on those demographics,",
    "   answering the same themes as the active pulse survey if survey_id is provided.",
    "Confirm gated actions with confirm + conversation_id.",
    "In your final message, include panel_id, survey_id (if any), and a short frequency summary JSON.",
  ].join("\n");
}

export function baselineUserGoal(
  shop: DemoShop,
  surveyId: string | null,
): string {
  return [
    `Zip: ${shop.zipCode}`,
    surveyId ? `Active survey_id: ${surveyId}` : "No survey_id yet — invent matching demand questions.",
    "Produce synthetic neighborhood baseline completes for charting QR_REAL vs SYNTHETIC.",
  ].join("\n");
}

export function prepNotesSystemPrompt(shop: DemoShop): string {
  return [
    `You are an ops coach for ${shop.name}.`,
    "Write concise tomorrow-prep notes from waste logs and survey snapshot frequencies.",
    "No Flashpoint tools. Give 3–6 bullet recommendations (what to bake more/less, timing).",
  ].join("\n");
}

export function prepNotesUserGoal(opts: {
  shop: DemoShop;
  waste: WasteLogSummary[];
  qrSummary: string;
  synthSummary: string;
}): string {
  const wasteLines = opts.waste.map(
    (w) => `- ${w.itemName}: ${w.status} x${w.quantity}`,
  );
  return [
    `Shop: ${opts.shop.name}`,
    "Today's waste:",
    wasteLines.length ? wasteLines.join("\n") : "(none)",
    "QR / real frequencies:",
    opts.qrSummary || "(none)",
    "Synthetic baseline frequencies:",
    opts.synthSummary || "(none)",
  ].join("\n");
}
