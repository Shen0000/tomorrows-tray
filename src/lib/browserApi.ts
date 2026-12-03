let requestNumber = 0;
const requestNumbers = new WeakMap<Response, number>();

export async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  const request = ++requestNumber;
  const method = init?.method ?? "GET";
  const route = path.split(/[?#]/, 1)[0];
  const started = performance.now();
  const elapsedMs = () => Math.round(performance.now() - started);

  console.info("[tray:api] Request", { request, method, route });
  try {
    const response = await fetch(path, init);
    requestNumbers.set(response, request);
    const details = {
      request,
      method,
      route,
      status: response.status,
      elapsedMs: elapsedMs(),
      vercelRequestId: response.headers?.get("x-vercel-id") ?? undefined,
    };
    if (response.ok) {
      console.info("[tray:api] Response", details);
    } else {
      console.warn("[tray:api] Request returned an error", details);
    }
    return response;
  } catch (error) {
    const details = { request, method, route, elapsedMs: elapsedMs() };
    if (init?.signal?.aborted) {
      console.info("[tray:api] Request cancelled", details);
    } else {
      console.warn("[tray:api] Request did not complete", details);
    }
    throw error;
  }
}

/** Pass only selected operational fields. Raw request and response bodies stay out of the console. */
export function logApiResult(response: Response, operation: string, details: Record<string, unknown>) {
  console.info(`[tray:api] ${operation}`, { request: requestNumbers.get(response), ...details });
}
