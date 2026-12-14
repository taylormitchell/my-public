// The look seed: `bun src/desktop/look-server.ts [port]` (from `tools/ori`, after `bun run build:web`) builds a fresh workspace
// in /tmp/ori-look-<port>/my and serves Ori's API and the built web app over it on 127.0.0.1, so the native app and web desktop
// draw the same pages for the look pass's snapshot pairs (`scripts/look-pairs.sh`). Port 0 takes a free port and a fresh
// directory, and ORI_LOOK_WEB serves another web build (scripts/parity-web.ts). `GET /hold?route=/todo/create` makes the server
// never answer API calls ending in that route from then on, so a parity story can end while a write is in flight (the macOS runner's `hold` step).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunningClients } from "@my/ori/server/clients";
import { createOriServer } from "@my/ori/server/http";
import { buildLookSeed, withSessions, type Answered } from "./look-seed";

const port = Number(process.argv[2] ?? 4790);
const run = port ? `/tmp/ori-look-${port}` : await mkdtemp(join(tmpdir(), "ori-look-"));
const root = join(run, "my");
const web = process.env.ORI_LOOK_WEB ?? join(import.meta.dir, "../../dist/web");
process.env.ORI_HOST ??= "ori-look";
process.env.ORI_DB_HOST ??= process.env.ORI_HOST;
process.env.ORI_DB_ROOT ??= join(run, "db");

await rm(run, { recursive: true, force: true });
await buildLookSeed(root);

const app = createOriServer({ root, runningClients: createRunningClients() });
const held: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/hold") {
      held.push(url.searchParams.get("route")!);
      return new Response("ok");
    }
    if (held.some((route) => path.endsWith(route))) return new Promise<Response>(() => {});
    if (path.startsWith("/api/list") || path.startsWith("/api/live") || path.startsWith("/api/get")) {
      const response = await app.fetch(request);
      const body = await response.json() as Answered & { entries?: Answered[]; items?: Answered[] };
      withSessions([body, ...(body.entries ?? []), ...(body.items ?? [])]);
      return Response.json(body, { status: response.status });
    }
    if (path.startsWith("/api/")) return app.fetch(request);
    const file = Bun.file(join(web, path));
    return path !== "/" && await file.exists() ? new Response(file) : new Response(Bun.file(join(web, "index.html")));
  },
});
console.log(`READY ${server.port}`);
