/**
 * Pure helpers to extract Flashpoint ids / URLs from orchestrator text/JSON output.
 */
import { extractFlashpointAgentJson, unwrapFlashpointAgentText } from "@/lib/flashpointAgentText";

export function extractSurveyId(text: string): string | null {
  const patterns = [
    /"survey_id"\s*:\s*"([^"]+)"/i,
    /survey_id["\s:=]+([a-zA-Z0-9_-]{6,})/i,
    /survey id[:\s]+([a-zA-Z0-9_-]{6,})/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function extractPanelId(text: string): string | null {
  const patterns = [
    /"panel_id"\s*:\s*"([^"]+)"/i,
    /panel_id["\s:=]+([a-zA-Z0-9_-]{6,})/i,
    /panel id[:\s]+([a-zA-Z0-9_-]{6,})/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function extractConversationId(text: string): string | null {
  const patterns = [
    /"conversation_id"\s*:\s*"([^"]+)"/i,
    /conversation_id["\s:=]+([a-zA-Z0-9_-]{6,})/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function extractPublicUrl(text: string): string | null {
  const urlRe =
    /https?:\/\/[^\s"'<>)]+(?:survey|public|respond|flashpoint)[^\s"'<>)]*/gi;
  const matches = text.match(urlRe);
  if (matches?.[0]) {
    return matches[0].replace(/[.,;\\`*]+$/, "");
  }

  // Generic https URL as fallback
  const anyUrl = text.match(/https?:\/\/[^\s"'<>)]+/i);
  if (anyUrl?.[0]) {
    return anyUrl[0].replace(/[.,;\\`*]+$/, "");
  }

  const jsonUrl = text.match(
    /"(?:public_?link(?:_url)?|publicUrl|survey_url|url)"\s*:\s*"(https?:\/\/[^"]+)"/i,
  );
  return jsonUrl?.[1]?.replace(/[.,;\\`*]+$/, "") ?? null;
}

export type ParsedOrchestratorArtifacts = {
  surveyId: string | null;
  panelId: string | null;
  conversationId: string | null;
  publicLinkUrl: string | null;
};

export function parseOrchestratorArtifacts(
  text: string,
): ParsedOrchestratorArtifacts {
  return {
    surveyId: extractSurveyId(text),
    panelId: extractPanelId(text),
    conversationId: extractConversationId(text),
    publicLinkUrl: extractPublicUrl(text),
  };
}

/** Strip Claude markdown so **LIVE** / `active` still match publish evidence. */
export function normalizePublishEvidenceText(content: string): string {
  return unwrapFlashpointAgentText(content)
    .replace(/\*\*|__/g, "")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function surveyPublicationStatus(content: string): string | null {
  const agentJson = extractFlashpointAgentJson(content);
  if (!agentJson || typeof agentJson !== "object") return null;
  const record = agentJson as Record<string, unknown>;
  for (const key of ["survey_status", "publication_status", "status"] as const) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim().toLowerCase();
  }
  return null;
}

/** Public survey URLs Flashpoint returns after publish_survey. */
export function hasFlashpointPublicSurveyLink(content: string): boolean {
  const text = normalizePublishEvidenceText(content);
  return /https:\/\/(?:(?:app\.)?flashpoint\.ai\/s\/|flashpointopinions\.com\/)[a-zA-Z0-9_-]+/i.test(text);
}

/** A paid survey call can succeed even when the wallet cannot read the surveys REST API. */
export function hasPublishedSurveyReply(content: string): boolean {
  // Prefer agent JSON inside MCP envelopes. Outer task status is often "completed"
  // and must not be treated as an unpublished survey.
  const nestedStatus = surveyPublicationStatus(content);
  const publicLink = hasFlashpointPublicSurveyLink(content);
  // Strong MCP evidence: active/published + a public survey URL in the same reply.
  if (
    (nestedStatus === "active" || nestedStatus === "published" || nestedStatus === "live") &&
    publicLink
  ) {
    return true;
  }
  if (nestedStatus === "active" || nestedStatus === "published" || nestedStatus === "live") return true;
  if (
    nestedStatus === "draft" ||
    nestedStatus === "paused" ||
    nestedStatus === "awaiting_publish_confirmation"
  ) {
    return false;
  }

  const text = normalizePublishEvidenceText(content);
  // Do not match bare "status":"completed" — that is the MCP task envelope, not the survey.
  if (!text || /["'](?:survey_status|publication_status)["']\s*:\s*["'](?:draft|paused|completed|awaiting_publish_confirmation)["']/i.test(text) ||
    /["']status["']\s*:\s*["'](?:draft|paused|awaiting_publish_confirmation)["']/i.test(text) ||
    /\b(?:not (?:yet )?(?:published|live|active)|not confirmed live|unpublished|still (?:a )?draft|(?:once|when|after) (?:the survey is |it is |it’s |being )?published|(?:will|would) be published|scheduled to publish|ready to publish|awaiting_publish_confirmation)\b/i.test(text)) {
    return false;
  }
  if (/^published[.!]?$/i.test(text) || /["'](?:message|text)["']\s*:\s*["']published[.!]?["']/i.test(text)) return true;
  const statusActive =
    /(?:["']?(?:survey_status|publication_status|status)["']?)\s*[:=]\s*["']?(?:active|published)["']?(?=[\s,}.\]]|$)/i.test(text) ||
    /\bstatus\s+is\s+(?:active|published|live)\b/i.test(text) ||
    /\b(?:published(?:\s+successfully|\s+live| and (?:is )?live| your survey| the survey| pulse survey)?|(?:survey|public link) (?:is now |is already |is )(?:live|active|published)|(?:survey|public link) has been published|the survey went live|is live)\b/i.test(
      text,
    );
  // Prefer replies that include both active/live language and a public URL (MCP-only verify).
  if (statusActive && publicLink) return true;
  return statusActive;
}
