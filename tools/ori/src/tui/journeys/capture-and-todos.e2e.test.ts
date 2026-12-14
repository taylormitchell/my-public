import { expect, test } from "bun:test";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { todayLocalDate } from "../../shared/todo";
import {
  BACKSPACE, CTRL_C, CTRL_K, CTRL_X, ENTER, ESCAPE, LEFT, RIGHT, SHIFT_DOWN, addLocalDays, bracketedPaste, command, jump, order, rightClickRow, scheduleOf, screen, searchVisibleList, send, storedScheduleDate, todo, todoFile, todoPathByTitle, waitForCursorRow, waitForDirectoryTextItems, waitForRoute, waitForTodoBlocked, waitForCreated, withOri, workspace,
} from "./harness";

test("T1 capture and navigate: quick note, history, hidden items, text items, conversions, restart", async () => {
  const root = await workspace({ notesParent: "notes" });
  await mkdir(join(root, "notes"));
  await mkdir(join(root, "home"));
  await writeFile(join(root, "home", "note.md"), "Home note\n");
  await writeFile(join(root, ".secret"), "hidden\n");
  await order(root, ["home", "notes"]);
  await order(join(root, "home"), ["note.md"]);

  await withOri(root, undefined, "01-capture-and-navigate", async (session) => {
    expect(await screen(session)).toContain("home/");
    expect(await screen(session)).not.toContain(".secret");

    await command(session, "quick note", "Quick note");
    await send(session, ENTER);
    await session.screen.waitUntil(({ text }) => text.split("\n")[0]?.includes("/notes/") === true);
    const notes = (await readdir(join(root, "notes"))).filter((entry) => entry.endsWith(".md"));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}[+-]\d{4}\.md$/);
    expect(await readFile(join(root, "notes", notes[0]!), "utf8")).toBe("");

    await send(session, "[");
    await waitForRoute(session, root, "");
    await send(session, "H");
    await session.screen.waitForText(".secret");
    await send(session, ENTER);
    await waitForRoute(session, root, "home");
    expect(await screen(session)).toContain("note.md");
    await send(session, ",");
    await waitForRoute(session, root, "");
    await send(session, "[");
    await waitForRoute(session, root, "home");
    await send(session, "]");
    await waitForRoute(session, root, "");

    await jump(session, "notes", "▍ notes");
    await send(session, ENTER);
    await waitForRoute(session, root, "notes");

    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, "/");
    await session.screen.waitForText("Slash commands opened");
    await send(session, "todo");
    await session.screen.waitForText("Todo");
    await send(session, ENTER);
    await session.screen.waitForText("Draft changed to todo");
    await send(session, "Ship Ori", ESCAPE);
    await waitForCreated(session, async () => Boolean(await todoPathByTitle(root, "notes", "Ship Ori")));
    expect((await todo(root, await todoPathByTitle(root, "notes", "Ship Ori"))).status).toBe("ready");

    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, "[] ");
    await session.screen.waitForText("Draft changed to todo");
    await send(session, "Quick todo", ESCAPE);
    await waitForCreated(session, async () => Boolean(await todoPathByTitle(root, "notes", "Quick todo")));

    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, "> ");
    await session.screen.waitForText("Draft changed to folder");
    await send(session, "Projects", ESCAPE);
    await waitForCreated(session, async () => (await lstat(join(root, "notes", "Projects"))).isDirectory());
    expect((await lstat(join(root, "notes", "Projects"))).isDirectory()).toBe(true);

    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, bracketedPaste("# Today\nfirst\n\nthird"));
    await session.screen.waitForText("third");
    // Blank pasted lines separate paragraphs and never become text items (BLK-13).
    const textItems = (await waitForDirectoryTextItems(root, "notes", 3)).filter((name) => name.endsWith(".md")).slice(0, 3);
    expect(await Promise.all(textItems.map((name) => readFile(join(root, "notes", name), "utf8"))))
      .toEqual(["# Today\n", "first\n", "third\n"]);
    await searchVisibleList(session, "# Today");
    await send(session, "h");
    await session.screen.waitUntil(({ text }) => text.includes("# Today  …") && !text.includes("first"));
    await send(session, "l");
    await session.screen.waitUntil(({ text }) => text.includes("first") && text.includes("Ship Ori"));

    // An edited row shows its new text from the frame its editor closes, while the save and the reload are still to come (ORI-217).
    for (const edit of [{ row: "first", old: /\bfirst\s*$/m, opened: "Editing directory text entry", typed: " again", saved: "first again\n" }, { row: "Ship Ori", old: /\bShip Ori\s*$/m, opened: "Rename /notes/", typed: " now", saved: "Ship Ori now" }]) {
      await searchVisibleList(session, edit.row);
      await send(session, "i");
      await session.screen.waitForText(edit.opened);
      await send(session, edit.typed);
      await session.screen.waitForText(edit.row + edit.typed);
      await session.screen.waitForIdle({ quietForMs: 100 });
      const stop = session.screen.record?.();
      await send(session, ESCAPE);
      await session.screen.waitUntil(async ({ frame }) => frame.cursor === null && (edit.row === "first"
        ? (await Promise.all((await readdir(join(root, "notes"))).filter((name) => name.endsWith(".md")).map((name) => readFile(join(root, "notes", name), "utf8")))).includes(edit.saved)
        : await todoPathByTitle(root, "notes", edit.row + edit.typed).then(() => true, () => false)));
      await session.screen.waitForIdle({ quietForMs: 100 });
      const frames = stop?.() ?? [];
      for (const frame of frames.map((shown) => shown.split("\n").slice(0, -1).join("\n"))) expect(frame, `the old text of ${edit.row} was shown after its editor closed`).not.toMatch(edit.old);
    }

    // Leaving an empty draft by any route keeps it as a blank text (EDT-06); quitting is one.
    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, CTRL_C);
    const blank = (await waitForDirectoryTextItems(root, "notes", 4)).filter((name) => name.endsWith(".md"));
    expect((await Promise.all(blank.map((name) => readFile(join(root, "notes", name), "utf8")))).filter((text) => !text.trim())).toHaveLength(1);
  });

  await withOri(root, "notes", "01-capture-restart", async (session) => {
    const output = await screen(session);
    expect(output).toContain("Ship Ori");
    expect(output).toContain("Quick todo");
    expect(output).toContain("Projects/");
    expect(output).toContain("# Today");
  });

  await withOri(root, undefined, "01-shared-keys", async (session) => {
    await searchVisibleList(session, "home");
    await send(session, RIGHT);
    await session.screen.waitForText("note.md");
    await send(session, RIGHT);
    await waitForCursorRow(session, "note.md");
    await send(session, LEFT);
    await waitForCursorRow(session, "home/");
    await session.screen.waitUntil(({ text }) => !text.includes("note.md"));

    await send(session, SHIFT_DOWN);
    await session.screen.waitForText("2 selected");
    await send(session, ESCAPE);

    await send(session, CTRL_K);
    await session.screen.waitForText("Command › ");
    await send(session, CTRL_K);
    await session.screen.waitUntil(({ text }) => !text.includes("Command › "));
    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, CTRL_K);
    await session.screen.waitForText("Command › ");
    await send(session, ESCAPE);
    await session.screen.waitUntil(({ text }) => !text.includes("Command › "));
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, BACKSPACE);
    await session.screen.waitUntil(({ frame }) => frame.cursor === null);

    await rightClickRow(session, "notes/");
    await session.screen.waitForText("Command › ");
    await send(session, "go to");
    await session.screen.waitForText("Go to workspace root");
    await send(session, ESCAPE);
    await session.screen.waitUntil(({ text }) => !text.includes("Command › "));
    await waitForCursorRow(session, "notes/");

    await send(session, ENTER);
    await waitForRoute(session, root, "notes");
    await send(session, BACKSPACE);
    await waitForRoute(session, root, "");

    await send(session, "?");
    await session.screen.waitForText("Reveal in folder");
    await send(session, ESCAPE);
  });
});

test("T2 todo lifecycle: create, complete a range with repeat, fields, backoff across restart", async () => {
  const root = await workspace();
  await mkdir(join(root, "batch"));
  await todoFile(root, "batch/one", "One");
  await mkdir(join(root, "batch", "two"));
  await writeFile(
    join(root, "batch", "two", ".ori.json"),
    `${JSON.stringify({ type: "todo", id: "two-id", title: "Two", status: "ready", schedule: { repeat: "daily" } })}\n`,
  );
  await todoFile(root, "batch/three", "Three");
  await todoFile(root, "batch/task", "Task");
  await order(root, ["batch"]);
  await order(join(root, "batch"), ["one", "two", "three", "task"]);
  const tomorrow = addLocalDays(todayLocalDate(), 1);

  await withOri(root, undefined, "02-todo-lifecycle", async (session) => {
    await command(session, "new todo", "New todo");
    await send(session, ENTER);
    await session.screen.waitUntil(({ text, frame }) => frame.cursor !== null && frame.cursor.y < frame.rows - 1 && text.includes("New todo"));
    await send(session, ESCAPE);
    await session.screen.waitUntil(({ frame }) => frame.cursor === null);
    expect((await readdir(root)).filter((name) => !name.startsWith(".ori"))).toEqual(["batch"]);

    await command(session, "new todo", "New todo");
    await send(session, ENTER);
    await session.screen.waitForText("New todo");
    await send(session, "Ship Ori", ESCAPE);
    await waitForCreated(session, async () => (await lstat(join(root, "ship-ori", ".ori.json"))).isFile());
    expect(JSON.parse(await readFile(join(root, "ship-ori", ".ori.json"), "utf8")).title).toBe("Ship Ori");
    await searchVisibleList(session, "Ship Ori");
    await send(session, "x");
    await session.screen.waitUntil(async () => (await todo(root, "ship-ori")).status === "done");

    await searchVisibleList(session, "batch/");
    await send(session, ENTER);
    await waitForRoute(session, root, "batch");
    await send(session, "J", "J");
    await session.screen.waitForText("3 selected");
    await send(session, "x");
    await session.screen.waitUntil(async () => {
      const [one, repeating, three] = await Promise.all([todo(root, "batch/one"), todo(root, "batch/two"), todo(root, "batch/three")]);
      return one.status === "done" && three.status === "done"
        && repeating.status === "ready" && storedScheduleDate(repeating) === tomorrow;
    });

    await searchVisibleList(session, "Task");
    await send(session, ENTER);
    await waitForRoute(session, root, "batch/task");
    await send(session, "x");
    await session.screen.waitUntil(async ({ text }) => text.includes("✓ Task") && (await todo(root, "batch/task")).status === "done");
    await send(session, "x");
    await session.screen.waitUntil(async ({ text }) => text.includes("○ Task") && (await todo(root, "batch/task")).status === "ready");

    await send(session, "tr");
    await session.screen.waitForText("Set reminder");
    await send(session, "i");
    await session.screen.waitUntil(({ text, frame }) => text.includes("> At") && frame.cursor !== null);
    await send(session, "2099-02-30 03:04");
    await session.screen.waitForText("2099-02-30 03:04");
    await send(session, ENTER);
    await session.screen.waitForText("Invalid reminder");
    expect((await todo(root, "batch/task")).reminder).toBeUndefined();
    await send(session, CTRL_X);
    await session.screen.waitForText("Reminder cleared; enter to save");
    await send(session, ENTER);
    // Status-message contract: clearing a reminder reports which todo it cleared.
    await session.screen.waitForText("Cleared reminder for /batch/task");
    await send(session, "i");
    await session.screen.waitUntil(({ text, frame }) => text.includes("> At") && frame.cursor !== null);
    await send(session, "2099-01-02 03:04");
    await session.screen.waitForText("2099-01-02 03:04");
    await send(session, ENTER);
    await session.screen.waitForText("Set reminder for /batch/task");
    expect((await todo(root, "batch/task")).reminder).toEqual({ at: new Date("2099-01-02T03:04:00").toISOString() });
    await send(session, ESCAPE);
    await session.screen.waitForText("Reminder edit cancelled");

    await send(session, "s");
    await session.screen.waitForText("Set status");
    await send(session, "back");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await todo(root, "batch/task")).status === "backlog");
    await send(session, "s");
    await session.screen.waitForText("Set status");
    await send(session, "ready");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await todo(root, "batch/task")).status === "ready");

    await send(session, "tt");
    await session.screen.waitUntil(async () => storedScheduleDate(await todo(root, "batch/task")) === todayLocalDate());
    await session.screen.waitForIdle({ quietForMs: 150 });
    await send(session, "ts");
    await session.screen.waitForText("From");
    await send(session, "\t\t");
    await session.screen.waitForText("> Repeat");
    await send(session, "i");
    await session.screen.waitForText("Editing schedule repeat");
    await send(session, "weekly mon,wed");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await scheduleOf(root, "batch/task")).repeat === "weekly mon,wed");
    await send(session, ESCAPE);
    await session.screen.waitForText("Schedule edit cancelled");
    await send(session, "tl");
    await session.screen.waitUntil(async () => (await scheduleOf(root, "batch/task")).laterCount === 1);
    await send(session, "tl");
    await session.screen.waitUntil(async () => (await scheduleOf(root, "batch/task")).laterCount === 2);

    await command(session, "blocked", "Blocked…");
    await send(session, ENTER);
    await session.screen.waitForText("i edit reason");
    await send(session, "i");
    await session.screen.waitForText("Editing blocked reason");
    await send(session, "Waiting on review");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await waitForTodoBlocked(root, "batch/task", { reason: "Waiting on review" });

    // Comments (COM-05, COM-06, COM-07): add one from the command bar, see it in the section, open it, edit its title, undo.
    await command(session, "add comment", "Add comment…");
    await send(session, ENTER);
    await session.screen.waitForText("> Summary");
    await send(session, "Reviewed the draft");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await session.screen.waitForText("Comments  1");
    await searchVisibleList(session, "Comments");
    await send(session, ENTER);
    await session.screen.waitForText("❝ Reviewed the draft");
    // Below schema 3 a comment is stored in the todo's log folder.
    const comments = await readdir(join(root, "batch", "task", "log"));
    expect(comments).toHaveLength(1);
    const commentFile = join(root, "batch", "task", "log", comments[0]!);
    expect(await readFile(commentFile, "utf8")).toContain("summary: Reviewed the draft");
    await searchVisibleList(session, "Reviewed the draft");
    await send(session, ENTER);
    await session.screen.waitForText("When");
    expect(await screen(session)).not.toContain("Author");
    await send(session, "i");
    await session.screen.waitForText("Set title");
    await send(session, new Uint8Array([0x15]));
    await send(session, "Draft approved");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await session.screen.waitForText("❝ Draft approved");
    expect(await readFile(commentFile, "utf8")).toContain("summary: Draft approved");
    await send(session, "u");
    await session.screen.waitForText("❝ Reviewed the draft");
    expect(await readFile(commentFile, "utf8")).toContain("summary: Reviewed the draft");
    expect(await readdir(join(root, "batch", "task", "log"))).toEqual(comments);
  });

  await withOri(root, "batch/task", "02-todo-backoff-restart", async (session) => {
    await command(session, "later", "Later");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await scheduleOf(root, "batch/task")).laterCount === 3);
    expect((await todo(root, "batch/one")).schedule).toBeUndefined();
  });
});
