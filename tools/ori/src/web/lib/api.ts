import { createOriStore } from "../../client/store";
import { syncLog } from "../../client/sync-log";
import { createOriClient } from "../../sdk/client";
import { ORI_CLIENT_HEADER } from "../../shared/changes";
import { activeBackend } from "./backend";
import { rememberGroupings, rememberLayout, storedGroupings, storedLayout } from "./layout";
import { openMovedTodo } from "./moved";

// Skips this tab's own changes when polling and names the tab to agents (NAV-16),
// so it need not be a UUID; crypto.randomUUID is unavailable on plain-HTTP tailnet dev URLs.
export const clientId = `web-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const pendingRequests = new Set<Promise<Response>>();

const trackedFetch: typeof fetch = async (input, init) => {
  const started = performance.now();
  const route = new URL(input instanceof Request ? input.url : String(input), window.location.href).pathname.replace(/^.*\/api(?=\/)/, "");
  const note = (status: string) => {
    if (!route.startsWith("/changes/poll") && !route.startsWith("/telemetry")) syncLog.request(route, performance.now() - started, status);
  };
  const request = fetch(input, init).then(async (response) => {
    try { await response.clone().arrayBuffer(); } catch {}
    note(String(response.status));
    return response;
  }, (error: unknown) => {
    note("failed");
    throw error;
  });
  pendingRequests.add(request);
  try {
    return await request;
  } finally {
    pendingRequests.delete(request);
  }
};

export const client = createOriClient({
  baseUrl: activeBackend.url,
  credentials: "omit",
  headers: { [ORI_CLIENT_HEADER]: clientId },
  fetch: trackedFetch,
});

export const store = createOriStore(client, null, 700, (path) => void openMovedTodo(path).catch(() => undefined));

store.setState({ layout: storedLayout(), groupings: storedGroupings() });
store.subscribe((state, previous) => {
  if (state.layout !== previous.layout) rememberLayout(state.layout);
  if (state.groupings !== previous.groupings) rememberGroupings(state.groupings);
});

export const hasPendingWebRequests = (): boolean => pendingRequests.size > 0;

export async function awaitPendingWebRequests(): Promise<void> {
  let quietTurns = 0;
  while (quietTurns < 2) {
    const pending = [...pendingRequests];
    if (pending.length) {
      quietTurns = 0;
      await Promise.allSettled(pending);
    } else {
      quietTurns += 1;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  }
}
