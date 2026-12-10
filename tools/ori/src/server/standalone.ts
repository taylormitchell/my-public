import { join } from "node:path";
import type { Context } from "hono";
import { serveStatic } from "hono/bun";
import { createOriServer } from "./http";
import { loadOriConfig } from "./config";
import { createRunningClients, remoteRunningClients } from "./clients";
import { AGENT_ACTIVITY_INTERVAL_MS, recordAgentActivity } from "./agent-activity";
import { connectOpenCodeServer } from "../opencode/connection";
import { DECISION_DELIVERY_INTERVAL_MS, deliverDecisions } from "./decision-delivery";

const webRoot = process.env.ORI_WEB_ROOT ?? join(import.meta.dir, "../../dist/web");
// Clients report here unless ORI_CLIENTS_URL names the service they share, as on my-pc.
const clientsUrl = process.env.ORI_CLIENTS_URL;
const config = loadOriConfig();
const app = createOriServer({ ...config, runningClients: clientsUrl ? remoteRunningClients(clientsUrl) : createRunningClients() });

const recordActivity = () => recordAgentActivity({
  root: config.root,
  openCode: connectOpenCodeServer,
  todos: async () => (await app.request("/api/query/evaluate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expression: "type:todo" }) })).json().then((list) => list.items),
}).catch((error) => console.error("ori: recording agent activity failed", error));
void recordActivity();
setInterval(recordActivity, AGENT_ACTIVITY_INTERVAL_MS);

const post = async (path: string, body: unknown) => {
  const response = await app.request(`/api${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
};
let delivering = false;
const deliver = async () => {
  if (delivering) return;
  delivering = true;
  await deliverDecisions({
    root: config.root,
    openCode: connectOpenCodeServer,
    store: {
      answered: async (expression) => (await post("/query/evaluate", { expression })).items,
      get: (path) => post("/get", { path }).catch(() => null),
      record: async (path, change) => void await post("/decision/update", { path, change }),
      prompt: async (path) => (await post("/decision/get", { path })).answer,
    },
  }).catch((error) => console.error("ori: delivering decisions failed", error)).finally(() => { delivering = false; });
};
setInterval(deliver, DECISION_DELIVERY_INTERVAL_MS);

const staticOptions = {
  root: webRoot,
  onFound: (path: string, c: Context) => {
    c.header(
      "Cache-Control",
      path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    );
  },
};

// An address with ?app gets a small page that opens Ori's native app and falls back to the web client; see src/web/public/app-handoff.html.
const handoff = serveStatic({ ...staticOptions, path: "/app-handoff.html" });
app.get("/*", (c, next) => (/^\/(?:api|assets|_media)(?:\/|$)/.test(c.req.path) || !new URL(c.req.url).searchParams.has("app") ? next() : handoff(c, next)));

// The web client is built into dist/web; the API stays under /api.
app.use("/*", serveStatic(staticOptions));

// Every other path is a workspace address that the web client resolves.
const address = serveStatic({ ...staticOptions, path: "/index.html" });
app.get("/*", (c, next) => (/^\/(?:api|assets|_media)(?:\/|$)/.test(c.req.path) ? next() : address(c, next)));

// Outside App Server, other apps' APIs (/api/<app>/...) and shared media (/_media/) are App Server's, so a page opened here can call them as it would on my-server.
const appServer = process.env.ORI_APP_SERVER_URL ?? "https://ori.taylors.tech";
const forward = async (c: Context) => {
  const url = new URL(c.req.url);
  const headers = new Headers(c.req.raw.headers);
  headers.delete("host");
  const response = await fetch(`${appServer}${url.pathname}${url.search}`, {
    method: c.req.method,
    headers,
    body: ["GET", "HEAD"].includes(c.req.method) ? undefined : c.req.raw.body,
    redirect: "manual",
  });
  const responseHeaders = new Headers(response.headers);
  responseHeaders.delete("content-encoding");
  responseHeaders.delete("content-length");
  return new Response(response.body, { status: response.status, headers: responseHeaders });
};
app.all("/api/*", forward);
app.all("/_media/*", forward);

export default {
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3011),
  fetch: app.fetch,
};
