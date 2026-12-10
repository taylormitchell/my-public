import { expect, test } from "bun:test";
import { chmod, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ALT_J, ALT_K, BACKSPACE, CTRL_K, CTRL_R, ENTER, ESCAPE, RIGHT, TAB, command, directoryOrder, order, screen, searchVisibleList, send, showAsContent, todo, todoFile, waitForRoute, waitForCreated, withOri, workspace,
} from "./harness";

test("T6 conflict and recovery: stale edits keep the draft and external changes", async () => {
  const root = await workspace();
  await mkdir(join(root, "notes"));
  await writeFile(join(root, "note.txt"), "first\nsecond\n");
  await writeFile(join(root, "note.md"), "Original text\n");
  await mkdir(join(root, "broken"));
  await writeFile(join(root, "broken", ".ori.json"), "{broken");
  await writeFile(join(root, "notes", "blank.md"), "\n");
  await order(root, ["note.txt", "note.md", "broken", "notes"]);
  await order(join(root, "notes"), ["blank.md"]);
  await showAsContent(root, ["note.md"]);
  await showAsContent(join(root, "notes"), ["blank.md"]);

  await withOri(root, undefined, "06-conflict-file-and-metadata", async (session) => {
    const listing = await screen(session);
    expect(listing).toContain("Invalid directory metadata");
    await searchVisibleList(session, "broken");
    await send(session, "m");
    await session.screen.waitForText("Move /broken");
    await send(session, ESCAPE);
    await session.screen.waitForText("Picker closed");
    await send(session, "x");
    await session.screen.waitForText("Complete is unavailable here");
    expect((await lstat(join(root, "broken"))).isDirectory()).toBe(true);

    await searchVisibleList(session, "note.txt");
    await send(session, ENTER);
    await waitForRoute(session, root, "note.txt");
    await send(session, "i");
    await session.screen.waitForText("Editing file line");
    await writeFile(join(root, "note.txt"), "external first\nexternal second\n");
    await send(session, ENTER);
    await session.screen.waitForText("File changed outside Ori; edit was not applied.");
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("external first\nexternal second\n");
    await send(session, BACKSPACE, BACKSPACE, BACKSPACE, BACKSPACE, BACKSPACE, BACKSPACE);
    await session.screen.waitForText("Draft cancelled");
    expect(await screen(session)).toContain("external first");
    await send(session, "j", "J");
    await session.screen.waitForText("2 selected");
    await writeFile(join(root, "note.txt"), "inserted\nexternal first\nexternal second\n");
    await send(session, ">", ">");
    await session.screen.waitForText("File changed outside Ori; edit was not applied.");
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("inserted\nexternal first\nexternal second\n");
  });

  await withOri(root, undefined, "06-conflict-text-item-draft", async (session) => {
    await searchVisibleList(session, "Original text");
    await send(session, ENTER);
    await session.screen.waitForText("Editing directory text entry");
    await send(session, "My draft");
    await writeFile(join(root, "note.md"), "External text\n");
    await send(session, ESCAPE);
    await session.screen.waitForText("File changed outside Ori; edit was not applied.");
    expect(await readFile(join(root, "note.md"), "utf8")).toBe("External text\n");
    expect(await screen(session)).toContain("My draft");
    expect(await directoryOrder(root, "")).toEqual(["note.txt", "note.md", "broken", "notes"]);
  });

  await withOri(root, "notes", "06-conflict-blank-replacement", async (session) => {
    await send(session, ENTER);
    await session.screen.waitForText("Editing directory text entry");
    await send(session, "Changed", "u");
    expect(await screen(session)).toContain("Changedu");
    await send(session, CTRL_K);
    await session.screen.waitForText("Command › ");
    await send(session, "undo");
    await session.screen.waitForText("Command › undo");
    await send(session, ENTER);
    await session.screen.waitForText("Undid");
    expect(await readFile(join(root, "notes", "blank.md"), "utf8")).toBe("\n");
    await send(session, CTRL_R);
    await session.screen.waitForText("Redid");
    expect(await readFile(join(root, "notes", "blank.md"), "utf8")).toBe("Changedu\n");
    await send(session, "u");
    await session.screen.waitForText("Undid");
    expect(await readFile(join(root, "notes", "blank.md"), "utf8")).toBe("\n");

    await send(session, ENTER);
    await session.screen.waitForText("Editing directory text entry");
    await send(session, "/");
    await session.screen.waitForText("Slash commands opened");
    await send(session, "file");
    await session.screen.waitForText("▍ File");
    await send(session, ENTER);
    await session.screen.waitForText("Replacing blank text item with file");
    await send(session, "replacement.txt");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await writeFile(join(root, "notes", "blank.md"), "External update\n");
    await send(session, ESCAPE);
    await session.screen.waitForText("The blank text item changed before replacement");
    expect(await readFile(join(root, "notes", "blank.md"), "utf8")).toBe("External update\n");
    expect(await screen(session)).toContain("replacement.txt");
    await expect(lstat(join(root, "notes", "replacement.txt"))).rejects.toThrow();

    await send(session, CTRL_K);
    await session.screen.waitForText("Command › ");
    await send(session, "discard replacement");
    await session.screen.waitForText("Command › discard replacement");
    await session.screen.waitForText("Discard replacement");
    await send(session, ENTER);
    await session.screen.waitForText("Replacement discarded; original text item kept");
    expect(await readFile(join(root, "notes", "blank.md"), "utf8")).toBe("External update\n");
    await expect(lstat(join(root, "notes", "replacement.txt"))).rejects.toThrow();
    expect(await directoryOrder(root, "notes")).toEqual(["blank.md"]);
  });
});

test("T7 queries: save a filter, own entries with results, insertion, manual order, stale index", async () => {
  const root = await workspace({ viewParent: "views" });
  await mkdir(join(root, "views"));
  await todoFile(root, "alpha", "Alpha task");
  await todoFile(root, "beta", "Beta task");
  await writeFile(join(root, "note.md"), "A note\n");
  await order(root, ["alpha", "beta", "note.md", "views"]);

  await withOri(root, undefined, "07-queries", async (session) => {
    await send(session, "f");
    await session.screen.waitForText("Filter › ");
    expect(await screen(session)).toContain("[✗] status: done");
    await send(session, "todo");
    await session.screen.waitForText("type:todo");
    await send(session, TAB, ENTER);
    await session.screen.waitForText("Workspace settings saved");
    const filtered = await screen(session);
    expect(filtered).toContain("Alpha task");
    expect(filtered).not.toContain("note.md");
    expect(filtered).toContain("2 filtered · show");
    expect(JSON.parse(await readFile(join(root, ".ori", "settings.json"), "utf8"))).toMatchObject({
      filter: "-status:done -status:closed -status:completed -status:answered -status:withdrawn type:todo",
    });

    await command(session, "save view", "Save view as query…");
    await send(session, ENTER);
    await session.screen.waitForText("Save query ");
    await send(session, "ready-only");
    await session.screen.waitForIdle({ quietForMs: 100 });
    await send(session, ENTER);
    await waitForRoute(session, root, "views/ready-only");
    expect(await readFile(join(root, "views", "ready-only", ".ori.json"), "utf8")).toContain('"query": "type:todo"');
    await session.screen.waitForText("Beta task");

    await command(session, "edit filters", "Edit filters…");
    await send(session, ENTER);
    await session.screen.waitForText("Query › ");
    expect(await screen(session)).toContain("[✓] type: todo");
    await send(session, "ready");
    await session.screen.waitForText("status:ready");
    await send(session, TAB, ENTER);
    await session.screen.waitUntil(async () =>
      (await readFile(join(root, "views", "ready-only", ".ori.json"), "utf8")).includes('"query": "type:todo status:ready"'));

  });

  const settingsPath = join(root, ".ori", "settings.json");
  const { filter: _filter, ...unfiltered } = JSON.parse(await readFile(settingsPath, "utf8"));
  await writeFile(settingsPath, JSON.stringify(unfiltered));
  await withOri(root, "views/ready-only", "07-query-entries", async (session) => {
    const view = join(root, "views", "ready-only");
    await send(session, "n");
    await session.screen.waitUntil(({ frame }) => frame.cursor !== null);
    await send(session, BACKSPACE, "Own note", ESCAPE);
    await waitForCreated(session, async () => (await readdir(view)).some((name) => name.endsWith(".md")));
    const own = (await readdir(view)).filter((name) => name.endsWith(".md"));
    expect(own).toHaveLength(1);
    expect(await readFile(join(view, own[0]!), "utf8")).toBe("Own note\n");
    const listed = await screen(session);
    expect(listed).not.toContain("Contents");
    expect(listed).not.toContain("Results");
    expect(listed).toContain("Alpha task");

    await searchVisibleList(session, "Beta task");
    await send(session, ALT_K);
    await session.screen.waitUntil(async () => {
      const metadata = await directoryOrder(root, "views/ready-only");
      return metadata.includes("/beta") && metadata.indexOf("/beta") < metadata.indexOf("/alpha");
    });
    await send(session, "o");
    await session.screen.waitUntil(({ frame }) => frame.cursor !== null);
    await send(session, BACKSPACE, "After beta", ESCAPE);
    await waitForCreated(session, async () => {
      const order = await directoryOrder(root, "views/ready-only");
      return (await readFile(join(view, order[order.indexOf("/beta") + 1]!), "utf8")) === "After beta\n";
    });
    const placed = await directoryOrder(root, "views/ready-only");
    expect(await readFile(join(view, placed[placed.indexOf("/beta") + 1]!), "utf8")).toBe("After beta\n");

    await command(session, "clear manual order", "Clear manual order");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => !(await readFile(join(view, ".ori.json"), "utf8")).includes("/beta"));
    await send(session, "u");
    await session.screen.waitUntil(async () => (await readFile(join(view, ".ori.json"), "utf8")).includes("/beta"));

    const unreadablePath = join(root, "unreadable.md");
    await writeFile(unreadablePath, "not readable during index refresh\n");
    await chmod(unreadablePath, 0);
    try {
      await command(session, "refresh index", "Refresh index");
      await send(session, ENTER);
      await session.screen.waitForText("Results may be stale — index refresh failed", { timeoutMs: 15_000 });
      expect(await screen(session)).toContain("Alpha task");
    } finally {
      await chmod(unreadablePath, 0o600);
    }
    await command(session, "refresh index", "Refresh index");
    await send(session, ENTER);
    await session.screen.waitUntil(async ({ text }) => !text.includes("Results may be stale"), { timeoutMs: 15_000 });

    await send(session, "n");
    await session.screen.waitUntil(({ frame }) => frame.cursor !== null);
    await send(session, BACKSPACE, "# Morning", ESCAPE);
    await waitForCreated(session, async () => {
      const notes = (await readdir(view)).filter((name) => name.endsWith(".md"));
      return (await Promise.all(notes.map((name) => readFile(join(view, name), "utf8")))).includes("# Morning\n");
    });
    await searchVisibleList(session, "# Morning");
    await send(session, ".");
    await session.screen.waitUntil(({ text }) => text.includes(`${view} # Morning`));
  });

  await todoFile(root, "alpha/leg", "Leg one");
  await withOri(root, undefined, "07-todo-query", async (session) => {
    await searchVisibleList(session, "Alpha task");
    await send(session, RIGHT);
    await session.screen.waitForText("Leg one");
    expect(await screen(session)).not.toContain("⌕");

    await command(session, "add query", "Add query…");
    await send(session, ENTER);
    await session.screen.waitForText("query:");
    await send(session, "type:todo", ENTER);
    // A todo result has no parent chip (PRE-04), so the saved query shows in the folder's metadata.
    const saved = async () => (await readFile(join(root, "alpha", ".ori.json"), "utf8").catch(() => "")).includes('"query"');
    await session.screen.waitUntil(async ({ text }) => text.includes("Leg one") && await saved());
    expect(JSON.parse(await readFile(join(root, "alpha", ".ori.json"), "utf8"))).toMatchObject({ type: "todo", query: "type:todo" });

    await command(session, "remove query", "Remove query");
    await send(session, ENTER);
    await session.screen.waitUntil(async ({ text }) => text.includes("Leg one") && !await saved());
    expect(JSON.parse(await readFile(join(root, "alpha", ".ori.json"), "utf8"))).not.toHaveProperty("query");
  });

  // A grouped query fills what is made in a group and writes a group's value on a row moved into it (QRY-13, LAY-23, LAY-24).
  await writeFile(join(root, "beta", ".ori.json"), `${JSON.stringify({ type: "todo", id: "beta-id", title: "Beta task", status: "active" })}\n`);
  await rm(join(root, "alpha", "leg"), { recursive: true });
  await rm(join(root, ".ori", "cache"), { recursive: true, force: true });
  await mkdir(join(root, "views", "by-status"));
  await writeFile(join(root, "views", "by-status", ".ori.json"), JSON.stringify({ query: "type:todo", group: "status" }));
  await withOri(root, "views/by-status", "07-group-fill", async (session) => {
    await session.screen.waitForText("Alpha task");
    await searchVisibleList(session, "Beta task");
    await send(session, "o");
    await session.screen.waitUntil(({ frame }) => frame.cursor !== null);
    await send(session, "Gamma task", ESCAPE);
    await waitForCreated(session, async () => (await todo(root, "gamma-task")).status === "active");

    await searchVisibleList(session, "Alpha task");
    const text = await screen(session);
    await send(session, text.indexOf("Alpha task") > text.indexOf("Beta task") ? ALT_K : ALT_J);
    await session.screen.waitUntil(async () => (await todo(root, "alpha")).status === "active");
    await send(session, "u");
    await session.screen.waitUntil(async () => (await todo(root, "alpha")).status === "ready");
  });

  await mkdir(join(root, "loose"));
  for (const name of ["a", "b", "c"]) await writeFile(join(root, "loose", `${name}.md`), `Note ${name}\n`);
  await withOri(root, "loose", "07-saved-sort", async (session) => {
    const first = async () => {
      const text = await screen(session);
      return ["a.md", "b.md", "c.md"].reduce((best, note) => (text.indexOf(note) < text.indexOf(best) ? note : best));
    };
    await session.screen.waitForText("c.md");
    expect(await first()).toBe("a.md");

    await command(session, "add sort", "Add sort");
    await send(session, ENTER);
    await session.screen.waitForText("sort:");
    await send(session, "-name", ENTER);
    await session.screen.waitUntil(async () => (await first()) === "c.md");
    expect(JSON.parse(await readFile(join(root, "loose", ".ori.json"), "utf8"))).toMatchObject({ sort: "-name" });

    await send(session, "u");
    await session.screen.waitUntil(async () => (await first()) === "a.md");
    expect(JSON.parse(await readFile(join(root, "loose", ".ori.json"), "utf8").catch(() => "{}"))).not.toHaveProperty("sort");
  });
});
