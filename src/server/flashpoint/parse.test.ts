import { describe, expect, it } from "vitest";
import {
  extractPanelId,
  extractPublicUrl,
  extractSurveyId,
  hasPublishedSurveyReply,
  parseOrchestratorArtifacts,
} from "./parse";
import pulseFixture from "./__fixtures__/orchestrator-pulse.json";
import baselineFixture from "./__fixtures__/orchestrator-baseline.json";

describe("flashpoint parse helpers", () => {
  it("extracts survey_id from fixture text", () => {
    expect(extractSurveyId(pulseFixture.output)).toBe("surv_pulse_demo_001");
  });

  it("extracts public https URL", () => {
    expect(extractPublicUrl(pulseFixture.output)).toBe(
      "https://app.flashpoint.ai/s/surv_pulse_demo_001",
    );
  });

  it("extracts panel_id from baseline fixture", () => {
    expect(extractPanelId(baselineFixture.output)).toBe("panel_synth_demo_001");
  });

  it("parses JSON-style artifacts", () => {
    const text = JSON.stringify({
      survey_id: "surv_json_9",
      panel_id: "panel_json_9",
      conversation_id: "conv_json_9",
      public_link_url: "https://example.com/s/surv_json_9",
    });
    const arts = parseOrchestratorArtifacts(text);
    expect(arts.surveyId).toBe("surv_json_9");
    expect(arts.panelId).toBe("panel_json_9");
    expect(arts.conversationId).toBe("conv_json_9");
    expect(arts.publicLinkUrl).toContain("https://example.com");
  });
});

describe("MCP publication evidence", () => {
  it("accepts explicit active status and rejects drafts or conditional copy", () => {
    expect(hasPublishedSurveyReply('{"status":"active"}')).toBe(true);
    expect(hasPublishedSurveyReply('{"message":"Published."}')).toBe(true);
    expect(hasPublishedSurveyReply("Your survey is now live.")).toBe(true);
    expect(hasPublishedSurveyReply('{"status":"draft","message":"The public link is live once published."}')).toBe(false);
    expect(hasPublishedSurveyReply("The survey is not yet published.")).toBe(false);
  });
});
