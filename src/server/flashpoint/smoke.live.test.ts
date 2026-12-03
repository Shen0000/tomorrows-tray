import { describe, expect, it } from "vitest";

/**
 * Opt-in live connectivity check. Run with:
 *   RUN_LIVE_FP=1 npm run test:live
 */
describe.runIf(process.env.RUN_LIVE_FP === "1")("live Flashpoint", () => {
  it("has wallet + anthropic env", () => {
    expect(process.env.WALLET_PRIVATE_KEY?.startsWith("0x")).toBe(true);
    expect(process.env.ANTHROPIC_API_KEY?.length).toBeGreaterThan(10);
  });
});
