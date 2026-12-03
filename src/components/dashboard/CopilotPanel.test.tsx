/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CopilotPanel } from "./CopilotPanel";

describe("CopilotPanel", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve(
                new Response(
                  JSON.stringify({
                    ok: true,
                    message: "done",
                    spentUsdc: 0.5,
                    budgetUsdc: 1,
                  }),
                  { status: 200 },
                ),
              );
            }, 50);
          }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("disables pulse while in-flight", async () => {
    const user = userEvent.setup();
    render(<CopilotPanel mode="mock" />);

    const btn = screen.getByTestId("copilot-pulse_survey");
    await user.click(btn);
    expect(btn).toBeDisabled();

    await waitFor(() => {
      expect(screen.getByTestId("copilot-result")).toBeTruthy();
    });
  });

  it("disables pulse in local mode", () => {
    render(<CopilotPanel mode="local" />);
    expect(screen.getByTestId("copilot-pulse_survey")).toBeDisabled();
  });
});
