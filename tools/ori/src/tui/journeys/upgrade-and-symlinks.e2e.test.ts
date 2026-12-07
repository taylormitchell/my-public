import { expect, test } from "bun:test";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scheduleState, todayLocalDate } from "../../shared/todo";
import { quickSchedule } from "../../client/view";
import {
  ESCAPE, order, queryDirectory, screen, send, todo, todoFile, waitForHeader, withOri, workspace,
} from "./harness";

test("T8 workspace upgrade: preview, defer until launch, then run", async () => {
  const root = await workspace();
  await rm(join(root, ".ori/schema.json"));
  await mkdir(join(root, "task"));
  await writeFile(join(root, "task/.ori.json"), JSON.stringify({ type: "todo", id: "migration-task", title: "Migration task", status: "ready", schedule: { date: "2099-01-01" } }));
  await withOri(root, "task", "08-migration-not-now", async (session) => {
    await session.screen.waitForText("Workspace migrations");
    expect(await screen(session)).toContain("From/by schedules");
    await send(session, ESCAPE);
    await session.screen.waitForText("[migrations pending]");
    expect((await todo(root, "task")).schedule).toEqual({ date: "2099-01-01" });
  });
  await withOri(root, "task", "08-migration-run", async (session) => {
    await session.screen.waitForText("Workspace migrations");
    await send(session, "r");
    // Status-message contract: migration completion reports its changed-record result.
    await session.screen.waitForText("Migrations complete: 1 records changed");
    await session.screen.waitForIdle({ quietForMs: 100 });
    expect(JSON.parse(await readFile(join(root, ".ori/schema.json"), "utf8"))).toEqual({ schemaVersion: 2 });
    await send(session, "tw");
    const today = todayLocalDate();
    const weekend = quickSchedule(undefined, "this-weekend", today);
    // The label is the prediction (ASY-01); the file follows when the write lands.
    await session.screen.waitForText(scheduleState(weekend, today).label);
    for (const deadline = Date.now() + 5_000; Date.now() < deadline && JSON.stringify((await todo(root, "task")).schedule) !== JSON.stringify(weekend);) await Bun.sleep(20);
    expect((await todo(root, "task")).schedule).toEqual(weekend);
  });
});

test("T9 symlinks: chained route aliases, parent traversal, expanded query and folder targets", async () => {
  const root = await workspace({ viewParent: ".ori/views" });
  await mkdir(join(root, "start"));
  await mkdir(join(root, "targets", "code", "src"), { recursive: true });
  await mkdir(join(root, "targets", "ori"));
  await writeFile(join(root, "targets", "ori", "docs"), "docs\n");
  await symlink("../targets/code", join(root, "start", "code"));
  await symlink("../../ori", join(root, "targets", "code", "src", "ori"));
  await order(root, ["start", "board", "projects", "ready-task"]);
  await order(join(root, "start"), ["code"]);
  await order(join(root, "targets", "code"), ["src"]);
  await order(join(root, "targets", "code", "src"), ["ori"]);
  await order(join(root, "targets", "ori"), ["docs"]);
  await mkdir(join(root, ".ori", "views"), { recursive: true });
  await mkdir(join(root, "board"));
  await mkdir(join(root, "projects"));
  await todoFile(root, "ready-task", "Ready task");
  await writeFile(join(root, "projects", "child.txt"), "child\n");
  await queryDirectory(root, ".ori/views/due-today", "Due today", "type:todo");
  await symlink("../.ori/views/due-today", join(root, "board", "due-today"));
  await symlink("../projects", join(root, "board", "projects"));
  await order(join(root, "board"), ["due-today", "projects"]);

  await withOri(root, "start", "09-symlink-routes", async (session) => {
    // Each view has one entry, where the cursor starts.
    await send(session, ".");
    await waitForHeader(session, `${root}/start > code`);
    await send(session, ".");
    await waitForHeader(session, `${root}/start > code/src`);
    await send(session, ".");
    await waitForHeader(session, `${root}/start > code/src > ori`);
    await send(session, ".");
    await waitForHeader(session, `${root}/start > code/src > ori/docs`);
    await send(session, ",");
    await waitForHeader(session, `${root}/start > code/src > ori`);
    await send(session, "gp");
    await waitForHeader(session, `${root}/targets`);
    await send(session, "[");
    await waitForHeader(session, `${root}/start > code/src > ori`);
    await send(session, ",");
    await waitForHeader(session, `${root}/start > code/src`);
  });

  await withOri(root, "board", "09-symlink-expansion", async (session) => {
    await send(session, "l");
    await session.screen.waitForText("Ready task");
    expect(await screen(session)).not.toContain(".ori.json");
    await send(session, "hjl");
    await session.screen.waitForText("child.txt");
    expect(await screen(session)).not.toContain("Ready task");
  });
});
