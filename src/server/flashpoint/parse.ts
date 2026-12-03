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
