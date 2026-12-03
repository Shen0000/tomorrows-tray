/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WasteLogList } from "./WasteLogList";

const today = {
  id: "log_today",
  itemName: "Croissant",
  status: "LEFTOVER",
  quantity: 3,
  timeNoted: new Date().toISOString(),
};

describe("WasteLogList", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/waste?days=14") && (!init || !init.method || init.method === "GET")) {
          return new Response(JSON.stringify({ logs: [today], days: 14 }), { status: 200 });
        }
        if (url.includes("/api/waste/log_today") && init?.method === "PATCH") {
          return new Response(JSON.stringify({
            log: { ...today, status: "SOLD_OUT", quantity: 1 },
          }), { status: 200 });
        }
        if (url.includes("/api/waste/log_today") && init?.method === "DELETE") {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows edit and delete controls for today's logs", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(
      <WasteLogList
        menuItems={["Croissant", "Matcha Latte"]}
        timezone="America/New_York"
        todayLogs={[today]}
        onChanged={onChanged}
      />,
    );

    expect(screen.getByTestId("waste-log-list")).toBeTruthy();
    expect(screen.getByTestId("waste-edit-log_today")).toBeTruthy();
    expect(screen.getByTestId("waste-delete-log_today")).toBeTruthy();

    await user.click(screen.getByTestId("waste-edit-log_today"));
    await user.click(screen.getByTestId("waste-edit-status-SOLD_OUT"));
    await user.click(screen.getByTestId("waste-edit-save"));

    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled();
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/waste/log_today",
      expect.objectContaining({ method: "PATCH" }),
    );
  });
});
