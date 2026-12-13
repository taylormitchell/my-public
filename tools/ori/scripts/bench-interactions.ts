import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { INTERACTION_BUDGET_MS } from "../src/client/interaction-timing";

process.env.ORI_REQUEST_STALL_MS ??= "0";
const { createOriStore } = await import("../src/client/store");
const { createEmbeddedOriClient, disposeOriClient } = await import("../src/sdk/runtime");
// Moving a folder re-indexes everything inside it.
const BUDGETS: Record<string, number> = { "cut large folder": 500, "paste large folder": 500 };
const args = process.argv.slice(2);
const positional = args.filter((arg) => !arg.startsWith("--"));
const repetitions = Number(positional[0] ?? 5);
if (!Number.isInteger(repetitions) || repetitions < 1) throw new Error("Expected a positive repetition count");
const record = args.includes("--record");
const folderTodos = args.includes("--stress") ? 1800 : 200;
const largeParent = folderTodos > 200 ? "todo/areas/home" : "todo/archive";
const only = positional[1]?.split(",");
const runRoot = await mkdtemp("/tmp/ori-interactions-");
const root = join(runRoot, "workspace");
await mkdir(join(root, ".ori", "cache"), { recursive: true });
await writeFile(join(root, ".ori/settings.json"), JSON.stringify({ todoParent: "todo", viewParent: "views" }));
for (const path of ["todo/today", "todo/areas/home", "todo/archive", "todo/files", "views"]) await mkdir(join(root, path), { recursive: true });
await Promise.all(Array.from({ length: 1000 }, (_, index) => writeFile(join(root, "todo/files", `note-${index}.md`), `---\ntitle: Note ${index}\n---\n${"Synthetic paragraph. ".repeat(40)}\n`)));
for (let index = 0; index < 2000; index++) {
  const path = `todo/${index < 200 ? "today" : index < 200 + folderTodos ? "areas/home" : "archive"}/item-${index}`;
  await mkdir(join(root, path), { recursive: true });
  await writeFile(join(root, path, ".ori.json"), JSON.stringify({ type: "todo", title: `Synthetic ${index}`, status: "ready", id: `synthetic-${index}` }));
}

const client = createEmbeddedOriClient(root, { interactive: true });
const store = createOriStore(client);
const state = () => store.getState();
const timings = new Map<string, number[]>();
const requests = new Map<string, string[]>();
const violations = new Set<string>();
const stallLog = join(root, ".ori", "cache", "stalls.log");
async function time<T>(name: string, run: () => Promise<T>): Promise<T> {
  await writeFile(stallLog, "");
  const startedAt = performance.now();
  const result = await run();
  if (state().error) throw new Error(`${name}: ${state().error}`);
  const list = timings.get(name) ?? [];
  list.push(performance.now() - startedAt);
  timings.set(name, list);
  const log = await readFile(stallLog, "utf8").catch(() => "");
  requests.set(name, [...log.matchAll(/request (\S+).*? took (\d+)ms/g)].map((match) => `${match[1]} ${match[2]}ms`));
  for (const match of log.matchAll(/\S+ (.* ran on the critical path of .*)/g)) violations.add(`${name}: ${match[1]}`);
  if (/^(open|go) /.test(name)) await Bun.sleep(300);
  return result;
}
/** Opening a held view returns at once and refreshes behind it; a user's next action comes later than that. */
const openAndRest = async (path: string) => {
  await state().open(path);
  await Bun.sleep(300);
};
const entries = (path: string) => state().directoriesByPath[path]?.entries.map((entry) => entry.path) ?? [];

try {
  await client.ori.index.refresh({ throwOnError: true });
  await state().hydrate({ path: "todo", explicit: true });
  const bench = "todo/bench";
  await state().createItem({ parentPath: "todo", title: "bench", name: "bench", type: "folder", position: "end" });
  await openAndRest(bench);
  for (let index = 0; index < 20; index++) {
    await state().createDirectoryTextEntry({ directoryPath: bench, text: `text item ${index}`, position: "end" });
    await state().createItem({ parentPath: bench, title: `todo ${index}`, type: "todo", position: "end" });
  }
  await state().createItem({ parentPath: bench, title: "other", name: "other", type: "folder", position: "end" });
  await client.ori.query.create({ parentPath: "views", title: "open-todos", fields: { query: "type:todo status:ready" }, position: "end" }, { throwOnError: true });

  if (args.includes("--wait-for-stdin")) await Bun.stdin.stream().getReader().read();
  for (let round = 0; round < repetitions; round++) {
    const textItems = entries(bench).filter((path) => path.endsWith(".md"));
    const todos = entries(bench).filter((path) => !path.endsWith(".md") && !path.endsWith("/other"));
    await time("open child", () => state().open(`${bench}/other`));
    await time("open parent", () => state().open(bench));
    await time("go back", () => state().goBack());
    await time("go forward", () => state().goForward());
    await time("open large dir (todo/today)", () => state().open("todo/today"));
    await time("open directory of 1,000 files", () => state().open("todo/files"));
    await time("open query", () => state().open("views/open-todos"));
    await openAndRest(bench);
    await time("expand todo", () => state().loadExpansion(todos[0]!));
    await time("reorder down", () => state().reorderEntries({ hostKind: "listing", hostPath: bench, paths: [textItems[0]!], relativeTo: textItems[1], position: "below" }));
    await time("indent (move into sibling)", () => state().moveItems({ paths: [todos[2]!], parentPath: todos[1]!, position: "end" }));
    const indented = `${todos[1]}/${todos[2]!.split("/").at(-1)}`;
    await time("outdent (move to parent)", () => state().moveItems({ paths: [indented], parentPath: bench, relativeTo: todos[1], position: "below" }));
    await time("move to other dir", () => state().moveItems({ paths: [textItems[2]!], parentPath: `${bench}/other`, position: "end" }));
    await time("create todo", () => state().createItem({ parentPath: bench, title: `new ${round}`, type: "todo", relativeTo: textItems[3], position: "below" }));
    await time("create text item", () => state().createDirectoryTextEntry({ directoryPath: bench, text: `new text item ${round}`, relativeTo: textItems[3], position: "below" }));
    await time("edit text item", () => state().updateDirectoryTextEntry(textItems[4]!, `edited ${round}`));
    assert.equal((await readFile(join(root, textItems[4]!), "utf8")).trim(), `edited ${round}`);
    await time("rename todo", () => state().renameItem(todos[3]!, `renamed ${round}`));
    const bystander = state().itemsByPath[todos[7]!];
    assert.ok(bystander);
    await time("toggle todo complete", () => state().toggleTodo(todos[4]!));
    // A reload keeps the objects of items that did not change, so views do not redraw them.
    assert.equal(state().itemsByPath[todos[7]!], bystander);
    await state().setTodosCompleted([todos[4]!], false);
    await openAndRest("views/open-todos");
    await time("complete and refresh query", () => state().setTodosCompleted([todos[4]!], true));
    assert.equal(state().queriesByPath["views/open-todos"]!.items.some((item) => item.path === todos[4]), false);
    await openAndRest(bench);
    await time("schedule today", () => state().scheduleTodos([todos[5]!], "today"));
    await time("cut", () => state().cutRows([{ delete: textItems[5]! }]));
    const cutEntries = (state().clipboard?.entries ?? []).flatMap((entry) => entry.kind === "cut-entry" ? [entry] : []);
    await time("paste cut", () => state().pasteEntries({ directoryPath: `${bench}/other`, items: cutEntries, position: "end" }));
    await time("copy paste", () => state().pasteEntries({ directoryPath: `${bench}/other`, items: [{ kind: "entry", path: todos[6]!, paste: "copy" }], position: "end" }));
    await time("remove", () => state().removeEntries([textItems[6]!]));
    assert.equal(existsSync(join(root, textItems[6]!)), false);
    await time("list trash", () => state().loadTrash());
    await time("undo", () => state().undo());
    assert.equal(existsSync(join(root, textItems[6]!)), true);
    await time("redo", () => state().redo());
    assert.equal(existsSync(join(root, textItems[6]!)), false);
    await time("search", () => state().search("bench"));
    await time("jump search and open", async () => {
      await state().search("open-todos");
      const path = state().searchResults.find((path) => path === "views/open-todos");
      assert.ok(path);
      await state().open(path);
    });
    await openAndRest(bench);
    await time("create text item in large dir", () => state().createDirectoryTextEntry({ directoryPath: largeParent, text: `large text item ${round}`, position: "end" }));
    await time("quick note create and open", async () => {
      const item = await state().createItem({ parentPath: largeParent, name: `bench-${round}.md`, title: `bench-${round}.md`, type: "file", body: "", position: "end" });
      assert.ok(item);
      await state().open(item.path);
      assert.equal(state().contentByPath[item.path]?.body, "");
    });
    await time("cut large folder", () => state().cutRows([{ delete: "todo/areas/home" }]));
    assert.equal(existsSync(join(root, "todo/areas/home")), false);
    const cutFolder = (state().clipboard?.entries ?? []).flatMap((entry) => entry.kind === "cut-entry" ? [entry] : []);
    await time("paste large folder", () => state().pasteEntries({ directoryPath: "todo/areas", items: cutFolder, position: "end" }));
    assert.equal((await readdir(join(root, "todo/areas/home"))).filter((name) => name.startsWith("item-")).length, folderTodos);
  }

  const measurements = [];
  for (const [name, list] of timings) {
    if (only && !only.some((prefix) => name.startsWith(prefix))) continue;
    const sorted = [...list].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const slow = median > (BUDGETS[name] ?? INTERACTION_BUDGET_MS);
    if (slow) process.exitCode = 1;
    measurements.push({ name, samplesMs: list, medianMs: median, maxMs: sorted.at(-1)!, budgetMs: BUDGETS[name] ?? INTERACTION_BUDGET_MS });
    console.log(`${slow ? "SLOW" : "ok  "} ${name.padEnd(30)} median ${Math.round(median).toString().padStart(6)}ms  max ${Math.round(sorted.at(-1)!).toString().padStart(6)}ms`);
    if (slow && requests.get(name)?.length) console.log(`       ${requests.get(name)!.join(", ")}`);
  }
  for (const violation of violations) console.log(`critical path: ${violation}`);
  if (violations.size) process.exitCode = 1;
  if (record) {
    const at = new Date().toISOString();
    const directory = join(import.meta.dir, "../data/performance", hostname());
    await mkdir(directory, { recursive: true });
    const path = join(directory, `${at.replaceAll(":", "-")}.json`);
    await writeFile(path, `${JSON.stringify({ at, host: hostname(), bun: Bun.version, fixture: "synthetic-v2", todos: 2000, files: 1000, folderTodos, repetitions, measurements, violations: [...violations] }, null, 2)}\n`);
    console.log(`Performance history: ${path}`);
  }
} finally {
  await state().dispose().catch(() => undefined);
  await disposeOriClient(client).catch(() => undefined);
  await rm(runRoot, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
