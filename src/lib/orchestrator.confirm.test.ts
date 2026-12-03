import { describe, expect, it } from "vitest";
import { needsFlashpointConfirm } from "./orchestrator";

describe("needsFlashpointConfirm", () => {
  it("detects publish confirm gates", () => {
    expect(
      needsFlashpointConfirm(
        "Ready to publish this survey. Please confirm to proceed.",
      ),
    ).toBe(true);
    expect(
      needsFlashpointConfirm(
        'Reply with "confirm" on this conversation_id to publish.',
      ),
    ).toBe(true);
  });

  it("detects nested MCP final_text draft / awaiting publish", () => {
    const envelope = JSON.stringify({
      conversation_id: "conv_1",
      task_name: "surveys_agent",
      status: "completed",
      result: {
        survey_id: "surv_1",
        final_text:
          '```json\n{"survey_id":"surv_1","status":"awaiting_publish_confirmation"}\n```\nReply confirm to publish.',
      },
    });
    expect(needsFlashpointConfirm(envelope)).toBe(true);
  });

  it("does not flag completed publishes", () => {
    expect(
      needsFlashpointConfirm(
        "Survey published successfully. Status: active. Public URL: https://x.test/s/1",
      ),
    ).toBe(false);
  });
});
