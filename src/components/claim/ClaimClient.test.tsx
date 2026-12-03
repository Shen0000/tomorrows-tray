/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ClaimClient } from "./ClaimClient";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("response_id=resp_test_1"),
}));

describe("ClaimClient", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            promoCode: "SP-ABC123",
            rewardOfferText: "20% off after 4pm",
            alreadyMinted: false,
          }),
          { status: 200 },
        ),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows promo after claim", async () => {
    render(<ClaimClient />);
    await waitFor(() => {
      expect(screen.getByTestId("claim-success")).toBeTruthy();
    });
    expect(screen.getByText("SP-ABC123")).toBeTruthy();
  });
});
