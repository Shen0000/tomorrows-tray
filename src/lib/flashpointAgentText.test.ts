import { describe, expect, it } from "vitest";
import {
  extractFlashpointAgentJson,
  unwrapFlashpointAgentText,
} from "./flashpointAgentText";

describe("unwrapFlashpointAgentText", () => {
  it("surfaces final_text from MCP envelopes", () => {
    const envelope = JSON.stringify({
      conversation_id: "c1",
      result: {
        final_text: "Please confirm to publish the survey.",
      },
    });
    expect(unwrapFlashpointAgentText(envelope)).toContain(
      "Please confirm to publish the survey.",
    );
  });
});

describe("extractFlashpointAgentJson", () => {
  it("parses fenced JSON inside final_text", () => {
    const envelope = JSON.stringify({
      task_name: "surveys_agent",
      result: {
        final_text:
          '```json\n{"survey_id":"surv_x","panel_id":"open","complete":6,"frequencies":[{"text":"Q1","distribution":[{"value":"Yes","count":4}]}]}\n```',
      },
    });
    const parsed = extractFlashpointAgentJson(envelope) as {
      complete: number;
      frequencies: unknown[];
    };
    expect(parsed.complete).toBe(6);
    expect(parsed.frequencies).toHaveLength(1);
  });
});
