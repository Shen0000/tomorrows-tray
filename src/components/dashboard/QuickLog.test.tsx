/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QuickLog } from "./QuickLog";

describe("QuickLog", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ log: { id: "1" } }), { status: 201 }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts waste log on submit", async () => {
    const user = userEvent.setup();
    render(
      <QuickLog menuItems={["Croissant", "Matcha Latte"]} />,
    );

    await user.click(screen.getByTestId("quick-log-status-LEFTOVER"));
    await user.clear(screen.getByTestId("quick-log-qty"));
    await user.type(screen.getByTestId("quick-log-qty"), "4");
    await user.click(screen.getByTestId("quick-log-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("quick-log-ok")).toBeTruthy();
    });

    expect(fetch).toHaveBeenCalledWith(
      "/api/waste",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
