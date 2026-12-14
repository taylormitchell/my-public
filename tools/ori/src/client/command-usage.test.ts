import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "../server/app";
import { COMMAND_USAGE_LOG, parseCommandUsage, summarizeCommandUsage } from "../shared/command-usage";
import { createEmbeddedOriClient, disposeOriClient } from "../sdk/runtime";
import { runAction, type ActionContext, type ActionTarget, type ClientUi } from "./actions";
import { createOriStore } from "./store";
import { commandTarget, createCommandUsageRecorder, startCommandUsage, type CommandUseSummary } from "./command-usage";
import type { OriItem } from "./types";

test("counts each command by surface, submenu, and target, and skips cursor moves", () => {
  const reports: CommandUseSummary[][] = [];
  const recorder = createCommandUsageRecorder(async (summaries) => { reports.push(summaries); });
  recorder.record({ command: "item.open", surface: "web.menu", target: "todo" });
  recorder.record({ command: "item.open", surface: "web.menu", target: "todo" });
  recorder.record({ command: "item.open", surface: "web.keys", target: "todo" });
  recorder.record({ command: "item.copy-rendered", surface: "web.menu", submenu: "Copy as", target: "folder" });
  recorder.record({ command: "selection.next", surface: "web.keys" });
  recorder.stop();
  expect(reports).toEqual([[
    { command: "item.open", surface: "web.menu", target: "todo", count: 2 },
    { command: "item.open", surface: "web.keys", target: "todo", count: 1 },
    { command: "item.copy-rendered", surface: "web.menu", submenu: "Copy as", target: "folder", count: 1 },
  ]]);
});

test("a command run through the registry is counted with its origin and the kind of target it acted on", async () => {
  const reports: CommandUseSummary[][] = [];
  const stop = startCommandUsage(async (summaries) => { reports.push(summaries); });
  const root = await mkdtemp(join(tmpdir(), "ori-command-usage-"));
  await mkdir(join(root, ".ori"), { recursive: true });
  await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
  const client = createEmbeddedOriClient(root);
  const store = createOriStore(client);
  await store.getState().hydrate();
  const ui = {
    platform: "web", input: () => "pointer", opensSessions: "app", shows: () => true, open() {}, picksRows: true, opensToSide: false, openToSide() {}, reachesLocalServers: false, editSource: null, editSettings: null, quit: null, insertItemLink: null,
    fieldDisclosure: () => null, clipboard: () => null, canStep: () => false,
  } as unknown as ClientUi;
  const context = (origin: ActionContext["origin"]): ActionContext => ({ store, targets: [], ui, origin });
  await runAction("help.open", context({ surface: "web.menu", submenu: "More" }));
  await runAction("help.open", context(undefined));
  await runAction("help.open", context({ surface: "web.command-search", target: "search-result" }));
  stop();
  await disposeOriClient(client);
  await rm(root, { recursive: true, force: true });
  expect(reports).toEqual([[
    { command: "help.open", surface: "web.menu", submenu: "More", count: 1 },
    { command: "help.open", surface: "web.command-search", target: "search-result", count: 1 },
  ]]);
});

test("names the kind of thing a command acted on", () => {
  const target = (type: string, rest: Partial<Extract<ActionTarget, { kind: "item" }>> = {}, entryKind = "file"): ActionTarget => ({
    kind: "item", key: "row", directoryPath: "notes", entryPath: "notes/x", item: { type, entryKind, path: "notes/x" } as OriItem, symlink: false, expandable: false, expanded: false, depth: 0, ...rest,
  });
  expect(commandTarget([])).toBeUndefined();
  expect(commandTarget([target("todo", {}, "directory")])).toBe("todo");
  expect(commandTarget([target("folder", {}, "directory")])).toBe("folder");
  expect(commandTarget([target("md")])).toBe("file");
  expect(commandTarget([target("link")])).toBe("link");
  expect(commandTarget([target("todo", { key: "header:notes/x" }, "directory")])).toBe("page:todo");
  expect(commandTarget([target("todo", { resultOf: "views/q" }, "directory")])).toBe("query-result:todo");
  expect(commandTarget([target("todo"), target("md")])).toBe("selection");
  expect(commandTarget([{ kind: "text-item", key: "t", directoryPath: "notes", entryPath: "notes/a", rawText: "# A", headingLevel: 1, collapsed: false, depth: 0 }])).toBe("heading");
});

test("the service appends reported counts to the workspace's command log, and readback totals them", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-command-usage-"));
  const application = createOriApplication({ root });
  try {
    const response = await application.app.request("/telemetry/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client: "web", summaries: [
        { command: "item.open", surface: "web.menu", target: "todo", count: 2 },
        { command: "item.open", surface: "web.keys", target: "todo", count: 3 },
      ] }),
    });
    expect(response.status).toBe(204);
    const lines = parseCommandUsage(`${await readFile(join(root, COMMAND_USAGE_LOG), "utf8")}not json\n`);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ client: "web", command: "item.open", surface: "web.menu", count: 2 });
    expect(summarizeCommandUsage(lines, ["command"])).toEqual([{ key: { command: "item.open" }, count: 5 }]);
    expect(summarizeCommandUsage(lines, ["surface"]).map((row) => row.key.surface)).toEqual(["web.keys", "web.menu"]);
    expect(parseCommandUsage(await readFile(join(root, COMMAND_USAGE_LOG), "utf8"), new Date(Date.now() + 60_000))).toEqual([]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
