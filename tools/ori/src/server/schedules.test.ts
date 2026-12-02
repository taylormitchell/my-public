import { test, expect } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmbeddedOriClient, disposeOriClient } from "../sdk/runtime";
import { scheduleState } from "../shared/todo";

test("from/by schedules migrate, query, defer, repeat and preserve their meaning through undo", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-schedules-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "legacy"));
  await writeFile(join(root, "legacy/.ori.json"), JSON.stringify({ type: "todo", id: "old", title: "Old", status: "ready", schedule: { date: "2026-10-18", custom: "keep" } }));
  const client = createEmbeddedOriClient(root);
  const ori = client.ori;
  const clock = { asOf: "2026-10-18", timeZone: "America/New_York" };
  try {
    expect((await ori.migrations.preview()).pending[0]?.affected).toBe(1);
    expect((await ori.migrations.run({ apply: false })).changed).toBe(1);
    expect(JSON.parse(await readFile(join(root, "legacy/.ori.json"), "utf8")).schedule.date).toBe("2026-10-18");
    await ori.history.open();
    expect((await ori.migrations.run({ apply: true })).changed).toBe(1);
    expect((await ori.history.latest()).receipt).toBeNull();
    expect((await ori.migrations.run({ apply: true })).changed).toBe(0);
    expect(JSON.parse(await readFile(join(root, "legacy/.ori.json"), "utf8")).schedule).toEqual({ from: "2026-10-18", by: "2026-10-18", custom: "keep" });

    const by = await ori.todo.create({ title: "By", schedule: { by: "2026-10-25" } });
    const from = await ori.todo.create({ title: "From", schedule: { from: "2026-10-20" }, reminder: { at: "2026-10-17T09:00:00-04:00" } });
    const window = await ori.todo.create({ title: "Window", schedule: { from: "2026-10-17", by: "2026-10-21", repeat: "weekly mon,wed" }, reminder: { at: "2026-10-20T09:00:00-04:00" } });
    const query = async (expression: string) => (await ori.query.evaluate({ expression, ...clock })).items.map((item) => item.path);
    expect(await query("type:todo actionable:true")).toContain(by.path);
    expect(await query("type:todo actionable:true")).not.toContain(from.path);
    expect(await query("type:todo due<=today")).toContain(from.path);
    expect(await query("schedule.next>=today schedule.next<=today+7d")).toContain(window.path);
    expect(await query("schedule.from>=today-7d schedule.from<=today")).toContain(window.path);
    expect(scheduleState({ from: "2026-10-22", by: "2026-10-19" }, clock.asOf)).toMatchObject({ from: "2026-10-19", by: "2026-10-19", on: true });
    expect(scheduleState(by.schedule, clock.asOf)).toMatchObject({ actionable: true, state: "available", label: "by Oct 25" });
    expect(scheduleState({ from: "2026-10-17" }, clock.asOf).label).toBe("");
    await ori.todo.scheduleMany({ paths: [window.path], action: "later", ...clock });
    expect((await ori.todo.get({ path: window.path })).schedule).toMatchObject({ from: "2026-10-17", by: "2026-10-23", laterCount: 1 });
    await ori.todo.scheduleMany({ paths: [window.path], action: "tomorrow", ...clock });
    expect((await ori.todo.get({ path: window.path })).schedule).toMatchObject({ from: "2026-10-19", by: "2026-10-19" });
    await ori.todo.scheduleMany({ paths: [window.path], action: "this-weekend", ...clock });
    expect((await ori.todo.get({ path: window.path })).schedule).toEqual({ from: "2026-10-18", by: "2026-10-18", repeat: "weekly mon,wed" });
    await ori.todo.scheduleMany({ paths: [window.path], action: "next-week", ...clock });
    expect((await ori.todo.get({ path: window.path })).schedule?.by).toBe("2026-10-25");
    await ori.todo.update({ path: window.path, patch: { schedule: { from: "2026-10-17", by: "2026-10-21", repeat: "weekly mon,wed" } } });
    await ori.todo.complete({ path: window.path, asOf: "2026-10-28", timeZone: clock.timeZone });
    const repeated = await ori.todo.get({ path: window.path });
    expect(repeated.schedule).toEqual({ from: "2026-10-29", by: "2026-11-02", repeat: "weekly mon,wed" });
    expect(repeated.reminder).toEqual({ at: "2026-11-01T09:00:00-05:00" });
  } finally { await disposeOriClient(client); await rm(root, { recursive: true, force: true }); }
});
