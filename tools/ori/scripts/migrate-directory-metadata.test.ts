import { describe, expect, test } from "bun:test";
import {
  lstat,
  mkdir,
  readFile,
  readlink,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyMigrationPlan,
  buildMigrationPlan,
} from "./migrate-directory-metadata";

async function fixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ori-directory-migration-"));
  await mkdir(join(root, ".ori", "views"), { recursive: true });
  return root;
}

async function cleanup(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}

describe("directory metadata migration", () => {
  test("moves todo metadata without losing schedules, reminders, or unknown fields", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "todo"));
      await writeFile(
        join(root, "todo", "TODO.md"),
        "---\ntitle: Keep this title\nid: todo-1\nstatus: active\nschedule:\n  date: 2030-01-02\n  repeat: weekly\nreminder:\n  at: 2030-01-02T09:00:00Z\ncustom:\n  owner: Taylor\n---\nA short summary\n",
      );

      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts).toEqual([]);
      expect(plan.changes.some((change) => change.path === "todo/.ori.json")).toBe(true);
      await applyMigrationPlan(plan);

      expect(await readFile(join(root, "todo", ".ori.json"), "utf8")).toContain('"description": "A short summary"');
      const metadata = JSON.parse(await readFile(join(root, "todo", ".ori.json"), "utf8")) as Record<string, unknown>;
      expect(metadata).toMatchObject({
        type: "todo",
        title: "Keep this title",
        id: "todo-1",
        status: "active",
        schedule: { date: "2030-01-02", repeat: "weekly" },
        reminder: { at: "2030-01-02T09:00:00Z" },
        custom: { owner: "Taylor" },
      });
      await expect(lstat(join(root, "todo", "TODO.md"))).rejects.toThrow();
      expect((await buildMigrationPlan(root)).changes).toEqual([]);
    } finally {
      await cleanup(root);
    }
  });

  test("does not add metadata to untouched ordinary code or nested directories", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "src", "nested"), { recursive: true });
      await writeFile(join(root, "src", "index.ts"), "export const value = 1;\n");
      await writeFile(join(root, "src", "nested", "code.ts"), "export {};\n");
      const binaryPayload = Buffer.from([0, 255, 1, 2, 3, 254]);
      await writeFile(join(root, "src", "cover.epub"), binaryPayload);
      const existingMetadata = '{"order":["index.ts"],"keep":"byte-for-byte"}\n';
      await writeFile(join(root, "src", ".ori.json"), existingMetadata);

      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts).toEqual([]);
      expect(plan.changes).toEqual([]);
      await applyMigrationPlan(plan);
      await expect(lstat(join(root, ".ori.json"))).rejects.toThrow();
      expect(await readFile(join(root, "src", ".ori.json"), "utf8")).toBe(existingMetadata);
      await expect(lstat(join(root, "src", "nested", ".ori.json"))).rejects.toThrow();
      expect(await readFile(join(root, "src", "nested", "code.ts"), "utf8")).toBe("export {};\n");
      expect(await readFile(join(root, "src", "cover.epub"))).toEqual(binaryPayload);
    } finally {
      await cleanup(root);
    }
  });

  test("refuses to overwrite a conflicting README before applying anything", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "todo"));
      await writeFile(
        join(root, "todo", "index.md"),
        "---\ntype: todo\ntitle: Task\n---\n# Original prose\n",
      );
      await writeFile(join(root, "todo", "README.md"), "# User content\n");

      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts.some((conflict) => conflict.path === "todo/README.md")).toBe(true);
      await expect(applyMigrationPlan(plan)).rejects.toThrow("conflict");
      expect(await readFile(join(root, "todo", "index.md"), "utf8")).toContain("Original prose");
      expect(await readFile(join(root, "todo", "README.md"), "utf8")).toBe("# User content\n");
    } finally {
      await cleanup(root);
    }
  });

  test("treats typed index.md as authoritative and preserves a secondary marker as a conflict", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "todo"));
      await writeFile(join(root, "todo", "index.md"), "---\ntype: todo\nid: one\ntitle: One\n---\n");
      await writeFile(join(root, "todo", "TODO.md"), "---\nid: two\ntitle: Two\n---\n");
      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts).toEqual([
        { path: "todo/TODO.md", message: "secondary TODO.md retained because typed index.md wins" },
      ]);
      await expect(applyMigrationPlan(plan)).rejects.toThrow("conflict");
      expect((await readdir(join(root, "todo"))).sort()).toEqual(["TODO.md", "index.md"]);
    } finally {
      await cleanup(root);
    }
  });

  test("converts query paths and pins, and rewrites Markdown and symlink references", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "todo"));
      await writeFile(join(root, "todo", "index.md"), "---\ntype: todo\ntitle: Task\n---\nTask summary\n");
      await writeFile(
        join(root, "saved.md"),
        "---\ntype: query\ntitle: Saved\nquery: path:todo/index.md\nchildOrder:\n  - todo/index.md\nsort: title\ngroup: status\nextra:\n  keep: true\n---\nA [saved body](todo/index.md)\n",
      );
      await writeFile(join(root, ".ori.json"), '{"order":["saved.md","todo"]}\n');
      await writeFile(join(root, "page.md"), "[todo](todo/index.md) [saved](saved.md)\n");
      await writeFile(join(root, "page.block"), "See [[todo/index.md]] and [[saved.md]].\n");
      await symlink("todo/index.md", join(root, "todo-link"));

      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts).toEqual([]);
      await applyMigrationPlan(plan);

      const query = JSON.parse(await readFile(join(root, "saved", ".ori.json"), "utf8")) as Record<string, unknown>;
      expect(query).toMatchObject({
        type: "query",
        title: "Saved",
        query: "path:todo",
        sort: "title",
        group: "status",
        order: ["README.md", "/todo"],
        extra: { keep: true },
      });
      expect(query.childOrder).toBeUndefined();
      expect(await readFile(join(root, "saved", "README.md"), "utf8")).toBe("A [saved body](../todo)\n");
      expect(await readFile(join(root, "page.md"), "utf8")).toBe("[todo](todo) [saved](saved)\n");
      expect(await readFile(join(root, "page.block"), "utf8")).toBe("See [[todo]] and [[saved]].\n");
      expect(await readlink(join(root, "todo-link"))).toBe("todo");
      expect(await readFile(join(root, ".ori.json"), "utf8")).toContain('"saved"');
    } finally {
      await cleanup(root);
    }
  });

  test("rewrites only workspace-path links and leaves URLs and other link text untouched", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "todo"));
      await writeFile(join(root, "todo", "index.md"), "---\ntype: todo\ntitle: Task\n---\n");
      await mkdir(join(root, "other"));
      await writeFile(
        join(root, "other", "TODO.md"),
        "---\nid: other\nlinks:\n  - https://example.com/a//b?x=1\n  - todo/index.md\n  - ./todo\n  - mailto:someone@example.com\n---\n",
      );
      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts).toEqual([]);
      await applyMigrationPlan(plan);
      const metadata = JSON.parse(await readFile(join(root, "other", ".ori.json"), "utf8")) as Record<string, unknown>;
      expect(metadata.links).toEqual([
        "https://example.com/a//b?x=1",
        "todo",
        "./todo",
        "mailto:someone@example.com",
      ]);
    } finally {
      await cleanup(root);
    }
  });

  test("includes .ori/views but leaves ignored cache and node_modules untouched", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, ".ori", "cache"), { recursive: true });
      await mkdir(join(root, "node_modules", "not-a-workspace-item"), { recursive: true });
      await mkdir(join(root, ".ori", "views", "node_modules", "hidden"), { recursive: true });
      await mkdir(join(root, ".ori", "views", "ignored-view", "nested"), { recursive: true });
      await mkdir(join(root, ".ori", "views", "settings-ignored", "nested"), { recursive: true });
      await writeFile(join(root, ".gitignore"), "ignored-view/\n");
      await writeFile(join(root, ".ori", "settings.json"), '{"ignoreRules":["settings-ignored/"]}\n');
      await writeFile(join(root, ".ori", "cache", "index.sqlite"), "cache");
      await writeFile(
        join(root, ".ori", "views", "due.md"),
        "---\ntype: query\ntitle: Due\nquery: status:active\n---\n",
      );

      const plan = await buildMigrationPlan(root);
      expect(plan.conflicts).toEqual([]);
      expect(plan.changes.some((change) => change.path === ".ori/views/due/.ori.json")).toBe(true);
      expect(plan.changes.some((change) => change.path.startsWith("node_modules/"))).toBe(false);
      await applyMigrationPlan(plan);
      await expect(lstat(join(root, ".ori", "views", "due", ".ori.json"))).resolves.toBeDefined();
      await expect(lstat(join(root, ".ori", "cache", "index.sqlite"))).rejects.toThrow();
      await expect(lstat(join(root, "node_modules", "not-a-workspace-item"))).resolves.toBeDefined();
      await expect(lstat(join(root, ".ori", "views", "node_modules", "hidden"))).resolves.toBeDefined();
      await expect(lstat(join(root, ".ori", "views", "ignored-view", "nested"))).resolves.toBeDefined();
      await expect(lstat(join(root, ".ori", "views", "settings-ignored", "nested"))).resolves.toBeDefined();
    } finally {
      await cleanup(root);
    }
  });

  test("dry-run does not write and apply rejects drift", async () => {
    const root = await fixture();
    try {
      await mkdir(join(root, "todo"));
      await writeFile(join(root, "todo", "TODO.md"), "---\ntitle: Task\n---\nSummary\n");
      const plan = await buildMigrationPlan(root);
      expect(await readdir(join(root, "todo"))).toEqual(["TODO.md"]);
      await writeFile(join(root, "todo", "TODO.md"), "changed\n");
      await expect(applyMigrationPlan(plan)).rejects.toThrow("workspace drift");
      expect(await readdir(join(root, "todo"))).toEqual(["TODO.md"]);
    } finally {
      await cleanup(root);
    }
  });
});
