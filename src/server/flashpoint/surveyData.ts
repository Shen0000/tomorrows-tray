import { FlashpointMCPClient } from "@/lib/flashpointClient";

export const OPEN_PANEL = "open";
export const MOCK_SURVEY_ID = "surv_pulse_demo_001";
export const MOCK_RESPONSE_ID = "resp_mock_e2e_001";
export class FlashpointRestAccessError extends Error {
  constructor(readonly status: number) {
    super("The Flashpoint surveys REST API rejected these credentials.");
  }
}

function requireRestAccess(...responses: { status: number }[]) {
  const denied = responses.find(({ status }) => status === 401 || status === 403);
  if (denied) throw new FlashpointRestAccessError(denied.status);
}

const MOCK_PANEL_ID = "panel_synth_demo_001";
let readClient: FlashpointMCPClient | undefined;

function flashpointReader() {
  readClient ??= new FlashpointMCPClient({ maxBudgetUsdc: 0 });
  return readClient;
}

function surveyPath(surveyId: string) {
  return `/api/v1/surveys/${encodeURIComponent(surveyId)}`;
}

export async function isPublishedSurvey(surveyId: string) {
  const response = await flashpointReader().restGet(surveyPath(surveyId));
  requireRestAccess(response);
  if (!response.ok && response.status !== 404) throw new Error(`Flashpoint survey status unavailable (${response.status}).`);
  const survey = response.json as { status?: unknown } | null;
  return response.ok && typeof survey?.status === "string" && survey.status.toLowerCase() === "active";
}

export async function fetchPanelAnalytics(surveyId: string, panelId: string) {
  if (process.env.MOCK_FLASHPOINT === "1") {
    const mockEmailPanel = panelId.startsWith("el_") || panelId.startsWith("email_");
    if (
      surveyId !== MOCK_SURVEY_ID ||
      (![OPEN_PANEL, MOCK_PANEL_ID].includes(panelId) && !mockEmailPanel)
    ) {
      throw new Error("No matching mock analytics");
    }
    const counts = panelId === OPEN_PANEL ? [3, 1, 0] : [2, 1, 0];
    const total = counts.reduce((a, b) => a + b, 0);
    return {
      total_responses: total,
      frequencies: [{
        question_id: "Q1",
        text: "Would you buy a late-day pastry deal?",
        total_responses: total,
        distribution: ["Yes", "Maybe", "No"].map((value, i) => ({ value, count: counts[i] })),
      }],
    };
  }

  const client = flashpointReader();
  const path = surveyPath(surveyId);
  const segment = new URLSearchParams({ panel_id: panelId });
  const [summary, frequencies] = await Promise.all([
    client.restGet(`${path}/analytics?${segment}`),
    client.restGet(`${path}/analytics/frequencies?${segment}`),
  ]);
  requireRestAccess(summary, frequencies);
  const complete = (summary.json as { complete?: unknown } | null)?.complete;
  if (!summary.ok || !frequencies.ok || !Array.isArray(frequencies.json) ||
      typeof complete !== "number" || !Number.isInteger(complete) || complete < 0) {
    throw new Error(`Flashpoint analytics unavailable (${summary.status}/${frequencies.status})`);
  }

  return { total_responses: complete, frequencies: frequencies.json };
}

function isEligibleCompleteResponse(
  payload: unknown,
  surveyId: string,
  responseId: string,
  allowedPanelIds: ReadonlySet<string | null>,
): boolean {
  if (!payload || typeof payload !== "object") return false;
  const response = payload as Record<string, unknown>;
  if (!("panel_id" in response)) return false;
  const panelId = response.panel_id as string | null;
  return (response.id ?? response.response_id) === responseId &&
    response.survey_id === surveyId &&
    response.status === "COMPLETE" &&
    allowedPanelIds.has(panelId) &&
    response.panel_provider == null &&
    String(response.source).toLowerCase() !== "synthetic" &&
    response.is_preview === false &&
    response.excluded === false;
}

/** Public-link completes only (`panel_id` null). */
export function isCompletedPublicResponse(
  payload: unknown,
  surveyId: string,
  responseId: string,
): boolean {
  return isEligibleCompleteResponse(payload, surveyId, responseId, new Set([null]));
}

/** Public-link or an allowed first-party email-list panel. */
export function isCompletedEligibleResponse(
  payload: unknown,
  surveyId: string,
  responseId: string,
  emailPanelIds: readonly string[] = [],
): boolean {
  return isEligibleCompleteResponse(
    payload,
    surveyId,
    responseId,
    new Set<string | null>([null, ...emailPanelIds]),
  );
}

export async function verifyPublicResponse(
  surveyId: string,
  responseId: string,
  emailPanelIds: readonly string[] = [],
) {
  if (process.env.MOCK_FLASHPOINT === "1") {
    return surveyId === MOCK_SURVEY_ID && responseId === MOCK_RESPONSE_ID;
  }

  const client = flashpointReader();
  const result = await client.restGet(
    `${surveyPath(surveyId)}/responses/${encodeURIComponent(responseId)}`,
  );
  requireRestAccess(result);
  if (result.status === 404) return false;
  if (!result.ok) throw new Error(`Flashpoint response verification unavailable (${result.status})`);
  return isCompletedEligibleResponse(result.json, surveyId, responseId, emailPanelIds);
}
