import { expect, test } from "bun:test";
import { lstat, mkdir, readFile, readdir, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { waitForPickerOption } from "./picker";
import {
  ALT_J, ALT_K, BACKSPACE, CTRL_R, ENTER, ESCAPE, SHIFT_TAB, TAB, command, containsBasename, directoryOrder, order, screen, searchVisibleList, send, todo, todoFile, waitForCursorRow, waitForFocusedPlacement, waitForRoute, withOri, workspace,
} from "./harness";

test("T3 organize: range reorder, move, undo and redo, indent, outdent, edge pop-out, rename", async () => {
  const root = await workspace();
  for (const name of ["inbox", "archive", "tree", "old/child"]) await mkdir(join(root, name), { recursive: true });
  await mkdir(join(root, "tree", "folder"));
  await mkdir(join(root, "outer", "inner"), { recursive: true });
  for (const name of ["one", "two", "three"]) await todoFile(root, `inbox/${name}`, name);
  await writeFile(join(root, "inbox", "item.txt"), "durable source\n");
  await writeFile(join(root, "tree", "note.txt"), "durable text\n");
  await writeFile(join(root, "tree", "after.txt"), "after\n");
  await writeFile(join(root, "outer", "inner", "note.txt"), "Nested text\n");
  await writeFile(join(root, "outer", "inner", "keep.txt"), "Keep this child\n");
  await writeFile(join(root, "old", "child", "note.txt"), "durable note\n");
  await order(root, ["inbox", "archive", "tree", "outer", "old"]);
  await order(join(root, "inbox"), ["one", "two", "three", "item.txt"]);
  await order(join(root, "archive"), []);
  await order(join(root, "tree", "folder"), []);
  await order(join(root, "tree"), ["folder", "note.txt", "after.txt"]);
  await order(join(root, "outer"), ["inner"]);
  await order(join(root, "outer", "inner"), ["note.txt", "keep.txt"]);
  await order(join(root, "old"), ["child"]);
  await order(join(root, "old", "child"), ["note.txt"]);

  await withOri(root, "inbox", "03-organize-move", async (session) => {
    await send(session, "J");
    await session.screen.waitForText("2 selected");
    await send(session, "J");
    await session.screen.waitForText("3 selected");
    await send(session, "K");
    await session.screen.waitForText("2 selected");
    await send(session, ALT_J);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "inbox"))[0] === "three");
    expect(await directoryOrder(root, "inbox")).toEqual(["three", "one", "two", "item.txt"]);
    await send(session, "m");
    await session.screen.waitForText("directories + todos");
    await send(session, "archive");
    await waitForPickerOption(session, "› ", "archive", "archive  archive · folder");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "archive")).join() === "one,two");
    expect(await directoryOrder(root, "inbox")).toEqual(["three", "item.txt"]);
    expect(await lstat(join(root, "archive", "one", ".ori.json"))).toBeDefined();

    await send(session, "u");
    await session.screen.waitForText("Undid");
    expect(await directoryOrder(root, "inbox")).toHaveLength(4);
    expect(await directoryOrder(root, "archive")).toEqual([]);
    await send(session, CTRL_R);
    await session.screen.waitForText("Redid");
    expect(await directoryOrder(root, "archive")).toEqual(["one", "two"]);

    await searchVisibleList(session, "item.txt");
    await command(session, "move and leave link", "Move and leave link…");
    await send(session, ENTER);
    await session.screen.waitForText("directories + todos");
    await send(session, "archive");
    await waitForPickerOption(session, "› ", "archive", "archive  archive · folder");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await lstat(join(root, "inbox", "item.txt")).catch(() => null))?.isSymbolicLink() === true);
    expect(await readlink(join(root, "inbox", "item.txt"))).toBe("../archive/item.txt");
    expect(await readFile(join(root, "archive", "item.txt"), "utf8")).toBe("durable source\n");
  });

  await withOri(root, "tree", "03-organize-indent", async (session) => {
    await send(session, "j", TAB);
    await session.screen.waitUntil(({ text }) => /└\s+▯ note\.txt/.test(text));
    expect(await directoryOrder(root, "tree/folder")).toEqual(["note.txt"]);
    expect(await directoryOrder(root, "tree")).not.toContain("note.txt");
    await send(session, SHIFT_TAB);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "tree")).includes("note.txt"));
    expect((await directoryOrder(root, "tree")).slice(0, 3)).toEqual(["folder", "note.txt", "after.txt"]);
    await expect(lstat(join(root, "tree", "folder", "note.txt"))).rejects.toThrow();
  });

  await withOri(root, undefined, "03-organize-edge-pop", async (session) => {
    await searchVisibleList(session, "outer/");
    await send(session, "l");
    await session.screen.waitForText("inner/");
    await send(session, "j", "l");
    await session.screen.waitForText("keep.txt");
    await send(session, "j", ALT_J);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "outer/inner"))[0] === "keep.txt");
    await send(session, ALT_K);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "outer/inner"))[0] === "note.txt");
    await waitForFocusedPlacement(session, "▯ note.txt", 2, "Reordered 1 entry");
    await send(session, ALT_K);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "outer")).includes("note.txt"));
    expect(await directoryOrder(root, "outer")).toEqual(["note.txt", "inner"]);
    expect(await readFile(join(root, "outer", "note.txt"), "utf8")).toBe("Nested text\n");
    expect(await screen(session)).toContain("keep.txt");
    await send(session, "z", "v");
    await session.screen.waitUntil(({ text }) => !text.includes("keep.txt"));
    await session.screen.waitUntil(async () => (await readFile(join(root, ".ori/cache/last-location.json"), "utf8")).includes('"layout": "list"'));
  });

  await withOri(root, undefined, "03-organize-list-layout", async (session) => {
    await session.screen.waitForText("outer/");
    expect(await screen(session)).not.toContain("keep.txt");
    await send(session, "z", "v");
    await session.screen.waitForText("keep.txt");
  });

  await withOri(root, "tree", "03-organize-item-display", async (session) => {
    await searchVisibleList(session, "after.txt");
    await command(session, "show as content", "Show as content");
    await send(session, ENTER);
    await session.screen.waitForText("1 after");
    const stored = async () => JSON.parse(await readFile(join(root, "tree", ".ori.json"), "utf8")).display;
    await session.screen.waitUntil(async () => (await stored())?.items?.["after.txt"] === "content");
    await send(session, "u");
    await session.screen.waitUntil(({ text }) => !text.includes("1 after"));
    await session.screen.waitUntil(async () => await stored() === undefined);
  });

  await mkdir(join(root, "shelf"));
  await writeFile(join(root, "shelf", "note.md"), "Text item words\n");
  await writeFile(join(root, "shelf", "one.md"), "first body\nnext line\n");
  await writeFile(join(root, "shelf", "two.md"), "second body\n");
  await writeFile(join(root, "shelf", ".ori.json"), JSON.stringify({ order: ["note.md", "one.md", "two.md"], display: { items: { "note.md": "content", "two.md": "file" } } }));

  await withOri(root, "shelf", "03-organize-display-text-item-and-default", async (session) => {
    const stored = async () => JSON.parse(await readFile(join(root, "shelf", ".ori.json"), "utf8")).display;
    await session.screen.waitForText("Text item words");
    expect(await screen(session)).not.toContain("note.md");
    await command(session, "show as file", "Show as file");
    await send(session, ENTER);
    await session.screen.waitForText("note.md");
    await session.screen.waitUntil(async () => (await stored()).items["note.md"] === undefined);
    expect(await readFile(join(root, "shelf", "note.md"), "utf8")).toBe("Text item words\n");
    await send(session, "u");
    await session.screen.waitUntil(({ text }) => text.includes("Text item words") && !text.includes("note.md"));
    await session.screen.waitUntil(async () => (await stored()).items["note.md"] === "content");

    await command(session, "show markdown as content", "Show Markdown as content here");
    await send(session, ENTER);
    await session.screen.waitForText("1 first body");
    await session.screen.waitUntil(async () => (await stored()).default === "content");
    expect(await stored()).toEqual({ default: "content", items: { "two.md": "file" } });
    expect(await screen(session)).not.toContain("second body");
    await send(session, "u");
    await session.screen.waitUntil(({ text }) => !text.includes("1 first body"));
    await session.screen.waitUntil(async () => (await stored()).default === undefined);
    expect(await stored()).toEqual({ items: { "note.md": "content", "two.md": "file" } });
  });

  await mkdir(join(root, "standard"));
  await withOri(root, "standard", "03-organize-standard-files", async (session) => {
    const display = async () => JSON.parse(await readFile(join(root, "standard", ".ori.json"), "utf8")).display;
    await send(session, "n");
    await session.screen.waitForText("New text item");
    await send(session, "# Plan", ENTER);
    await send(session, "First line", ENTER, "Second line", ESCAPE);
    await session.screen.waitUntil(async () => (await readdir(join(root, "standard"))).includes("second-line.md") && Boolean((await display())?.items?.["second-line.md"]));
    expect((await display()).items).toEqual({ "plan.md": "content", "first-line.md": "content", "second-line.md": "content" });
    await session.screen.waitForText("Plan");
    await send(session, "g", "g", "j");
    await command(session, "show as file", "Show as file");
    await send(session, ENTER);
    await session.screen.waitForText("plan.md");
    await send(session, "u");
    await session.screen.waitUntil(({ text }) => !text.includes("plan.md"));
    await send(session, "j");
    await command(session, "rename file", "Rename file");
    await send(session, ENTER);
    await session.screen.waitForText("Rename /standard/first-line.md");
    await send(session, ...Array.from("first-line.md", () => BACKSPACE), "kept.md", ESCAPE);
    await session.screen.waitUntil(async () => (await readdir(join(root, "standard"))).includes("kept.md"));
    await session.screen.waitForText("First line");
    await send(session, "z", "v");
    await session.screen.waitForText("second-line.md");
    await send(session, "z", "v");
  });

  await withOri(root, "old", "03-organize-rename", async (session) => {
    // The cursor starts on the only entry.
    await send(session, ENTER);
    await waitForRoute(session, root, "old/child");
    await send(session, "[");
    await waitForRoute(session, root, "old");
    await send(session, "k", "i");
    await session.screen.waitForText("Rename /old");
    await send(session, BACKSPACE, BACKSPACE, BACKSPACE, "new", ESCAPE);
    await session.screen.waitUntil(async () => (await readdir(root)).includes("new"));
    expect(await readFile(join(root, "new", "child", "note.txt"), "utf8")).toBe("durable note\n");
    await expect(lstat(join(root, "old"))).rejects.toThrow();
    await waitForRoute(session, root, "new");
    await send(session, "g", "g", "i");
    await session.screen.waitForText("Rename /new");
    await send(session, ESCAPE);
    await session.screen.waitUntil(({ frame }) => frame.cursor === null);
    await send(session, "]");
    await waitForRoute(session, root, "new/child");
    await send(session, "[");
    await waitForRoute(session, root, "new");
    expect((await screen(session)).split("\n")[0]).not.toContain("old");
  });
});

test("T5 remove and Trash: links keep targets, cursor lands on a neighbour, restore and delete", async () => {
  const root = await workspace();
  await mkdir(join(root, "tree", "parent", "child"), { recursive: true });
  await mkdir(join(root, "items"));
  await writeFile(join(root, "tree", "parent", "child", "note.txt"), "Trash journey\n");
  await todoFile(root, "target", "Target");
  for (const name of ["one", "two", "three", "four"]) await todoFile(root, `items/${name}`, name);
  await symlink("../target", join(root, "items", "link"));
  await order(root, ["tree", "items", "target"]);
  await order(join(root, "tree"), ["parent"]);
  await order(join(root, "tree", "parent"), ["child"]);
  await order(join(root, "tree", "parent", "child"), ["note.txt"]);
  await order(join(root, "items"), ["one", "two", "three", "four", "link"]);

  await withOri(root, "tree", "05-remove-trash", async (session) => {
    await send(session, "l");
    await session.screen.waitForText("child/");
    await send(session, "j", "l");
    await session.screen.waitForText("note.txt");
    await send(session, "j", " ");
    await session.screen.waitForText("Trash journey");
    await send(session, "k", "k");
    await command(session, "remove", "Remove (Delete item)");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await readdir(join(root, "tree"))).every((name) => name !== "parent"));
    expect(await screen(session)).not.toContain("Item not found");
    expect(await containsBasename(join(root, ".ori", "trash"), "note.txt")).toBe(true);

    await command(session, "open trash", "Open trash");
    await send(session, ENTER);
    await session.screen.waitForText("Trash · 1 entries");
    await session.screen.waitForText("parent · Delete");
    await send(session, ENTER);
    await session.screen.waitForText("Preview · directory");
    await send(session, ESCAPE);
    await session.screen.waitForText("Trash preview closed");
    await send(session, "r");
    await session.screen.waitForText("Restored 1 entries");
    expect(await readFile(join(root, "tree", "parent", "child", "note.txt"), "utf8")).toBe("Trash journey\n");

    await send(session, ESCAPE);
    await session.screen.waitForText("Trash closed");
    await command(session, "remove", "Remove (Delete item)");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await readdir(join(root, "tree"))).every((name) => name !== "parent"));
    await command(session, "open trash", "Open trash");
    await send(session, ENTER);
    await session.screen.waitForText("Trash · 1 entries");
    await send(session, "d");
    await session.screen.waitForText("Choose Cancel or Delete permanently");
    await send(session, ENTER);
    await session.screen.waitForText("Permanent deletion cancelled");
    expect(await screen(session)).toContain("parent · Delete");
    await send(session, "d", "j", ENTER);
    await session.screen.waitForText("Permanently deleted 1 entries");
    expect(await containsBasename(join(root, ".ori", "trash"), "parent")).toBe(false);
    await expect(lstat(join(root, "tree", "parent"))).rejects.toThrow();
  });

  await withOri(root, "items", "05-remove-cursor", async (session) => {
    await send(session, "J");
    await session.screen.waitForText("2 selected");
    await command(session, "remove 2", "Remove 2 (Delete item)");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => (await directoryOrder(root, "items")).join() === "three,four,link");
    await waitForCursorRow(session, "three");
    await send(session, ENTER);
    await waitForRoute(session, root, "items/three");
    await send(session, "[");
    await waitForRoute(session, root, "items");

    await send(session, "G");
    await command(session, "remove", "Remove (Delete link)");
    await send(session, ENTER);
    await session.screen.waitUntil(async () => !(await directoryOrder(root, "items")).includes("link"));
    expect(await todo(root, "target")).toMatchObject({ title: "Target" });
    expect(await containsBasename(join(root, ".ori", "trash"), "link")).toBe(true);
    await waitForCursorRow(session, "four");
    await send(session, ENTER);
    await waitForRoute(session, root, "items/four");
  });
});
