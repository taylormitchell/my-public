import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriDependencies } from "./app";
import { evaluateQuery } from "./engine-test";
import { createEmbeddedOriClient, disposeOriClient } from "../sdk/runtime";
import { migrateTodoReview } from "../../scripts/migrate-todo-review";
import { parseDirectoryMetadata, serializeDirectoryMetadata } from "./directory-metadata";

test("review asks persist, are queryable, and clear on completion", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-review-"));
  const deps = createOriDependencies({ root });
  try {
    const created = await deps.mutations.create({ parentPath: "", title: "Draft", type: "todo", fields: { status: "review", review: { ask: " Approve the Slack draft " } } });
    expect((await deps.repository.todo(created.path)).review).toEqual({ ask: "Approve the Slack draft" });
    expect((await deps.repository.todo(created.path)).status).toBe("ready");
    expect(await readFile(join(root, created.path, ".ori.json"), "utf8")).toContain('"ask": "Approve the Slack draft"');
    expect((await evaluateQuery(deps, "review:true")).map((item) => item.path)).toEqual([created.path]);
    expect(await evaluateQuery(deps, "review.ask:Approve")).toHaveLength(0);
    expect(await evaluateQuery(deps, "status:review")).toHaveLength(1);
    expect(await evaluateQuery(deps, "actionable:true")).toHaveLength(0);
    await deps.mutations.updateTodo(created.path, { review: null });
    expect((await deps.repository.todo(created.path)).review).toBeNull();
    expect(await readFile(join(root, created.path, ".ori.json"), "utf8")).not.toContain('"review": {');
    expect(await evaluateQuery(deps, "review:true")).toHaveLength(0);
    expect(await evaluateQuery(deps, "status:review")).toHaveLength(0);
    await expect(deps.mutations.updateTodo(created.path, { review: { ask: " " } })).rejects.toThrow("nonempty");
    await deps.mutations.updateTodo(created.path, { review: { ask: "Read the explainer" }, schedule: { from: "2026-10-08", by: "2026-10-08", repeat: "daily" } });
    const recurring = await deps.mutations.setTodoCompleted(created.path, true, "2026-10-08");
    expect(recurring.advanced).toBe(true);
    expect((await deps.repository.todo(created.path)).review).toBeNull();
    await deps.mutations.updateTodo(created.path, { review: { ask: "Decide" }, status: "closed" });
    expect((await deps.repository.todo(created.path)).review).toBeNull();
    await deps.mutations.updateTodo(created.path, { status: "ready", schedule: null, review: { ask: "Decide" } });
    await deps.mutations.setTodoCompleted(created.path, true);
    expect((await deps.repository.todo(created.path)).review).toBeNull();
    const metadataPath = join(root, created.path, ".ori.json");
    const metadata = parseDirectoryMetadata(await readFile(metadataPath, "utf8"));
    metadata.schedule = { repeat: "daily" };
    await writeFile(metadataPath, serializeDirectoryMetadata(metadata));
    await deps.mutations.setTodoCompleted(created.path, true, "2026-10-08");
    expect((await deps.repository.todo(created.path)).schedule?.by).toBe("2026-10-09");
  } finally {
    await deps.dispose?.();
    await rm(root, { recursive: true, force: true });
  }
});

test("generated SDK creates, updates, validates, and clears review asks", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-review-sdk-"));
  const client = createEmbeddedOriClient(root);
  const options = { throwOnError: true } as const;
  try {
    const created = await client.ori.todo.create({ parentPath: "", title: "Task", review: { ask: " Approve " } }, options);
    expect(created.review).toEqual({ ask: "Approve" });
    const facets = await client.ori.facets({}, options);
    expect(facets.fields.find((field) => field.field === "review")?.values).toEqual([{ value: "true", count: 1 }]);
    expect(facets.fields.find((field) => field.field === "status")?.values).toEqual([{ value: "review", count: 1 }]);
    const updated = await client.ori.todo.update({ path: created.path, patch: { review: { ask: " Read " } } }, options);
    expect(updated.review).toEqual({ ask: "Read" });
    await expect(client.ori.todo.update({ path: created.path, patch: { review: { ask: " " } } }, options)).rejects.toBeDefined();
    expect((await client.ori.todo.update({ path: created.path, patch: { review: null } }, options)).review).toBeNull();
    expect((await client.ori.todo.create({ parentPath: "", title: "No ask", review: null }, options)).review).toBeNull();
    const legacy = await client.ori.todo.update({ path: created.path, patch: { status: "review" } }, options);
    expect(legacy.status).toBe("ready");
    expect(legacy.review).toEqual({ ask: "Review" });
    expect((await client.ori.todo.update({ path: created.path, patch: { review: { ask: "Approve" }, status: "review" } }, options)).review).toEqual({ ask: "Approve" });
    expect((await client.ori.todo.update({ path: created.path, patch: { status: "review" } }, options)).review).toEqual({ ask: "Approve" });
    expect((await client.ori.todo.update({ path: created.path, patch: { status: "review", review: null } }, options)).review).toBeNull();
    const createdLegacy = await client.ori.todo.create({ parentPath: "", title: "Legacy", status: "review" }, options);
    expect(createdLegacy.status).toBe("ready");
    expect(createdLegacy.review).toEqual({ ask: "Review" });
  } finally {
    await disposeOriClient(client);
    await rm(root, { recursive: true, force: true });
  }
});

test("review migration preserves metadata, chooses a handoff, and is idempotent", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-review-migration-"));
  const sources = [
    { type: "todo", status: "review", title: "Existing", review: { ask: "Approve", extra: "retained" }, assignee: "opencode://session/ses_123", order: ["note.md"], custom: { keep: true } },
    { type: "todo", status: "review", title: "Logged", blocked: { reason: "Wait" }, completedAt: "keep", schedule: { repeat: "daily" } },
    { type: "todo", status: "review", title: "Fallback" },
    { type: "todo", status: "ready", title: "Untouched" },
  ];
  try {
    for (const source of sources) {
      await mkdir(join(root, source.title));
      await writeFile(join(root, source.title, ".ori.json"), JSON.stringify(source));
    }
    await mkdir(join(root, "Logged", "log"));
    await writeFile(join(root, "Logged", "log", "2026-10-07.md"), "---\nsummary: Old\n---\n");
    await writeFile(join(root, "Logged", "log", "2026-10-08.md"), "---\nsummary: Read the explainer\n---\nBody\n");
    expect(await migrateTodoReview(root)).toHaveLength(3);
    expect(JSON.parse(await readFile(join(root, "Existing", ".ori.json"), "utf8")).status).toBe("review");
    const report = await migrateTodoReview(root, true);
    expect(report.find((entry) => entry.path === "Logged")?.ask).toBe("Read the explainer");
    expect(report.find((entry) => entry.path === "Fallback")?.ask).toBe("Review");
    for (const source of sources.slice(0, 3)) {
      const migrated = JSON.parse(await readFile(join(root, source.title, ".ori.json"), "utf8"));
      expect(migrated).toMatchObject({ ...source, status: "ready", review: source.review ?? { ask: expect.any(String) } });
    }
    expect(await migrateTodoReview(root, true)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a review ask can name what to open, and session links get a web URL", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-review-url-"));
  const deps = createOriDependencies({ root });
  try {
    const created = await deps.mutations.create({ parentPath: "", title: "Draft PR", type: "todo", fields: { review: { ask: "Approve the draft", url: "https://github.com/acme/widgets/pull/789" } } });
    expect((await deps.repository.todo(created.path)).review).toEqual({ ask: "Approve the draft", url: "https://github.com/acme/widgets/pull/789" });
    expect((await deps.repository.getItem(created.path))?.reviewLink).toMatchObject({ uri: "https://github.com/acme/widgets/pull/789", target: null });

    await deps.mutations.updateTodo(created.path, { review: { ask: "Read the report", url: "opencode://session/ses_abc123" } });
    expect((await deps.repository.getItem(created.path))?.reviewLink?.target).toEqual({ kind: "opencode-session", sessionId: "ses_abc123" });
    await expect(deps.mutations.updateTodo(created.path, { review: { ask: "x", url: "not a link" } })).rejects.toThrow("Review URL is not a link");

    await deps.mutations.updateTodo(created.path, { review: { ask: "No link" } });
    expect((await deps.repository.getItem(created.path))?.reviewLink).toBeNull();
  } finally {
    await deps.dispose?.();
    await rm(root, { recursive: true, force: true });
  }
});
