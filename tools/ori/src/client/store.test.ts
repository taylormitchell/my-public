import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { createEmbeddedOriClient, disposeOriClient } from "../sdk/runtime";
import type { OriClient } from "../sdk/client";
import { createOriStore, type OriBlankTextItemReplacementChoice } from "./store";
import { WorkspaceMigrations } from "../server/migrations";
import { headingLinkUri } from "../server/link";

type TestStore = ReturnType<typeof createOriStore>;

async function cleanupWorkspace(root: string, client: OriClient | null, stores: TestStore[]): Promise<void> {
  try {
    await Promise.all(stores.map(async (store) => {
      try {
        await store.getState().flushDisclosure();
      } finally {
        await store.getState().dispose();
      }
    }));
  } finally {
    try {
      if (client) await disposeOriClient(client);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

test("creates explicitly named OpenCode links without converting them to Markdown", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-file-name-"));
  const parentPath = "journals/now";
  const name = "ses_example.uri";
  const body = "opencode://session/ses_example\n";
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, parentPath), { recursive: true });
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();

    const item = await store.getState().createItem({
      parentPath,
      title: name,
      name,
      type: "file",
      body,
      position: "end",
    });

    expect(item?.path).toBe(`${parentPath}/${name}`);
    expect(item?.type).toBe("link");
    expect(item?.link?.target).toBeNull();
    expect(await readFile(join(root, parentPath, name), "utf8")).toBe(body);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("saves text item text against its captured version and preserves the draft on conflict", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-text-item-version-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const path = await store.getState().createDirectoryTextEntry({
      directoryPath: "",
      text: "base",
      position: "end",
    });
    expect(path).not.toBeNull();
    if (!path) return;
    const version = await store.getState().readTextVersion(path);
    expect(version?.contentHash).not.toBeNull();
    if (!version?.contentHash) return;

    await writeFile(join(root, path), "changed elsewhere\n");
    const result = await store.getState().saveText({
      path,
      body: "my draft",
      expectedHash: version.contentHash,
      kind: "text-item",
    });

    expect(result).toMatchObject({ ok: false, path, kind: "conflict" });
    expect((await client.ori.fs.read({ path }, { throwOnError: true })).content).toBe("changed elsewhere\n");
    expect(store.getState().lastSaveOutcome).toEqual(result);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("accepts summary-only comments and rejects an empty summary and body", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-comment-summary-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const todo = await store.getState().createItem({
      parentPath: "",
      title: "Comment target",
      type: "todo",
      position: "end",
    });
    expect(todo).not.toBeNull();
    if (!todo) return;

    expect(await store.getState().addComment({ path: todo.path, body: "  ", summary: "  Summary only  " })).toMatchObject({ summary: "Summary only", body: "" });
    expect((await store.getState().loadComments(todo.path))?.entries).toMatchObject([
      { summary: "Summary only", body: "" },
    ]);
    // Below schema 3 a comment is still written to log/ and nothing gains an `.ori/` folder.
    expect(store.getState().commentsByPath[todo.path]?.entries[0]?.path).toStartWith(`${todo.path}/log/`);
    expect(await readFile(join(root, todo.path, ".ori.json"), "utf8")).toContain('"type": "todo"');
    await expect(readFile(join(root, todo.path, ".ori", "meta.json"))).rejects.toThrow();
    expect(await store.getState().addComment({ path: todo.path, body: " \n", summary: "\t " })).toBeNull();
    expect(store.getState().error).toBe("A comment needs a summary or a body");
    expect((await store.getState().loadComments(todo.path))?.total).toBe(1);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("at schema 3, metadata and comments use .ori/, reads take both formats, and comments undo, query, and follow renames", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-comments-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];
  const exists = (path: string) => stat(join(root, path)).then(() => true, () => false);

  try {
    await mkdir(join(root, ".ori"));
    await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 4 }));
    expect(await new WorkspaceMigrations(root).status()).toEqual({ schemaVersion: 4, currentVersion: 4, pending: [] });
    await mkdir(join(root, "old", "log"), { recursive: true });
    await writeFile(join(root, "old/.ori.json"), `${JSON.stringify({ type: "todo", id: "old-todo", title: "Old", status: "ready" }, null, 2)}\n`);
    await writeFile(join(root, "old/log/2026-01-02T03-04-05Z.md"), "Legacy *note*\n");
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();

    const plan = await store.getState().createItem({ parentPath: "", title: "Plan", type: "todo", position: "end" });
    if (!plan) throw new Error(store.getState().error ?? "Plan was not created");
    expect(await exists("plan/.ori/meta.json")).toBe(true);
    expect(await exists("plan/.ori.json")).toBe(false);
    const notes = await store.getState().createItem({ parentPath: plan.path, title: "notes.md", type: "md", position: "end" });
    if (!notes) throw new Error(store.getState().error ?? "Notes were not created");
    expect(JSON.parse(await readFile(join(root, "plan/.ori/meta.json"), "utf8")).order).toEqual(["notes.md"]);

    const comment = await store.getState().addComment({ path: plan.path, summary: "Decided", body: "Use the *short* route.", tag: "decision", about: "notes.md" });
    if (!comment) throw new Error(store.getState().error ?? "Comment was not added");
    expect(comment).toMatchObject({ directoryPath: "plan", summary: "Decided", title: "Decided", tag: "decision", about: "notes.md", body: "Use the *short* route." });
    expect(comment.path).toStartWith("plan/.ori/comments/");
    expect(await store.getState().addComment({ path: plan.path, body: "x", about: "missing.md" })).toBeNull();
    expect(store.getState().commentsByPath.plan).toMatchObject({ total: 1, limit: 3, entries: [{ path: comment.path }] });
    expect((await client.ori.list({ path: plan.path }, { throwOnError: true })).entries.map((entry) => entry.name)).toEqual(["notes.md"]);

    const activity = await client.ori.get({ path: plan.path }, { throwOnError: true });
    expect(activity.latestComment).toMatchObject({ title: "Decided", createdAt: comment.createdAt });
    expect(activity.activityAt! >= comment.createdAt!).toBe(true);

    const evaluate = async (expression: string) =>
      (await client!.ori.query.evaluate({ expression }, { throwOnError: true })).items.map((item: { path: string }) => item.path).sort();
    const legacy = "old/log/2026-01-02T03-04-05Z.md";
    expect(await evaluate("type:comment")).toEqual([legacy, comment.path]);
    expect(await evaluate("type:comment tag:decision path:plan about:notes.md")).toEqual([comment.path]);
    expect(await evaluate("type:comment path:old")).toEqual([legacy]);
    expect((await evaluate("")).some((path) => path.includes("/.ori/") || path.includes("/log/"))).toBe(false);

    expect(await store.getState().updateComment({ path: comment.path, summary: "Decided again", body: "Changed." })).toMatchObject({ title: "Decided again", body: "Changed.", tag: "decision" });
    await store.getState().undo();
    expect((await client.ori.comments.get({ path: comment.path }, { throwOnError: true }))).toMatchObject({ summary: "Decided", body: "Use the *short* route." });
    expect(store.getState().commentsByPath.plan?.entries[0]?.summary).toBe("Decided");

    const renamed = await store.getState().renameItem(notes.path, "ideas.md", "name");
    expect(renamed?.path).toBe("plan/ideas.md");
    expect((await client.ori.comments.get({ path: comment.path }, { throwOnError: true })).about).toBe("ideas.md");
    await store.getState().undo();
    expect((await client.ori.comments.get({ path: comment.path }, { throwOnError: true })).about).toBe("notes.md");

    const link = await store.getState().createItem({ parentPath: "", title: "decision.uri", type: "file", body: `${headingLinkUri({ directoryPath: "plan", entryPath: comment.path })}\n`, position: "end" });
    expect(link?.link?.target).toMatchObject({ kind: "ori-heading", directoryPath: "plan", entryPath: comment.path });
    expect((await client.ori.list({ path: "" }, { throwOnError: true })).entries.find((entry) => entry.name === "decision.uri")?.title).toBe("Decided");
    await store.getState().createItem({ parentPath: "", title: "decision-link", type: "symlink", targetPath: comment.path, position: "end" });
    expect((await client.ori.list({ path: "" }, { throwOnError: true })).entries.find((entry) => entry.name === "decision-link")?.target).toMatchObject({ type: "comment", title: "Decided" });
    await store.getState().undo();
    expect((await store.getState().renameItem(plan.path, "plan-b", "name"))?.path).toBe("plan-b");
    const movedComment = comment.path.replace(/^plan\//, "plan-b/");
    expect(await readFile(join(root, "decision.uri"), "utf8")).toBe(`${headingLinkUri({ directoryPath: "plan-b", entryPath: movedComment })}\n`);
    await store.getState().undo();
    await store.getState().undo();
    expect(await exists("decision.uri")).toBe(false);

    await store.getState().undo();
    expect(await store.getState().loadComments("plan")).toMatchObject({ total: 0, entries: [] });
    expect(await exists(comment.path)).toBe(false);

    expect((await store.getState().loadComments("old"))?.entries).toMatchObject([
      { path: legacy, createdAt: "2026-01-02T03:04:05.000Z", title: "Legacy note", summary: null, author: null },
    ]);
    expect(await store.getState().setTodoDescription("old", "Converted on write")).toBe(true);
    expect(await exists("old/.ori.json")).toBe(false);
    expect(JSON.parse(await readFile(join(root, "old/.ori/meta.json"), "utf8"))).toMatchObject({ id: "old-todo", description: "Converted on write" });
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("captures response-correlated history, serializes concurrent writes, and drops an abandoned redo branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-history-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();

    const paths = await Promise.all([
      store.getState().createDirectoryTextEntry({ directoryPath: "", text: "first", position: "end" }),
      store.getState().createDirectoryTextEntry({ directoryPath: "", text: "second", position: "end" }),
    ]);
    expect(paths.every((path) => path !== null)).toBe(true);
    expect(store.getState().undoSteps.map((step) => step.label)).toEqual(["Create first", "Create second"]);

    await store.getState().undo();
    expect(store.getState().redoSteps.map((step) => step.label)).toEqual(["Create second"]);
    expect(paths[0] && await client.ori.fs.read({ path: paths[0] }, { throwOnError: false })).toMatchObject({ content: "first\n" });
    expect(paths[1] && await client.ori.fs.read({ path: paths[1] }, { throwOnError: false })).toBeUndefined();

    const replacement = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "replacement", position: "end" });
    expect(replacement).not.toBeNull();
    expect(store.getState().redoSteps).toEqual([]);
    await store.getState().redo();
    expect(store.getState().status).toBe("Nothing to redo");
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("schedules selected todos as one receipt and undo restores every schedule", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-schedule-many-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const first = await store.getState().createItem({ parentPath: "", title: "First", type: "todo", position: "end" });
    const second = await store.getState().createItem({ parentPath: "", title: "Second", type: "todo", position: "end" });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) return;
    const before = store.getState().undoSteps.length;

    const result = await store.getState().scheduleTodos([first.path, second.path], "today");
    expect(result?.results).toHaveLength(2);
    expect(result?.failures).toEqual([]);
    expect(result?.results.every((entry) => typeof entry.todo.schedule?.by === "string")).toBe(true);
    expect(store.getState().undoSteps).toHaveLength(before + 1);
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Schedule todos today");

    await store.getState().undo();
    expect((await store.getState().getTodo(first.path))?.schedule).toBeNull();
    expect((await store.getState().getTodo(second.path))?.schedule).toBeNull();
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("pastes selected cut entries in order and preserves their todo identities as one receipt", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-cut-many-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "destination"), { recursive: true });
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const first = await store.getState().createItem({ parentPath: "", title: "First cut", type: "todo", position: "end" });
    const second = await store.getState().createItem({ parentPath: "", title: "Second cut", type: "todo", position: "end" });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) return;
    const firstId = (await client.ori.todo.get({ path: first.path }, { throwOnError: true })).id;
    const secondId = (await client.ori.todo.get({ path: second.path }, { throwOnError: true })).id;
    await store.getState().cutRows([{ delete: first.path }, { delete: second.path }]);
    const cutEntries = store.getState().clipboard?.entries.filter(
      (entry) => entry.kind === "cut-entry",
    );
    expect(cutEntries).toHaveLength(2);
    if (!cutEntries || cutEntries.length !== 2) return;
    const entries = cutEntries.flatMap((entry) =>
      entry.kind === "cut-entry" && entry.recordId ? [{ id: entry.recordId }] : [],
    );
    expect(entries).toHaveLength(2);
    if (entries.length !== 2) return;
    const beforePaste = store.getState().undoSteps.length;

    const result = await store.getState().pasteCutEntries({
      entries: [...entries, { id: "00000000-0000-4000-8000-000000000001", currentPath: "missing/cut-entry" }],
      placement: { parentPath: "destination" },
    });
    expect(result?.failures).toHaveLength(1);
    expect(result?.results.map((entry) => entry.path)).toEqual(["destination/first-cut", "destination/second-cut"]);
    expect(store.getState().undoSteps).toHaveLength(beforePaste + 1);
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Paste cut entries");
    expect((await client.ori.todo.get({ path: result!.results[0]!.path }, { throwOnError: true })).id).toBe(firstId);
    expect((await client.ori.todo.get({ path: result!.results[1]!.path }, { throwOnError: true })).id).toBe(secondId);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("clears query manual order as one undoable order mutation", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-clear-query-order-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const first = await store.getState().createItem({ parentPath: "", title: "Order first", type: "todo", position: "end" });
    const second = await store.getState().createItem({ parentPath: "", title: "Order second", type: "todo", position: "end" });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) return;
    await store.getState().createQuery("Manual order", "type:todo");
    const queryPath = store.getState().currentPath;
    const beforeOrder = await client.ori.query.get({ path: queryPath }, { throwOnError: true });
    const resultPaths = beforeOrder.items.map((item) => item.path);
    expect(resultPaths).toHaveLength(2);

    expect(await store.getState().reorderEntries({
      hostKind: "query",
      hostPath: queryPath,
      paths: [resultPaths[1]!],
      relativeTo: resultPaths[0],
      position: "above",
    })).toBe(true);
    expect(Array.isArray((await client.ori.query.get({ path: queryPath }, { throwOnError: true })).query.frontmatter.order)).toBe(true);

    expect(await store.getState().clearQueryManualOrder(queryPath)).toBe(true);
    expect((await client.ori.query.get({ path: queryPath }, { throwOnError: true })).query.frontmatter.order).toEqual([]);
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Clear query order");
    await store.getState().undo();
    expect(Array.isArray((await client.ori.query.get({ path: queryPath }, { throwOnError: true })).query.frontmatter.order)).toBe(true);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("batch pastes heading links with one history receipt and undoes them together", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-heading-link-paste-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "destination"), { recursive: true });
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const first = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "# First heading", position: "end" });
    const second = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "## Second heading", position: "end" });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) return;
    const items = [
      { kind: "heading-link" as const, directoryPath: "", entryPath: first, text: "First heading" },
      { kind: "heading-link" as const, directoryPath: "", entryPath: second, text: "Second heading" },
    ];

    const pastedPaths = await store.getState().pasteEntries({ directoryPath: "destination", items, position: "end" });
    expect(pastedPaths).toHaveLength(2);
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Paste entries");
    for (const path of pastedPaths ?? []) {
      expect((await client.ori.get({ path }, { throwOnError: true })).link?.target?.kind).toBe("ori-heading");
    }
    await store.getState().undo();
    for (const path of pastedPaths ?? []) {
      expect(await client.ori.get({ path }, { throwOnError: false })).toBeUndefined();
    }
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("shift-many keeps changed text items grouped and reports stale versions", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-shift-many-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const changed = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "Shift me", position: "end" });
    const stale = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "Changed elsewhere", position: "end" });
    expect(changed).not.toBeNull();
    expect(stale).not.toBeNull();
    if (!changed || !stale) return;
    const changedVersion = await store.getState().readTextVersion(changed);
    const staleVersion = await store.getState().readTextVersion(stale);
    expect(changedVersion?.contentHash).toBeString();
    expect(staleVersion?.contentHash).toBeString();
    if (!changedVersion?.contentHash || !staleVersion?.contentHash) return;
    await writeFile(join(root, stale), "Changed outside Ori\n");
    const before = store.getState().undoSteps.length;

    const result = await store.getState().shiftTextItems([
      { path: changed, expectedHash: changedVersion.contentHash },
      { path: stale, expectedHash: staleVersion.contentHash },
    ], "indent");
    expect(result?.changedPaths).toEqual([changed]);
    expect(result?.failures).toEqual([{ path: stale, error: "Text item changed elsewhere" }]);
    expect(store.getState().undoSteps).toHaveLength(before + 1);
    await store.getState().undo();
    expect(await readFile(join(root, changed), "utf8")).toBe("Shift me\n");
    expect(await readFile(join(root, stale), "utf8")).toBe("Changed outside Ori\n");
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("convert-many preserves blank text items and undoes converted identities together", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-convert-many-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const textItem = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "[x] Ship release", position: "end" });
    const blank = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "", position: "end" });
    expect(textItem).not.toBeNull();
    expect(blank).not.toBeNull();
    if (!textItem || !blank) return;
    const textItemVersion = await store.getState().readTextVersion(textItem);
    const blankVersion = await store.getState().readTextVersion(blank);
    expect(textItemVersion?.contentHash).toBeString();
    expect(blankVersion?.contentHash).toBeString();
    if (!textItemVersion?.contentHash || !blankVersion?.contentHash) return;

    const result = await store.getState().convertTextItemsToTodos([
      { path: textItem, expectedHash: textItemVersion.contentHash },
      { path: blank, expectedHash: blankVersion.contentHash },
    ]);
    expect(result?.converted).toHaveLength(1);
    expect(result?.converted[0]?.path).toBe(textItem);
    expect(result?.skippedPaths).toEqual([blank]);
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Convert text items to todos");
    const todoPath = result!.converted[0]!.todoPath;
    expect((await client.ori.todo.get({ path: todoPath }, { throwOnError: true })).status).toBe("done");
    await store.getState().undo();
    expect(await readFile(join(root, textItem), "utf8")).toBe("[x] Ship release\n");
    expect(await readFile(join(root, blank), "utf8")).toBe("\n");
    expect(await client.ori.get({ path: todoPath }, { throwOnError: false })).toBeUndefined();
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("replaces a blank text item as one undoable entry and cut-pastes by recorded identity", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-composite-history-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "destination"), { recursive: true });
    await mkdir(join(root, "source"), { recursive: true });
    await writeFile(join(root, "source", "item.txt"), "source body");
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const blankPath = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "", position: "end" });
    expect(blankPath).not.toBeNull();
    if (!blankPath) return;
    const version = await store.getState().readTextVersion(blankPath);
    expect(version?.contentHash).not.toBeNull();
    if (!version?.contentHash) return;
    const replacement = await store.getState().replaceBlankTextItem({
      path: blankPath,
      baseVersion: version.contentHash,
      directoryPath: "",
      type: "folder",
      name: "Replacement",
    });
    expect(replacement?.type).toBe("folder");
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Replace blank text item");
    await store.getState().undo();
    expect((await readFile(join(root, blankPath), "utf8"))).toBe("\n");
    expect(await client.ori.get({ path: replacement!.path }, { throwOnError: false })).toBeUndefined();

    const todo = await store.getState().createItem({ parentPath: "", title: "Cut identity", type: "todo", position: "end" });
    expect(todo).not.toBeNull();
    if (!todo) return;
    const todoBefore = await client.ori.todo.get({ path: todo.path }, { throwOnError: true });
    const cut = await store.getState().cutRows([{ delete: todo.path }]);
    expect(cut?.records?.[0]?.id).toBeString();
    const clipEntry = store.getState().clipboard?.entries[0];
    expect(clipEntry?.kind).toBe("cut-entry");
    if (clipEntry?.kind !== "cut-entry" || !clipEntry.recordId) return;
    const pasted = await store.getState().pasteCutEntry({
      id: clipEntry.recordId,
      placement: { parentPath: "destination" },
    });
    expect(pasted?.mode).toBe("moved");
    const todoAfter = await client.ori.todo.get({ path: pasted!.path }, { throwOnError: true });
    expect(todoAfter.id).toBe(todoBefore.id);

    const moved = await store.getState().moveAndLeaveLinks({ paths: ["source/item.txt"], parentPath: "destination" });
    expect(moved?.[0]?.item.path).toBe("destination/item.txt");
    expect(store.getState().undoSteps.at(-1)?.label).toBe("Move and leave links");
    expect((await client.ori.get({ path: "source/item.txt" }, { throwOnError: true })).entryKind).toBe("symlink");
    await store.getState().undo();
    expect(await readFile(join(root, "source", "item.txt"), "utf8")).toBe("source body");

    const trashPath = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "Trash preview", position: "end" });
    expect(trashPath).not.toBeNull();
    if (!trashPath) return;
    const removed = await store.getState().removeEntries([trashPath]);
    const recordId = removed?.records?.[0]?.id;
    expect(recordId).toBeString();
    if (!recordId) return;
    expect((await store.getState().loadTrash())?.entries.some((entry) => entry.id === recordId)).toBe(true);
    expect(await store.getState().previewTrash(recordId)).toMatchObject({ kind: "text", text: "Trash preview\n" });
    expect((await store.getState().restoreTrash([recordId]))?.results[0]?.path).toBe(trashPath);
    expect(await readFile(join(root, trashPath), "utf8")).toBe("Trash preview\n");

    const removedAgain = await store.getState().removeEntries([trashPath]);
    const permanentId = removedAgain?.records?.[0]?.id;
    expect(permanentId).toBeString();
    if (!permanentId) return;
    const historyLength = store.getState().undoSteps.length;
    expect((await store.getState().deleteTrashPermanently([permanentId]))?.results[0]?.id).toBe(permanentId);
    expect(store.getState().undoSteps).toHaveLength(historyLength);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("blank-text-item replacement maps every supported type to the service request union", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-replace-types-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    client = createEmbeddedOriClient(root);
    await client.ori.settings.update({ patch: { opencodeServers: ["local"] } }, { throwOnError: true });
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    const target = await store.getState().createItem({
      parentPath: "",
      title: "Link target",
      name: "target.txt",
      type: "file",
      body: "target",
      position: "end",
    });
    expect(target?.path).toBe("target.txt");
    if (!target) return;

    const variants: OriBlankTextItemReplacementChoice[] = [
      { type: "todo", title: "Replacement todo" },
      { type: "folder", name: "folder-exact" },
      { type: "file", name: "replacement.txt" },
      { type: "md", name: "replacement.md" },
      { type: "query", title: "Replacement query" },
      { type: "symlink", targetPath: target.path },
      { type: "provider-link", title: "Replacement session", uri: "opencode://session/ses_example" },
    ];
    for (const variant of variants) {
      const textItemPath = await store.getState().createDirectoryTextEntry({ directoryPath: "", text: "", position: "end" });
      expect(textItemPath).not.toBeNull();
      if (!textItemPath) return;
      const content = await store.getState().readTextVersion(textItemPath);
      expect(content?.contentHash).toBeString();
      if (!content?.contentHash) return;

      const item = await store.getState().replaceBlankTextItem({
        ...variant,
        path: textItemPath,
        baseVersion: content.contentHash,
        directoryPath: "",
      });
      expect(item).not.toBeNull();
      if (!item) return;
      if (variant.type === "todo") expect(item.type).toBe(variant.type);
      if (variant.type === "query") expect(item).toMatchObject({ type: "folder", path: "Replacement query", frontmatter: { query: "" } });
      if (variant.type === "folder") expect(item.path).toBe("folder-exact");
      if (variant.type === "file" || variant.type === "md") expect(item.path).toBe(variant.name);
      if (variant.type === "symlink") expect(item.targetPath).toBe(target.path);
      if (variant.type === "provider-link") expect(item.link?.uri).toBe("opencode://session/ses_example");
    }
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("persists shared disclosure and writes workspace settings through the service", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-shared-state-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "notes"), { recursive: true });
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    await store.getState().toggleExpand("directory::entry:notes", "notes");
    await store.getState().flushDisclosure();

    const second = createOriStore(client);
    stores.push(second);
    await second.getState().hydrate();
    expect(second.getState().expandedRows["directory::entry:notes"]).toBe("notes");

    const current = second.getState().config;
    expect(current).not.toBeNull();
    if (!current) return;
    expect(await second.getState().saveSettings(
      { notesParent: "notes" },
      { notesParent: current.notesParent },
    )).toBe(true);
    expect(second.getState().config?.notesParent).toBe("notes");

    second.getState().protectInteraction("editor", ["directory:notes:entry:notes/child.md"]);
    await client.ori.viewState.update({
      entries: [{ hostKind: "directory", hostPath: "", path: "notes", expanded: false }],
    }, { throwOnError: true });
    await second.getState().reloadSharedDisclosure();
    expect(second.getState().expandedRows["directory::entry:notes"]).toBe("notes");
    second.getState().releaseInteraction("editor");
    expect(second.getState().expandedRows["directory::entry:notes"]).toBeUndefined();
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("restores shared expansions of symlinks by loading their targets", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-symlink-expansion-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "main/project"), { recursive: true });
    await mkdir(join(root, "today"), { recursive: true });
    await writeFile(join(root, "main/project/child.md"), "child\n");
    await symlink("../main/project", join(root, "today/project"));
    await symlink("../main/missing", join(root, "today/gone"));
    client = createEmbeddedOriClient(root);
    await client.ori.viewState.update({
      entries: [
        { hostKind: "directory", hostPath: "today", path: "today/project", expanded: true },
        { hostKind: "directory", hostPath: "today", path: "today/gone", expanded: true },
      ],
    }, { throwOnError: true });

    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate({ path: "today", explicit: true });
    for (let attempt = 0; attempt < 200 && !store.getState().directoriesByPath["main/project"]; attempt++) {
      await Bun.sleep(10);
    }

    expect(store.getState().directoriesByPath["main/project"]?.entries.map((entry) => entry.path)).toEqual(["main/project/child.md"]);
    expect(store.getState().expandedRows["directory:today:entry:today/project"]).toBe("main/project");
    expect(store.getState().expansionErrors).toEqual({});
    expect(store.getState().error).toBeNull();

    await store.getState().reloadCurrentView();
    expect(store.getState().expansionErrors).toEqual({});
    expect(store.getState().error).toBeNull();
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("keeps a failed expansion on its row instead of raising a view-wide error", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-expansion-failure-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "notes"), { recursive: true });
    client = createEmbeddedOriClient(root);
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    await rm(join(root, "notes"), { recursive: true });

    await store.getState().toggleExpand("directory::entry:notes", "notes");

    expect(store.getState().expandedRows["directory::entry:notes"]).toBe("notes");
    expect(store.getState().expansionErrors.notes).toBeString();
    expect(store.getState().error).toBeNull();

    await mkdir(join(root, "notes"), { recursive: true });
    await store.getState().retryExpansion("notes");
    expect(store.getState().expansionErrors).toEqual({});
    expect(store.getState().directoriesByPath.notes).toBeDefined();
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("remaps interaction, clipboard, route, and destination state after an owned path change", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-remap-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "notes"), { recursive: true });
    client = createEmbeddedOriClient(root);
    await client.ori.settings.update({ patch: { notesParent: "notes" } }, { throwOnError: true });
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate({ path: "notes", explicit: true });
    const rowKey = "directory:notes:entry:notes/item.md";
    store.getState().setRowSelection({ kind: "directory", path: "notes" }, [rowKey], rowKey);
    store.getState().captureTargets("chooser", [{ path: "notes/item.md", entryKind: "file", type: "md" }]);
    store.getState().setClipboard({ entries: [{ kind: "entry", path: "notes/item.md", paste: "copy" }] });
    store.getState().confirmRemoval(rowKey, "Remove item.md?");
    store.getState().remapClientPaths("notes", "journal");

    expect(store.getState().currentPath).toBe("journal");
    expect(store.getState().routeLevels.at(-1)?.path).toBe("journal");
    expect(store.getState().config?.notesParent).toBe("journal");
    expect(store.getState().selectionHost?.path).toBe("journal");
    expect(store.getState().selectionRowKeys).toEqual(["directory:journal:entry:journal/item.md"]);
    expect(store.getState().pendingRemovalKey).toBe("directory:journal:entry:journal/item.md");
    expect(store.getState().capturedTargets.chooser?.[0]?.path).toBe("journal/item.md");
    expect(store.getState().clipboard).toEqual({ entries: [{ kind: "entry", path: "journal/item.md", paste: "copy" }] });
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("loads physical query-directory contents alongside its results", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-query-contents-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "views"), { recursive: true });
    client = createEmbeddedOriClient(root);
    const query = await client.ori.query.create({
      parentPath: "views",
      title: "Due today",
      fields: { query: "type:todo" },
      position: "end",
    }, { throwOnError: true });
    await client.ori.file.create({
      parentPath: query.path,
      name: "README.md",
      body: "Physical query notes",
      position: "end",
    }, { throwOnError: true });

    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate({ path: "views", explicit: true });
    await store.getState().toggleExpand(`directory:views:entry:${query.path}`, query.path);
    expect(store.getState().directoriesByPath[query.path]?.entries.map((entry) => entry.name)).toEqual(["README.md"]);
    expect(store.getState().queriesByPath[query.path]?.items).toEqual([]);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("a todo made in a view is filled, becomes a result in the Todos destination, and one Undo removes it", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-view-fill-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, ".ori"), { recursive: true });
    await writeFile(join(root, ".ori/settings.json"), JSON.stringify({ todoParent: "todo/inbox", viewParent: "views" }));
    client = createEmbeddedOriClient(root);
    const query = await client.ori.query.create({ parentPath: "views", title: "Due today", fields: { query: "type:todo due<=today" }, position: "end" }, { throwOnError: true });
    const agents = await client.ori.query.create({ parentPath: "views", title: "Agents", fields: { query: "type:todo assigned:true" }, position: "end" }, { throwOnError: true });

    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    await store.getState().open(query.path);

    const todo = await store.getState().createItem({ parentPath: query.path, title: "Pay rent", type: "todo", position: "end" });
    expect(todo?.path).toBe("todo/inbox/pay-rent");
    expect(todo?.frontmatter.schedule).toMatchObject({ by: expect.any(String) });
    expect(store.getState().queriesByPath[query.path]?.items.map((item) => item.path)).toEqual(["todo/inbox/pay-rent"]);

    await store.getState().open(agents.path);
    const unmatched = await store.getState().createItem({ parentPath: agents.path, title: "Chase Sam", type: "todo", position: "end" });
    expect(unmatched?.path).toBe("views/Agents/chase-sam");

    await store.getState().undo();
    expect(await client.ori.get({ path: unmatched!.path }, { throwOnError: false })).toBeUndefined();
    await store.getState().undo();
    expect(await client.ori.get({ path: todo!.path }, { throwOnError: false })).toBeUndefined();
    expect(store.getState().undoSteps).toEqual([]);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});

test("a favourite removed while a config read is out stays removed", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-store-favourites-"));
  let client: OriClient | null = null;
  const stores: TestStore[] = [];

  try {
    await mkdir(join(root, "first"), { recursive: true });
    await mkdir(join(root, "second"), { recursive: true });
    client = createEmbeddedOriClient(root);
    await client.ori.settings.update({ patch: { favourites: ["first", "second"] }, expected: { favourites: [] } });
    const store = createOriStore(client);
    stores.push(store);
    await store.getState().hydrate();
    expect(store.getState().config?.favourites).toEqual(["first", "second"]);

    const read = client.ori.config.get.bind(client.ori.config);
    let answer = (): void => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    client.ori.config.get = (async (...args: Parameters<typeof read>) => {
      const config = await read(...args);
      await held;
      return config;
    }) as typeof read;
    const reading = store.getState().reloadVisibility();
    const removed = store.getState().saveFavourites(["first"]);
    const seen: string[][] = [store.getState().config?.favourites ?? []];
    store.subscribe((state) => { if (state.config) seen.push(state.config.favourites); });
    answer();
    await Promise.all([reading, removed]);

    expect(seen.filter((favourites) => favourites.includes("second")).length).toBe(0);
    expect(store.getState().config?.favourites).toEqual(["first"]);
  } finally {
    await cleanupWorkspace(root, client, stores);
  }
});
