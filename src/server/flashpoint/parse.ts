/**
 * Pure helpers to extract Flashpoint ids / URLs from orchestrator text/JSON output.
 */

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
    return matches[0].replace(/[.,;]+$/, "");
  }

  // Generic https URL as fallback
  const anyUrl = text.match(/https?:\/\/[^\s"'<>)]+/i);
  if (anyUrl?.[0]) {
    return anyUrl[0].replace(/[.,;]+$/, "");
  }

  const jsonUrl = text.match(
    /"(?:public_?link(?:_url)?|publicUrl|survey_url|url)"\s*:\s*"(https?:\/\/[^"]+)"/i,
  );
  return jsonUrl?.[1] ?? null;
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

/** A paid survey call can succeed even when the wallet cannot read the surveys REST API. */
export function hasPublishedSurveyReply(content: string): boolean {
  if (!content || /["'](?:survey_status|publication_status|status)["']\s*:\s*["'](?:draft|paused|completed|awaiting_publish_confirmation)["']/i.test(content) ||
    /\b(?:not (?:yet )?(?:published|live|active)|unpublished|still (?:a )?draft|(?:once|when|after) (?:the survey is |it is |it’s |being )?published|(?:will|would) be published|scheduled to publish|ready to publish)\b/i.test(content)) return false;
  if (/^published[.!]?$/i.test(content.trim()) || /["'](?:message|text)["']\s*:\s*["']published[.!]?["']/i.test(content)) return true;
  if (/(?:["']?(?:survey_status|publication_status|status)["']?)\s*[:=]\s*["']?(?:active|published)["']?(?=[\s,}.\]]|$)/i.test(content)) return true;
  return /\b(?:published (?:successfully|and (?:is )?live|your survey|the survey|pulse survey)|(?:survey|public link) (?:is now |is already |is )(?:live|active|published)|(?:survey|public link) has been published|the survey went live)\b/i.test(content);
}
