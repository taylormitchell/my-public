import { createOriStore } from "../../client/store";
import { createOriClient } from "../../sdk/client";
import { ORI_CLIENT_HEADER } from "../../shared/changes";
import { activeBackend } from "./backend";
import { rememberGroupings, rememberLayout, storedGroupings, storedLayout } from "./layout";

// Skips this tab's own changes when polling and names the tab to agents (NAV-16),
// so it need not be a UUID; crypto.randomUUID is unavailable on plain-HTTP tailnet dev URLs.
export const clientId = `web-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const pendingRequests = new Set<Promise<Response>>();

const trackedFetch: typeof fetch = async (input, init) => {
  const request = fetch(input, init).then(async (response) => {
    try { await response.clone().arrayBuffer(); } catch {}
    return response;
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

export const store = createOriStore(client, null, 700);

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
