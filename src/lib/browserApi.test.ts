import { afterEach, expect, it, vi } from "vitest";
import { fetchApi, logApiResult } from "./browserApi";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("logs the path, failed status, and request correlation without dumping payloads", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const body = { error: "private response content" };
  const response = Response.json(body, {
    status: 503,
    headers: { "x-vercel-id": "iad1::test-request" },
  });
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  const path = "/api/copilot?cursor=private-cursor";
  const init = {
    method: "POST",
    headers: { Authorization: "private-credential" },
    body: "private request content",
  };

  const result = await fetchApi(path, init);
  logApiResult(result, "Pulse survey result", { spentUsdc: 1.5 });

  expect(fetchMock).toHaveBeenCalledWith(path, init);
  expect(await result.json()).toEqual(body);
  expect(warn).toHaveBeenCalledWith("[tray:api] Request returned an error", {
    request: expect.any(Number),
    method: "POST",
    route: "/api/copilot",
    status: 503,
    elapsedMs: expect.any(Number),
    vercelRequestId: "iad1::test-request",
  });
  expect(info).toHaveBeenLastCalledWith("[tray:api] Pulse survey result", {
    request: warn.mock.calls[0][1].request,
    spentUsdc: 1.5,
  });
  expect(JSON.stringify([...info.mock.calls, ...warn.mock.calls])).not.toContain("private");
});
