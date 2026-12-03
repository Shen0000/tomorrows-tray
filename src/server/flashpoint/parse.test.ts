import { describe, expect, it } from "vitest";
import { looksLikeEmailSendGate } from "@/lib/orchestrator";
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
    expect(hasPublishedSurveyReply("Published LIVE. survey_id: surv_x")).toBe(true);
    expect(
      hasPublishedSurveyReply(
        "The survey is **LIVE**. Its status is `active`, and the agent's SurveyCheck found 0 blockers.",
      ),
    ).toBe(true);
    expect(hasPublishedSurveyReply('{"status":"draft","message":"The public link is live once published."}')).toBe(false);
    expect(hasPublishedSurveyReply("The survey is not yet published.")).toBe(false);
    expect(hasPublishedSurveyReply("The survey is not confirmed LIVE.")).toBe(false);
  });

  it("ignores MCP task status completed when agent final_text says LIVE/active", () => {
    const envelope = JSON.stringify({
      conversation_id: "conv_1",
      task_name: "surveys_agent",
      status: "completed",
      result: {
        conversation_id: "conv_1",
        survey_id: "e32f6afa-6d5a-4fa6-9c32-d7f806112287",
        final_text:
          '```json\n{"survey_id":"e32f6afa-6d5a-4fa6-9c32-d7f806112287","status":"active","public_url":"https://flashpointopinions.com/e32f6afa-6d5a-4fa6-9c32-d7f806112287"}\n```\nThe survey is **LIVE**.',
      },
    });
    expect(hasPublishedSurveyReply(envelope)).toBe(true);

    const stillDraft = JSON.stringify({
      status: "completed",
      result: {
        final_text: '```json\n{"survey_id":"surv_draft","status":"awaiting_publish_confirmation"}\n```\nReply confirm to publish.',
      },
    });
    expect(hasPublishedSurveyReply(stillDraft)).toBe(false);
  });

  it("accepts active status paired with a flashpoint public URL", () => {
    expect(
      hasPublishedSurveyReply(
        "status: active Public link: https://flashpoint.ai/s/surv_live_001",
      ),
    ).toBe(true);
  });
});

describe("email send gate detection", () => {
  it("flags invitation send confirms and ignores plain publish confirms", () => {
    expect(looksLikeEmailSendGate("Please confirm to send the email list to 3 recipients.")).toBe(true);
    expect(looksLikeEmailSendGate("Ready to publish. Reply confirm to publish.")).toBe(false);
  });
});
