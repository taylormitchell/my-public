import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { createOriClient, type OriClient } from "../../src/sdk/client";
import { createOriApplication, type OriApplication } from "../../src/server/app";
import { createRunningClients } from "../../src/server/clients";
import { ORI_CLIENT_HEADER } from "../../src/shared/changes";
import { todayLocalDate } from "../../src/shared/todo";

const root = process.env.MOCK_WORKSPACE ?? "/tmp/ori-workbench/my";
const port = Number(process.env.PORT ?? 8456);
const here = import.meta.dir;
const ori = join(here, "../..");
const webRoot = process.env.ORI_WEB_ROOT ?? join(ori, ".e2e/workbench-web");
const options = { throwOnError: true as const };

/**
 * One Ori engine on the seeded workspace serves both sides: Ori web in the desktop frame calls its API like any web client,
 * and the iPhone skin's snapshots and actions go through `client`. Each side sees the other's data changes through the
 * engine's change cursor.
 */
let application: OriApplication;
let api: Hono;
let client: OriClient;

async function seed() {
  await application?.dispose();
  await rm(root, { recursive: true, force: true });
  await mkdir(join(root, ".ori"), { recursive: true });
  await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
  await writeFile(join(root, ".ori/settings.json"), JSON.stringify({ defaultParent: "drawer", todoParent: "drawer", viewParent: "views" }, null, 2));
  application = createOriApplication({ root, runningClients: createRunningClients() });
  api = new Hono().route("/api", application.app);
  client = createOriClient({ baseUrl: "http://ori.local/api", fetch: (input, init) => api.fetch(new Request(input, init)), headers: { [ORI_CLIENT_HEADER]: randomUUID() } });
  const ori = client.ori;
  const today = todayLocalDate();
  const onToday = { from: today, by: today };
  for (const title of ["areas", "drawer", "views"]) await ori.directory.create({ parentPath: "", title, position: "end" }, options);
  await ori.directory.create({ parentPath: "areas", title: "home", position: "end" }, options);
  await ori.directory.create({ parentPath: "areas", title: "health", position: "end" }, options);

  await ori.file.createMany({ parentPath: "areas/home", texts: ["# This week"], position: "end" }, options);
  const tap = await ori.todo.create({ parentPath: "areas/home", title: "Fix the leaky tap", schedule: onToday, position: "end" }, options);
  await ori.todo.create({ parentPath: tap.path, title: "Buy a washer", position: "end" }, options);
  await ori.todo.create({ parentPath: tap.path, title: "Watch a how-to video", status: "done", position: "end" }, options);
  await ori.file.createMany({ parentPath: tap.path, texts: ["The tap is the bathroom sink, not the kitchen."], position: "end" }, options);
  await ori.todo.create({ parentPath: "areas/home", title: "Book the furnace service", status: "backlog", position: "end" }, options);
  await ori.todo.create({ parentPath: "areas/home", title: "Call the landlord about the window", status: "active", position: "end" }, options);
  await ori.file.createMany({ parentPath: "areas/home", texts: ["The landlord's number is on the fridge.", "# Someday"], position: "end" }, options);
  await ori.todo.create({ parentPath: "areas/home", title: "Repaint the hallway", position: "end" }, options);
  await ori.directory.create({ parentPath: "areas/home", title: "receipts", position: "end" }, options);
  await ori.file.create({ parentPath: "areas/home", name: "plumber-quote.txt", body: "Quote from Dan's Plumbing, 2026-11-20\n\nReplace bathroom sink cartridge: $85\nLabour (1 hour): $120\nCall-out fee: $45\n\nTotal: $250 + tax\nValid for 30 days.\nBook by phone: 416-555-0182\n", position: "end" }, options);
  await ori.file.createMany({ parentPath: "areas/home/receipts", texts: ["Plumber, March"], position: "end" }, options);

  await ori.todo.create({ parentPath: "areas/health", title: "Call the dentist", schedule: onToday, position: "end" }, options);
  await ori.todo.create({ parentPath: "areas/health", title: "Stretch for ten minutes", schedule: onToday, position: "end" }, options);
  await ori.todo.create({ parentPath: "drawer", title: "Renew passport", schedule: onToday, position: "end" }, options);
  await ori.todo.create({ parentPath: "drawer", title: "Filed taxes", status: "done", position: "end" }, options);
  const overdue = new Date(Date.now() - 3 * 864e5).toLocaleDateString("en-CA");
  await ori.todo.create({ parentPath: "drawer", title: "Return the library books", schedule: { from: overdue, by: overdue }, position: "end" }, options);

  await ori.query.create({ parentPath: "views", title: "today", fields: { query: "type:todo due<=today" }, position: "end" }, options);
  await ori.query.create({ parentPath: "views", title: "by-status", fields: { query: "type:todo", group: "status" }, position: "end" }, options);
  await ori.query.create({ parentPath: "views", title: "folders", fields: { query: "type:folder" }, position: "end" }, options);
  await ori.file.createMany({ parentPath: "views/today", texts: ["Start with the house, then health."], position: "end" }, options);
  await ori.symlink.create({ parentPath: "views/today", targetPath: "areas/home", position: "end" }, options);
}

/** Faked agent sessions, so rows show an agent's state in the glyph (TDO-02, AGT-02) on both sides; the mock workspace has no sessions. */
const AGENTS: Record<string, { state: string; activity: string }> = {
  "Book the furnace service": { state: "working", activity: "Drafting the booking email" },
  "Renew passport": { state: "question", activity: "Which photo should I use?" },
};
function fakeAgents(value: unknown): void {
  if (Array.isArray(value)) return value.forEach(fakeAgents);
  if (!value || typeof value !== "object") return;
  const item = value as Record<string, unknown>;
  const agent = item.type === "todo" && typeof item.title === "string" ? AGENTS[item.title] : undefined;
  if (agent) item.assignee = { uri: "opencode://session/ses_demo", target: { kind: "opencode-session" }, session: { availability: "available", ...agent } };
  for (const child of Object.values(item)) fakeAgents(child);
}

/** Ori's API as web sees it, with the faked agents written into its JSON answers. */
async function oriApi(request: Request): Promise<Response> {
  const response = await api.fetch(request);
  if (!response.headers.get("content-type")?.includes("application/json")) return response;
  const body: unknown = await response.json();
  fakeAgents(body);
  return Response.json(body, { status: response.status, headers: response.headers });
}

const clock = () => ({ asOf: todayLocalDate(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });

/** What the web store would hold for these paths: `get`, `list` (own entries only) and `query.get` answers. */
async function snapshot(paths: string[]) {
  const items: Record<string, unknown> = {};
  const listings: Record<string, unknown> = {};
  const queries: Record<string, unknown> = {};
  const contents: Record<string, unknown> = {};
  await Promise.all(paths.map(async (path) => {
    const item = await client.ori.get({ path }, { throwOnError: false });
    if (!item) return;
    items[path] = item;
    const directory = item.entryKind === "directory" || item.type === "folder" || item.type === "todo";
    if (!directory) {
      const read = await client.ori.fs.read({ path }, { throwOnError: false });
      if (read) { const { content, ...rest } = read as { content: unknown }; contents[path] = { ...rest, body: content }; }
      return;
    }
    const listing = await client.ori.list({ path, includeHidden: true, ...clock() }, options);
    listings[path] = { ...listing, entries: listing.entries.filter((entry: { isResult?: boolean }) => !entry.isResult) };
    if ((item as { frontmatter?: { query?: unknown } }).frontmatter?.query !== undefined) {
      const query = await client.ori.query.get({ path, ...clock() }, { throwOnError: false });
      if (query) queries[path] = query;
    }
  }));
  const result = { items, listings, queries, contents };
  fakeAgents(result);
  return result;
}

type Act =
  | { op: "complete"; path: string; completed: boolean }
  | { op: "reorder"; hostKind: "listing" | "query"; hostPath: string; path: string; relativeTo?: string; position: "above" | "below" | "end" }
  | { op: "move"; path: string; parentPath: string; relativeTo?: string; position: "top" | "above" | "below" | "end" };

async function act(body: Act) {
  const ori = client.ori;
  switch (body.op) {
    case "complete": return ori.todo.complete({ path: body.path, completed: body.completed, ...clock() }, options);
    case "reorder": return ori.reorder({ hostKind: body.hostKind, hostPath: body.hostPath, path: body.path, relativeTo: body.relativeTo, position: body.position, ...clock() }, options);
    case "move": return ori.move({ path: body.path, parentPath: body.parentPath, relativeTo: body.relativeTo, position: body.position }, options);
  }
}

const docsDir = join(here, "../behavior");
const docPaths = async () => (await Array.fromAsync(new Bun.Glob("**/*.md").scan({ cwd: docsDir }))).sort();

/** Builds Ori web into `webRoot` when its sources are newer than the last build, so the frame shows the current web. */
async function buildWeb() {
  if (process.env.ORI_WEB_ROOT) return;
  const newest = async (dir: string): Promise<number> => {
    let max = 0;
    for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
      if (entry.isFile()) max = Math.max(max, (await stat(join(entry.parentPath, entry.name))).mtimeMs);
    }
    return max;
  };
  const built = await stat(join(webRoot, "index.html")).then((s) => s.mtimeMs, () => 0);
  const source = Math.max(...(await Promise.all(["src/web", "src/client", "src/shared"].map((dir) => newest(join(ori, dir))))));
  if (built > source) return;
  console.log("building Ori web for the frame…");
  const build = Bun.spawnSync(["bun", "x", "vite", "build", "--config", "vite.config.ts", "--outDir", webRoot, "--emptyOutDir"], { cwd: ori, stdout: "ignore", stderr: "inherit" });
  if (build.exitCode !== 0) throw new Error("Ori web build failed");
}

await buildWeb();
await seed();
const wasm = Bun.file(join(ori, "src/client/view-wasm/ori_view_bg.wasm"));
const webIndex = () => new Response(Bun.file(join(webRoot, "index.html")), { headers: { "content-type": "text/html", "cache-control": "no-cache" } });

/**
 * One origin for both, so the workbench can inspect the frame's document: the workbench's page, scripts and `/wb/` API,
 * and Ori web (its build, `/api`, and every other path as a workspace address). `/` is the workbench, except inside the frame.
 */
Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 60,
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/wb/snapshot") return Response.json(await snapshot(((await request.json()) as { paths: string[] }).paths));
      if (path === "/wb/act") return Response.json({ ok: true, result: await act((await request.json()) as Act) });
      if (path === "/wb/reset") { await seed(); return Response.json({ ok: true }); }
      if (path === "/wb/docs") return Response.json({ files: await Promise.all((await docPaths()).map(async (doc) => ({ path: doc, content: await Bun.file(join(docsDir, doc)).text() }))) });
      if (path === "/wb/docs/save") {
        const { path: doc, content } = (await request.json()) as { path: string; content: string };
        if (!(await docPaths()).includes(doc) || typeof content !== "string") return Response.json({ ok: false, error: `Not a behavior doc: ${doc}` }, { status: 400 });
        await Bun.write(join(docsDir, doc), content);
        return Response.json({ ok: true, path: doc, bytes: content.length });
      }
      if (path === "/components.json") return new Response(Bun.file(join(here, "components.json")), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
      if (path.startsWith("/api/")) return await oriApi(request);
    } catch (error) {
      return Response.json({ ok: false, error: String((error as Error)?.message ?? error) }, { status: 400 });
    }
    if (path === "/ori_view_bg.wasm") return new Response(wasm, { headers: { "content-type": "application/wasm" } });
    if (path === "/ori_view.js") return new Response(Bun.file(join(ori, "src/client/view-wasm/ori_view.js")), { headers: { "content-type": "text/javascript" } });
    if (path === "/") return request.headers.get("sec-fetch-dest") === "iframe" ? webIndex() : new Response(Bun.file(join(here, "public/index.html")), { headers: { "cache-control": "no-cache" } });
    const own = Bun.file(join(here, "public", path));
    if (!path.includes("..") && await own.exists()) return new Response(own, { headers: { "cache-control": "no-cache" } });
    const built = Bun.file(join(webRoot, path));
    if (!path.includes("..") && await built.exists()) return new Response(built, { headers: { "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" } });
    return webIndex();
  },
});
console.log(`design workbench on http://127.0.0.1:${port}`);
