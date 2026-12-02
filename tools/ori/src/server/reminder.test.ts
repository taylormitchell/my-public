import { describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriDependencies } from "./app";

const REMINDER = { at: "2026-09-16T14:30:00-04:00" };

describe("todo one-shot reminders", () => {
  test("status done uses completion semantics across DST and preserves legacy fields", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-reminder-dst-"));
    const dependencies = createOriDependencies({ root });
    try {
      const created = await dependencies.mutations.create({
        parentPath: "", title: "Routine", type: "todo",
        fields: { schedule: { from: "2026-10-25", by: "2026-10-25", repeat: "1 week", description: "Keep note" }, reminder: { at: "2026-10-25T09:00:00-04:00" } },
      });
      const sourcePath = join(root, created.path, ".ori.json");
      const metadata = JSON.parse(await readFile(sourcePath, "utf8"));
      metadata.tags = ["old", { unknown: true }];
      metadata.checklist = [{ text: "legacy", done: true, custom: 1 }];
      metadata.custom = { keep: true };
      metadata.schedule.laterCount = 3;
      await writeFile(sourcePath, JSON.stringify(metadata));
      await dependencies.mutations.updateTodo(created.path, { status: "done" }, { asOf: "2026-10-25", timeZone: "America/New_York" });
      const next = JSON.parse(await readFile(sourcePath, "utf8"));
      expect(next.status).toBe("ready");
      expect(next.schedule).toEqual({ from: "2026-11-01", by: "2026-11-01", repeat: "1 week", description: "Keep note" });
      expect(next.reminder).toEqual({ at: "2026-11-01T09:00:00-05:00" });
      expect(next.tags).toEqual(metadata.tags);
      expect(next.checklist).toEqual(metadata.checklist);
      expect(next.custom).toEqual(metadata.custom);
      await dependencies.mutations.updateTodo(created.path, { schedule: { repeat: "1 day" } }, { asOf: "2026-11-01" });
      expect((await dependencies.repository.todo(created.path)).schedule?.by).toBe("2026-11-01");
      await expect(dependencies.mutations.updateTodo(created.path, { schedule: { from: "2026-10-31", by: "2026-10-31", repeat: "monthly" } })).rejects.toThrow("days 29-31");
      await expect(dependencies.mutations.updateTodo(created.path, { schedule: { from: "2028-02-29", by: "2028-02-29", repeat: "yearly" } })).rejects.toThrow("Feb 29");
      await dependencies.mutations.setTodoCompleted(created.path, true, "2026-11-01", "America/New_York");
      expect((await dependencies.repository.todo(created.path)).schedule?.by).toBe("2026-11-02");
    } finally {
      await dependencies.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("create and update persist a reminder and clearing removes it", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-reminder-persistence-"));
    const dependencies = createOriDependencies({ root });
    try {
      const created = await dependencies.mutations.create({
        parentPath: "",
        title: "Call back",
        type: "todo",
        fields: { reminder: REMINDER },
      });
      expect((await dependencies.repository.todo(created.path)).reminder).toEqual(
        REMINDER,
      );
      const metadata = await readFile(join(root, created.path, ".ori.json"), "utf8");
      expect(metadata).toContain('"reminder"');
      expect(metadata).toContain('"at": "2026-09-16T14:30:00-04:00"');

      await dependencies.mutations.updateTodo(created.path, { reminder: null });
      expect((await dependencies.repository.todo(created.path)).reminder).toBeNull();
      expect(await readFile(join(root, created.path, ".ori.json"), "utf8")).not.toContain(
        '"reminder"',
      );
    } finally {
      await dependencies.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("setting a reminder gives an id to a JSON todo", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-reminder-json-"));
    const dependencies = createOriDependencies({ root });
    try {
      const path = "task";
      await mkdir(join(root, path), { recursive: true });
      await writeFile(
        join(root, path, ".ori.json"),
        '{"type":"todo","title":"Task","status":"ready"}\n',
      );

      await dependencies.mutations.updateTodo(path, { reminder: REMINDER });
      const updated = await dependencies.repository.todo(path);
      expect(updated.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(updated.reminder).toEqual(REMINDER);
    } finally {
      await dependencies.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("completion clears one-shot reminders and advances repeating reminders", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-reminder-completion-"));
    const dependencies = createOriDependencies({ root });
    try {
      const oneShot = await dependencies.mutations.create({
        parentPath: "",
        title: "One shot",
        type: "todo",
        fields: { reminder: REMINDER },
      });
      await dependencies.mutations.setTodoCompleted(oneShot.path, true);
      expect((await dependencies.repository.todo(oneShot.path)).reminder).toBeNull();
      await dependencies.mutations.setTodoCompleted(oneShot.path, false);
      expect((await dependencies.repository.todo(oneShot.path)).reminder).toBeNull();

      const recurring = await dependencies.mutations.create({
        parentPath: "",
        title: "Recurring",
        type: "todo",
        fields: {
          reminder: REMINDER,
          schedule: { from: "2026-09-16", by: "2026-09-16", repeat: "daily" },
        },
      });
      const result = await dependencies.mutations.setTodoCompleted(
        recurring.path,
        true,
        "2026-09-16",
        "America/New_York",
      );
      expect(result.advanced).toBe(true);
      const completedRecurring = await dependencies.repository.todo(recurring.path);
      expect(completedRecurring.reminder).toEqual({ at: "2026-09-17T14:30:00-04:00" });
      expect(completedRecurring.schedule?.by).toBe("2026-09-17");
    } finally {
      await dependencies.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("rejects reminder datetimes without an explicit timezone", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-reminder-validation-"));
    const dependencies = createOriDependencies({ root });
    try {
      await expect(
        dependencies.mutations.create({
          parentPath: "",
          title: "Invalid reminder",
          type: "todo",
          fields: { reminder: { at: "2026-09-16T14:30:00" } },
        }),
      ).rejects.toThrow("explicit offset or Z");
    } finally {
      await dependencies.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });
});
