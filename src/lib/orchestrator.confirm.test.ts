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

  it("does not flag completed publishes", () => {
    expect(
      needsFlashpointConfirm(
        "Survey published successfully. Status: active. Public URL: https://x.test/s/1",
      ),
    ).toBe(false);
  });
});
