// Times real interactions against a copy of a real workspace. See docs/ARCHITECTURE.md, "Interaction latency".
//
//   bun scripts/bench-workspace.ts prepare ~/my /tmp/ori-bench   (once; clones the workspace and builds its index)
//   bun scripts/bench-workspace.ts run /tmp/ori-bench [rounds] [name,name]
//
// `prepare` writes <dir>/seed. `run` copies it to <dir>/work first, so every run starts from the same files and
// index, and it only accepts a directory `prepare` made, so it can never write to a live workspace.
//
// Each interaction runs through the shared client store twice: against the service in this process, as the TUI
// does, and against a local HTTP server, as the web app does. Times are until the store settles, which includes
// the reloads a write triggers. Cold starts are new processes.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { OriClient } from "../src/sdk/client";

const [mode, ...rest] = process.argv.slice(2);
const MARKER = "ori-bench-copy";
const ORI = resolve(import.meta.dir, "..");
const sh = (command: string[], cwd: string) => {
  const result = Bun.spawnSync(command, { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString();
};

if (mode === "prepare") {
  const [source, directory] = rest.map((path) => resolve(path));
  if (!source || !directory || existsSync(directory)) throw new Error("Expected an existing workspace and a new directory");
  const target = join(directory, "seed");
  await mkdir(directory, { recursive: true });
  sh(["git", "clone", "-q", source, target], source);
  sh(["git", "remote", "remove", "origin"], target);
  // Trash is ignored by git, and restoring from it is one of the scenarios.
  if (existsSync(join(source, ".ori/trash"))) await cp(join(source, ".ori/trash"), join(target, ".ori/trash"), { recursive: true, verbatimSymlinks: true });
  await writeFile(join(directory, MARKER), `${source}\n`);
  const started = performance.now();
  sh(["bun", join(ORI, "src/tui/main.tsx"), "index", "status"], target);
  console.log(`Prepared ${target}; first index build took ${Math.round(performance.now() - started)}ms`);
  process.exit(0);
}

const directory = resolve(rest[0] ?? "");
if (mode !== "run" || !existsSync(join(directory, MARKER))) throw new Error("Usage: bench-workspace.ts prepare <workspace> <dir> | run <dir> [rounds] [names]");
const rounds = Number(rest[1] ?? 5);
const only = rest[2]?.split(",");
const root = join(directory, "work");
sh(["rsync", "-a", "--delete", `${join(directory, "seed")}/`, `${root}/`], directory);
// The copy has new file times, so git re-reads every file once; a live workspace has already paid that.
sh(["git", "status", "--porcelain"], root);

process.env.ORI_REQUEST_STALL_MS ??= "0";
const { createOriStore } = await import("../src/client/store");
const { createOriClient } = await import("../src/sdk/client");
const { createEmbeddedOriClient, disposeOriClient } = await import("../src/sdk/runtime");
const { addressUrl } = await import("../src/shared/address");
const { ORI_CLIENT_HEADER } = await import("../src/shared/changes");
const settings = JSON.parse(await readFile(join(root, ".ori/settings.json"), "utf8"));
const capture: string = settings.defaultParent ?? "";
// A view over recent activity: every todo the scenarios touch joins it, and completing one leaves it.
const view = "views/active";
const large = "tools/ori/todos";
const stallLog = join(root, ".ori/cache/stalls.log");
const main = join(ORI, "src/tui/main.tsx");
const port = 20_000 + (process.pid % 20_000);
const url = `http://127.0.0.1:${port}`;

type Transport = "tui" | "web";
const timings = new Map<string, Record<Transport, number[]>>();
const requests = new Map<string, string>();
function record(name: string, transport: Transport, took: number) {
  const row = timings.get(name) ?? { tui: [], web: [] };
  row[transport].push(took);
  timings.set(name, row);
}

async function spawned(name: string, command: string[]) {
  const startedAt = performance.now();
  const child = Bun.spawn(command, { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, ORI_REQUEST_STALL_MS: "1000" } });
  const output = await new Response(child.stdout).text();
  if (await child.exited !== 0) throw new Error(`${name}: ${await new Response(child.stderr).text()}`);
  record(name, "tui", performance.now() - startedAt);
  return output;
}

async function interactions(client: OriClient, transport: Transport, tag: string) {
  const store = createOriStore(client);
  const state = () => store.getState();
  const entries = (path: string) => state().directoriesByPath[path]?.entries.map((entry) => entry.path) ?? [];
  const inView = (path: string) => state().queriesByPath[view]!.items.some((item) => item.path === path);
  async function time(name: string, run: () => Promise<unknown>) {
    if (transport === "tui") await writeFile(stallLog, "");
    const startedAt = performance.now();
    await run();
    const took = performance.now() - startedAt;
    if (state().error) throw new Error(`${name}: ${state().error}`);
    record(name, transport, took);
    if (transport !== "tui") return;
    const log = await readFile(stallLog, "utf8").catch(() => "");
    requests.set(name, [...log.matchAll(/request (\S+).*? took (\d+)ms/g)].map((match) => `${match[1]} ${match[2]}`).join(", "));
  }
  try {
    await time("start: load query view", () => state().hydrate({ path: view, explicit: true }));
    const first = state().queriesByPath[view]!.items[0]!;
    await time("open todo", () => state().open(first.path));
    await time(`open large folder (${capture})`, () => state().open(capture));
    await time("open query view again", () => state().open(view));
    await time("jump: first search", () => state().search("due-today"));
    await time("jump: search and open", async () => {
      await state().search("upcoming");
      assert.ok(state().searchResults.includes("views/upcoming"));
      await state().open("views/upcoming");
    });

    const bench = `${capture}/ori-bench-${tag}`;
    await state().createItem({ parentPath: capture, title: `ori-bench-${tag}`, name: `ori-bench-${tag}`, type: "folder", position: "end" });
    await state().open(bench);
    for (let index = 0; index < 5; index++) {
      await state().createDirectoryTextEntry({ directoryPath: bench, text: `text item ${index}`, position: "end" });
      await state().createItem({ parentPath: bench, title: `todo ${index}`, type: "todo", position: "end" });
    }
    const textItems = entries(bench).filter((path) => path.endsWith(".md"));
    const todos = entries(bench).filter((path) => !path.endsWith(".md"));
    await time("create todo", () => state().createItem({ parentPath: bench, title: "new todo", type: "todo", position: "end" }));
    await time("create text item", () => state().createDirectoryTextEntry({ directoryPath: bench, text: "new text item", position: "end" }));
    await time("jump: search after a write", () => state().search("new todo"));
    await time("edit text item", () => state().updateDirectoryTextEntry(textItems[0]!, "edited"));
    await time("mark todo done", () => state().toggleTodo(todos[0]!));
    assert.equal(JSON.parse(await readFile(join(root, todos[0]!, ".ori.json"), "utf8")).status, "done");
    await time("schedule todo today", () => state().scheduleTodos([todos[1]!], "today"));
    await time("remove", () => state().removeEntries([textItems[1]!]));
    await time("undo remove", () => state().undo());
    assert.equal(existsSync(join(root, textItems[1]!)), true);

    await state().open(capture);
    await time(`create todo in ${capture}`, () => state().createItem({ parentPath: capture, title: `bench todo ${tag}`, type: "todo", position: "end" }));
    await time(`create text item in ${capture}`, () => state().createDirectoryTextEntry({ directoryPath: capture, text: `bench text ${tag}`, position: "end" }));

    await state().open(view);
    assert.ok(inView(todos[1]!));
    await time("mark done in query view, view updates", () => state().setTodosCompleted([todos[1]!], true));
    assert.equal(inView(todos[1]!), false);
    await time("poll for changes (idle)", () => client.ori.changes.poll(undefined, { throwOnError: true }));

    const count = (await readdir(join(root, large))).length;
    await state().open("tools/ori");
    await time(`cut large folder (${large})`, () => state().cutRows([{ delete: large }]));
    assert.equal(existsSync(join(root, large)), false);
    const cut = (state().clipboard?.entries ?? []).flatMap((entry) => entry.kind === "cut-entry" ? [entry] : []);
    await time("restore large folder", () => state().pasteEntries({ directoryPath: "tools/ori", items: cut, position: "end" }));
    assert.equal((await readdir(join(root, large))).length, count);
  } finally {
    await state().dispose().catch(() => undefined);
  }
}

async function tuiStart(expected: string) {
  const { TerminalControl } = await import("@kitlangton/terminal-control");
  await using terminal = await TerminalControl.make();
  const startedAt = performance.now();
  await using session = await terminal.launch({
    command: ["bun", "run", main, view, "--icons", "unicode"],
    cwd: root, host: "opentui", viewport: { cols: 120, rows: 36 },
  });
  await session.screen.waitUntil(({ text }) => text.includes(expected), { timeoutMs: 20_000 });
  record("start: TUI shows query view", "tui", performance.now() - startedAt);
}

async function webStart(expected: string) {
  const { chromium, devices } = await import("@playwright/test");
  if (!existsSync(chromium.executablePath())) return console.error("Skipping the web page load: run `bunx playwright install chromium --only-shell`");
  if (!existsSync(join(ORI, "dist/web/index.html"))) sh(["bun", "run", "build:web"], ORI);
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext(devices["iPhone 13"])).newPage();
    const startedAt = performance.now();
    await page.goto(`${url}${addressUrl(view)}`);
    await page.locator("[data-row-key]").filter({ hasText: expected }).first().waitFor();
    record("start: web page shows query view", "web", performance.now() - startedAt);
  } finally {
    await browser.close();
  }
}

for (let round = 0; round < rounds; round++) {
  await spawned("cli: ori --help", ["bun", main, "--help"]);
  await spawned("cli: ori ls (query view)", ["bun", main, "ls", view]);
  await spawned(`cli: ori ls ${capture}`, ["bun", main, "ls", capture]);

  const embedded = createEmbeddedOriClient(root, { interactive: true });
  let expected: string;
  try {
    const result = await embedded.ori.query.get({ path: view }, { throwOnError: true });
    expected = result.items[0]!.title ?? result.items[0]!.name;
    await disposeOriClient(embedded);
    await tuiStart(expected);
    const client = createEmbeddedOriClient(root, { interactive: true });
    try {
      await interactions(client, "tui", `tui-${round}`);
    } finally {
      await disposeOriClient(client).catch(() => undefined);
    }
  } finally {
    await disposeOriClient(embedded).catch(() => undefined);
  }

  const startedAt = performance.now();
  const server = Bun.spawn(["bun", join(ORI, "src/server/standalone.ts")], { cwd: ORI, stdout: "pipe", stderr: "inherit", env: { ...process.env, ORI_ROOT: root, HOST: "127.0.0.1", PORT: String(port), ORI_REQUEST_STALL_MS: "1000" } });
  try {
    // Connecting before the server listens can cost a one-second TCP retry, so wait for it to say it started.
    await server.stdout.getReader().read();
    assert.ok((await fetch(`${url}/api/health`)).ok);
    record("start: server answers", "web", performance.now() - startedAt);
    await webStart(expected);
    await interactions(createOriClient({ baseUrl: `${url}/api`, headers: { [ORI_CLIENT_HEADER]: `bench-${round}` } }), "web", `web-${round}`);
  } finally {
    server.kill();
    await server.exited;
  }
}

const median = (list: number[]) => list.length ? Math.round([...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!).toString() : "-";
console.log(`${"scenario (median ms)".padEnd(46)} ${"tui".padStart(6)} ${"web".padStart(6)}  requests in the last tui run (ms)`);
for (const [name, row] of timings) {
  if (only && !only.some((prefix) => name.startsWith(prefix))) continue;
  console.log(`${name.padEnd(46)} ${median(row.tui).padStart(6)} ${median(row.web).padStart(6)}  ${requests.get(name) ?? ""}`);
}
await rm(stallLog, { force: true });
process.exit(0);
