import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication, createOriDependencies } from "./app";
import { OriTodoStartAgentResultSchema } from "./contracts";
import { evaluateQuery } from "./engine-test";
import { normalizeIdentity } from "./todo-metadata";
import { openCodeSessionUri } from "./link";
import type { OpenCodeConnection } from "../plugins/opencode/session";
import { createOpenCodePlugin } from "../plugins/opencode";

/** An OpenCode server that starts sessions as `ses_started`, answers for `ses_linked` and `ses_other`, and records what it is sent. */
function fakeOpenCode(record: { prompts: string[]; messages: Array<{ sessionId: string; text: string }> }) {
  const connection = {
    id: "my-pc",
    url: "http://my-pc.test",
    async get(id: string) { return { id, title: id, directory: "/repo", time: { created: 1, updated: 2 } }; },
    async statuses() { return {}; },
    async pending() { return { permissions: [], questions: [], unavailableSessions: [] }; },
    async shells() { return new Map<string, string>(); },
    async activity() { return null; },
    async agents() { return ["build"]; },
    async start({ prompt }: { prompt: string }) { record.prompts.push(prompt); return "ses_started"; },
    async send(sessionId: string, text: string) { record.messages.push({ sessionId, text }); },
  } as unknown as OpenCodeConnection;
  return createOpenCodePlugin(async () => connection);
}
const SETTINGS = JSON.stringify({ integrations: { opencode: { servers: ["my-pc"], connections: { "my-pc": { url: "http://my-pc.test", directory: "/repo" } } } } });

test("assigns an agent, attributes progress, reassigns, and clears on recurring completion", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-assignment-"));
  const deps = createOriDependencies({ root });
  const a = "opencode://session/ses_aaaaaaaaaaaa";
  const b = "opencode://session/ses_bbbbbbbbbbbb";
  try {
    const todo = await deps.mutations.create({ parentPath: "", title: "Task", type: "todo" });
    expect(await evaluateQuery(deps, "type:todo owned:false")).toHaveLength(1);
    await deps.mutations.updateTodo(todo.path, { owner: "nightly-checks" });
    expect((await deps.repository.getItem(todo.path))?.owner).toBe("nightly-checks");
    expect(await evaluateQuery(deps, "type:todo owner:nightly-checks owned:true")).toHaveLength(1);
    expect(await evaluateQuery(deps, "type:todo -owned:true")).toHaveLength(0);
    await deps.mutations.updateTodo(todo.path, { assignee: a });
    await deps.mutations.updateTodo(todo.path, { assignee: a });
    expect((await deps.repository.getItem(todo.path))?.assignee?.uri).toBe(a);
    expect(await evaluateQuery(deps, "type:todo assigned:true")).toHaveLength(1);
    expect(await evaluateQuery(deps, `type:todo assignee:${a}`)).toHaveLength(1);
    const assigned = await deps.repository.comments(todo.path).then((page) => page.entries);
    expect(assigned).toHaveLength(1);
    expect(assigned[0]?.author).toBeNull();
    expect(assigned[0]?.body).toContain(a);
    await deps.mutations.appendTodoLog({ path: todo.path, summary: "Progress", body: "Checked it", author: a });
    await deps.mutations.updateTodo(todo.path, { assignee: b });
    expect((await deps.repository.comments(todo.path).then((page) => page.entries)).find((log) => log.summary === "Progress")?.author).toBe(a);
    await deps.mutations.updateTodo(todo.path, { schedule: { from: "2026-10-06", by: "2026-10-06", repeat: "daily" } });
    const [completed] = await deps.mutations.completeTodos({ paths: [todo.path], completed: true, asOf: "2026-10-06" });
    expect(completed?.advanced).toBe(true);
    expect(completed?.item.assignee).toBeNull();
    expect(completed?.item.owner).toBe("nightly-checks");
    await deps.mutations.updateTodo(todo.path, { owner: null });
    expect(await evaluateQuery(deps, "type:todo owned:false")).toHaveLength(1);
    expect(await evaluateQuery(deps, "type:todo assigned:true")).toHaveLength(0);
    expect(JSON.parse(await readFile(join(root, todo.path, ".ori.json"), "utf8")).assignee).toBeUndefined();
    await expect(deps.mutations.updateTodo(todo.path, { assignee: "big" })).rejects.toThrow("Invalid agent identity URI");
  } finally {
    deps.dispose?.();
    await rm(root, { recursive: true });
  }
});

test("completing or closing a todo keeps its assignee and clears its review ask", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-assignment-kept-"));
  const deps = createOriDependencies({ root });
  const a = "opencode://session/ses_aaaaaaaaaaaa";
  try {
    const done = await deps.mutations.create({ parentPath: "", title: "Done by an agent", type: "todo" });
    const statusDone = await deps.mutations.create({ parentPath: "", title: "Set done by an agent", type: "todo" });
    const closed = await deps.mutations.create({ parentPath: "", title: "Closed by an agent", type: "todo" });
    for (const todo of [done, statusDone, closed]) await deps.mutations.updateTodo(todo.path, { assignee: a, review: { ask: "Approve it" } });

    const [completed] = await deps.mutations.completeTodos({ paths: [done.path], completed: true });
    expect(completed?.item.assignee?.uri).toBe(a);
    expect(completed?.item.frontmatter.review).toBeUndefined();
    for (const [todo, status] of [[statusDone, "done"], [closed, "closed"]] as const) {
      const ended = await deps.mutations.updateTodo(todo.path, { status });
      expect(ended.frontmatter.status).toBe(status);
      expect(ended.assignee?.uri).toBe(a);
      expect(ended.frontmatter.review).toBeUndefined();
    }
    for (const todo of [done, statusDone, closed]) {
      expect((await deps.repository.comments(todo.path).then((page) => page.entries)).map((log) => log.summary)).toEqual(["Assigned agent"]);
    }
    expect(await evaluateQuery(deps, "type:todo assigned:true")).toHaveLength(3);
    expect(await evaluateQuery(deps, "type:todo assigned:true -status:done -status:closed")).toHaveLength(0);

    const [reopened] = await deps.mutations.completeTodos({ paths: [done.path], completed: false });
    expect(reopened?.item.assignee?.uri).toBe(a);
  } finally {
    deps.dispose?.();
    await rm(root, { recursive: true });
  }
});

test("legacy assignees, review links, and log authors match either session URI", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-identity-compat-"));
  const legacy = "opencode-session://my-pc/ses_legacy";
  const current = "opencode://session/ses_legacy";
  await mkdir(join(root, "task", "log"), { recursive: true });
  await writeFile(join(root, "task", ".ori.json"), JSON.stringify({
    type: "todo", title: "Legacy", status: "ready", assignee: legacy,
    review: { ask: "Check", url: legacy },
  }));
  const logPath = join(root, "task", "log", "old.md");
  const log = `---\nsummary: Progress\nauthor: ${legacy}\n---\n\nExisting history\n`;
  await writeFile(logPath, log);
  const deps = createOriDependencies({ root });
  try {
    const item = await deps.repository.getItem("task");
    expect(item?.assignee?.uri).toBe(openCodeSessionUri("ses_legacy"));
    expect(item?.assignee?.target).toEqual(item?.reviewLink?.target);
    for (const uri of [legacy, current]) {
      expect(await evaluateQuery(deps, `type:todo assignee:${uri}`)).toHaveLength(1);
      expect(await evaluateQuery(deps, `type:todo assignee!=${uri}`)).toHaveLength(0);
      expect(item?.reviewLink?.uri).toBe(normalizeIdentity(uri));
    }
    await deps.mutations.updateTodo("task", { assignee: current, review: { ask: "Check", url: current } });
    expect(await deps.repository.comments("task").then((page) => page.entries)).toHaveLength(1);
    expect(await readFile(logPath, "utf8")).toBe(log);
  } finally {
    deps.dispose?.();
    await rm(root, { recursive: true });
  }
});

test("starting an agent sends a one-line handoff naming the todo", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-assignment-prompt-"));
  const record = { prompts: [] as string[], messages: [] as Array<{ sessionId: string; text: string }> };
  const application = createOriApplication({ root, bundledPlugins: [fakeOpenCode(record)] });
  try {
    await mkdir(join(root, ".ori"), { recursive: true });
    await writeFile(join(root, ".ori", "settings.json"), SETTINGS);
    const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Review the explainer", type: "todo" });
    const response = await application.app.request("/todo/start-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: todo.path, serverId: "my-pc", agent: "build" }) });
    expect(response.status).toBe(200);
    const started = OriTodoStartAgentResultSchema.parse(await response.json());
    expect(started.todo.assignee).toBe("opencode://session/ses_started");
    expect(record.prompts).toEqual([`Sent from Ori. You've been assigned the todo \`${todo.path}\` (Review the explainer).`]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("an empty message starts a new session with the handoff alone and cannot go to an existing session", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-assignment-empty-message-"));
  const record = { prompts: [] as string[], messages: [] as Array<{ sessionId: string; text: string }> };
  const application = createOriApplication({ root, bundledPlugins: [fakeOpenCode(record)] });
  const message = (body: unknown) => application.app.request("/opencode/message-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    await mkdir(join(root, ".ori"), { recursive: true });
    await writeFile(join(root, ".ori", "settings.json"), SETTINGS);
    const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Review the explainer", type: "todo" });
    await application.dependencies.mutations.updateTodo(todo.path, { next: "Read the draft" });
    expect((await message({ path: todo.path, text: "  ", target: { kind: "session", serverId: "my-pc", sessionId: "ses_other" } })).status).toBe(400);
    expect(record.messages).toEqual([]);
    const response = await message({ path: todo.path, text: "", target: { kind: "new", serverId: "my-pc" } });
    expect(response.status).toBe(200);
    expect(record.prompts.at(-1)).toBe(`Sent from Ori. You've been assigned the todo \`${todo.path}\` (Review the explainer).\nNext action: Read the draft`);
    expect((await application.dependencies.repository.getItem(todo.path))?.assignee?.uri).toBe("opencode://session/ses_started");
    const folder = await application.dependencies.mutations.create({ parentPath: "", title: "A folder", type: "folder" });
    expect((await message({ path: folder.path, text: "", target: { kind: "new", serverId: "my-pc" } })).status).toBe(200);
    expect(record.prompts.at(-1)).toBe(`Sent from Ori about \`${folder.path}\`.`);
    await writeFile(join(root, "session.uri"), "opencode://session/ses_linked\n");
    expect((await message({ path: "session.uri", text: "Look at the failing test", target: { kind: "session", serverId: "my-pc", sessionId: "ses_linked" } })).status).toBe(200);
    expect(record.messages).toEqual([{ sessionId: "ses_linked", text: "Look at the failing test" }]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
