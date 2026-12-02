import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkWorkspace } from "./check";

const PLAN = "todo/plan/.ori.json";
const WEEKLY = "todo/weekly-review/.ori.json";
const OLD_LOG = "todo/plan/log/2026-10-01T09-00-00-000Z-0a1b2c3d.md";

const workspaces: string[] = [];
afterEach(async () => {
  await Promise.all(workspaces.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A committed workspace: a todo with unknown and legacy fields, a log, and a weekly routine. */
async function workspace(): Promise<{ root: string; base: string }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ori-check-")));
  workspaces.push(root);
  await write(root, {
    ".ori/schema.json": { schemaVersion: 1 },
    ".ori/settings.json": {},
    "todo/.ori.json": { order: ["weekly-review", "plan"] },
    [PLAN]: {
      type: "todo",
      id: "6f1d1c8e-2f4b-4f0e-9d3a-1c2b3a4d5e6f",
      title: "Plan the migration",
      status: "ready",
      createdAt: "2026-10-01T09:00:00.000Z",
      order: ["README.md"],
      description: "Decide the order of steps",
      tags: ["work"],
      importedFrom: { tool: "things", ref: 42 },
    },
    "todo/plan/README.md": "# Plan\n\nSee [the routine](../weekly-review/README.md).\n",
    [OLD_LOG]: "---\ncreatedAt: 2026-10-01T09:00:00.000Z\nsummary: Started\n---\n\nGathered the constraints.\n",
    [WEEKLY]: {
      type: "todo",
      id: "0b6f2a3c-8d9e-4f1a-b2c3-d4e5f6a7b8c9",
      title: "Weekly review",
      status: "ready",
      createdAt: "2026-09-01T09:00:00.000Z",
      order: [],
      description: "",
      schedule: { from: "2026-10-19", by: "2026-10-19", repeat: "weekly" },
      reminder: { at: "2026-10-19T09:00:00-04:00" },
    },
    "todo/weekly-review/README.md": "# Weekly review\n",
  });
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "-c", "user.email=ori@example.com", "-c", "user.name=Ori", "commit", "-qm", "base");
  return { root, base: git(root, "rev-parse", "HEAD").trim() };
}

async function write(root: string, files: Record<string, unknown>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
}

async function edit(root: string, path: string, change: (metadata: Record<string, unknown>) => void): Promise<void> {
  const metadata = JSON.parse(await readFile(join(root, path), "utf8"));
  change(metadata);
  await write(root, { [path]: metadata });
}

function git(root: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

async function diagnostics(root: string, base?: string) {
  const result = await checkWorkspace(root, { base });
  return result.findings.map(({ severity, code, path, field }) => ({ severity, code, path, ...(field ? { field } : {}) }));
}

test("a clean edit session passes", async () => {
  const { root, base } = await workspace();
  await edit(root, PLAN, (todo) => {
    todo.description = "Decide the order of steps and the rollback plan";
    todo.next = "Draft step 1";
    todo.review = { ask: "Review the plan", url: "https://example.com/pr/1" };
  });
  await write(root, {
    "todo/plan/README.md": "# Plan\n\nSee [the routine](../weekly-review/README.md).\n\n## Steps\n\n1. Draft.\n",
    "todo/plan/log/2026-10-20T14-03-11-123Z-1a2b3c4d.md": "---\ncreatedAt: 2026-10-20T14:03:11.123Z\nsummary: Drafted the plan\nauthor: https://example.com/agents/run-1\n---\n\nWrote the steps.\n",
    "todo/plan/draft-step-1/.ori.json": {
      type: "todo",
      id: "5f0c2f43-0d6e-4c43-9d55-6a3a1f8e2b7a",
      title: "Draft step 1",
      status: "ready",
      createdAt: "2026-10-20T14:03:11.123Z",
      order: [],
      description: "",
    },
  });
  expect(await diagnostics(root, base)).toEqual([]);
});

test("ending a recurring todo by removing its repeat is flagged", async () => {
  const { root, base } = await workspace();
  await edit(root, WEEKLY, (todo) => {
    todo.schedule = { from: "2026-10-19", by: "2026-10-19" };
    todo.status = "done";
    todo.completedAt = "2026-10-20T14:00:00.000Z";
    delete todo.reminder;
  });
  expect(await diagnostics(root, base)).toEqual([
    { severity: "error", code: "todo-recurrence-ended", path: WEEKLY, field: "status" },
  ]);
});

test("a dropped unknown field is flagged", async () => {
  const { root, base } = await workspace();
  await edit(root, PLAN, (todo) => {
    delete todo.importedFrom;
    todo.description = "Rewritten";
  });
  expect(await diagnostics(root, base)).toEqual([
    { severity: "error", code: "field-dropped", path: PLAN, field: "importedFrom" },
  ]);
});

test("a changed id is flagged", async () => {
  const { root, base } = await workspace();
  await edit(root, PLAN, (todo) => {
    todo.id = "plan";
  });
  expect(await diagnostics(root, base)).toEqual([
    { severity: "error", code: "id-changed", path: PLAN, field: "id" },
  ]);
});

test("editing a comment passes; a new-format comment's fields are checked", async () => {
  const { root, base } = await workspace();
  const comment = "notes/.ori/comments/2026-10-21T10-00-00-000Z-5e6f7a8b.md";
  await write(root, {
    [OLD_LOG]: "---\ncreatedAt: 2026-10-01T09:00:00.000Z\nsummary: Started\n---\n\nGathered the constraints. Edited later.\n",
    [comment]: "---\ncreatedAt: 2026-10-21T10:00:00.000Z\ntag: 5\n---\n\nDecided.\n",
  });
  expect(await diagnostics(root, base)).toEqual([
    { severity: "error", code: "comment-field-invalid", path: comment, field: "tag" },
  ]);
});

test("--base HEAD after committing checks nothing; the recorded base still catches the edit", async () => {
  const { root, base } = await workspace();
  await edit(root, PLAN, (todo) => {
    todo.id = "plan";
  });
  git(root, "-c", "user.email=ori@example.com", "-c", "user.name=Ori", "commit", "-qam", "agent work");
  expect(await diagnostics(root, "HEAD")).toEqual([
    { severity: "warning", code: "base-is-head", path: "" },
  ]);
  expect(await diagnostics(root, base)).toEqual([
    { severity: "error", code: "id-changed", path: PLAN, field: "id" },
  ]);
});

test("valid completion, schedule, reorder, reopen, and internal edits pass; incomplete completion warns", async () => {
  const { root, base } = await workspace();
  await edit(root, PLAN, (todo) => {
    todo.status = "done";
    todo.completedAt = "2026-10-21T14:00:00.000Z";
    todo.schedule = { by: "2026-10-25" };
    todo.assignee = "opencode://session/ses_aaaaaaaaaaaa";
    todo.order = [];
  });
  await edit(root, WEEKLY, (todo) => {
    todo.schedule = { from: "2026-10-26", by: "2026-10-26", repeat: "weekly" };
    todo.reminder = { at: "2026-10-26T09:00:00-04:00" };
  });
  await write(root, { "todo/.ori.json": { order: ["plan", "weekly-review"] } });
  expect(await diagnostics(root, base)).toEqual([]);
  await edit(root, PLAN, (todo) => { delete todo.completedAt; });
  expect(await diagnostics(root, base)).toEqual([{ severity: "warning", code: "todo-completed", path: PLAN, field: "status" }]);
  await edit(root, PLAN, (todo) => { todo.status = "backlog"; });
  expect(await diagnostics(root, base)).toEqual([]);
  await write(root, { ".ori/settings.json": "{ broken" });
  expect(await diagnostics(root, base)).toEqual([{ severity: "error", code: "ori-json-invalid", path: ".ori/settings.json" }]);
});

test("a moved todo keeps logs and identity; broken incoming links and dangling placements fail", async () => {
  const { root, base } = await workspace();
  await symlink("weekly-review", join(root, "todo/routine"));
  git(root, "add", "-A");
  git(root, "-c", "user.email=ori@example.com", "-c", "user.name=Ori", "commit", "-qm", "placement");
  const baseline = git(root, "rev-parse", "HEAD").trim();
  await rename(join(root, "todo/weekly-review"), join(root, "todo/routine-moved"));
  expect(await diagnostics(root, baseline)).toEqual([
    { severity: "error", code: "reference-broken", path: "todo/plan/README.md" },
    { severity: "error", code: "reference-broken", path: "todo/routine" },
  ]);
  await write(root, { "todo/plan/README.md": "# Plan\n\nSee [routine](../routine-moved/README.md).\n" });
  await unlink(join(root, "todo/routine"));
  await symlink("routine-moved", join(root, "todo/routine"));
  await rename(join(root, "todo/plan"), join(root, "todo/plan-moved"));
  expect(await diagnostics(root, base)).toEqual([]);
  await edit(root, "todo/plan-moved/.ori.json", (todo) => { delete todo.createdAt; });
  expect(await diagnostics(root, base)).toEqual([{ severity: "error", code: "field-dropped", path: "todo/plan-moved/.ori.json", field: "createdAt" }]);
});

test("mixed home ignores unrelated deletions, symlinks, and log-like files; todo log loss is caught", async () => {
  const { root } = await workspace();
  await write(root, { "skills/old/SKILL.md": "# Old skill", "code/example/log/old.md": "Not an Ori log" });
  await symlink("old", join(root, "skills/current"));
  git(root, "add", "-A");
  git(root, "-c", "user.email=ori@example.com", "-c", "user.name=Ori", "commit", "-qm", "mixed home");
  const base = git(root, "rev-parse", "HEAD").trim();
  await rm(join(root, "skills/old"), { recursive: true });
  await unlink(join(root, "skills/current"));
  await symlink("not-here", join(root, "skills/current"));
  await rm(join(root, "code/example/log/old.md"));
  expect(await diagnostics(root, base)).toEqual([]);
  await rm(join(root, OLD_LOG));
  expect(await diagnostics(root, base)).toEqual([{ severity: "warning", code: "comment-deleted", path: OLD_LOG }]);
});

test("baseline debt stays advisory to the edit; changed IDs and duplicate IDs remain errors", async () => {
  const { root } = await workspace();
  await edit(root, PLAN, (todo) => { todo.status = "old-legacy-status"; });
  await write(root, { "todo/plan/broken.md": "[old debt](missing.md)\n" });
  await symlink("missing", join(root, "todo/plan/old-placement"));
  await symlink("old-placement", join(root, "todo/plan/old-chain"));
  git(root, "add", "-A");
  git(root, "-c", "user.email=ori@example.com", "-c", "user.name=Ori", "commit", "-qm", "existing debt");
  await edit(root, PLAN, (todo) => { todo.description = "New description"; });
  const result = await checkWorkspace(root, { base: "HEAD" });
  expect({ findings: result.findings, baselineIssues: result.baselineIssues }).toEqual({ findings: [], baselineIssues: 4 });
  await edit(root, WEEKLY, (todo) => { todo.id = "6f1d1c8e-2f4b-4f0e-9d3a-1c2b3a4d5e6f"; });
  expect((await diagnostics(root, "HEAD")).map(({ code }) => code)).toEqual(["todo-id-duplicate", "id-changed", "todo-id-duplicate"]);
  await edit(root, WEEKLY, (todo) => { delete todo.id; });
  expect((await diagnostics(root, "HEAD")).map(({ code }) => code)).toEqual(["id-changed", "todo-id-missing"]);
});

test("Git refs resolve from a workspace nested in a repository, with concrete diagnostic fixes", async () => {
  const { root, base } = await workspace();
  git(root, "branch", "baseline");
  await edit(root, PLAN, (todo) => { delete todo.importedFrom; });
  const result = await checkWorkspace(join(root, "todo"), { base: "refs/heads/baseline" });
  expect(result.base).toBe(base);
  expect(result.findings).toEqual([{
    severity: "error", code: "field-dropped", path: "plan/.ori.json", field: "importedFrom",
    message: 'Actual importedFrom is absent; expected preserved value {"tool":"things","ref":42}.',
    fix: 'Restore "importedFrom": {"tool":"things","ref":42}; edit the intended fields without rebuilding the metadata object.',
    docs: "README.md#todo-metadata",
  }]);
});
