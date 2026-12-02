import { expect, test } from "bun:test";
import { lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeTerminalClipboard } from "../lib/clipboard";
import {
  containsBasename, order, screen, searchVisibleList, send, showAsContent, waitForClipboard, waitForRoute, withOriPair, workspace,
} from "./harness";

test("T4 clipboard across processes: copy, cut text items, expanded folder, external text", async () => {
  const root = await workspace();
  await rm(process.env.ORI_CLIPBOARD_FILE!, { force: true });
  const textItems = ["moved-one.md", "moved-two.md"];
  await mkdir(join(root, "src"));
  await mkdir(join(root, "dest"));
  await mkdir(join(root, "folder"));
  await writeFile(join(root, "src", "source.txt"), "Source\n");
  await writeFile(join(root, "src", textItems[0]!), "Moved one\n");
  await writeFile(join(root, "src", textItems[1]!), "Moved two\n");
  await writeFile(join(root, "folder", textItems[0]!), "Folder note\n");
  await writeFile(join(root, "folder", "inside.txt"), "inside\n");
  await order(root, ["src", "dest", "folder"]);
  await order(join(root, "src"), ["source.txt", ...textItems]);
  await order(join(root, "folder"), [textItems[0]!, "inside.txt"]);
  await showAsContent(join(root, "src"), textItems);
  await showAsContent(join(root, "folder"), [textItems[0]!]);

  await withOriPair(root, "src", "dest", async (source, destination) => {
    await send(source, "y", "y");
    await waitForClipboard(source, "source.txt");
    await send(destination, "p");
    await destination.screen.waitUntil(async () => (await readdir(join(root, "dest"))).includes("source.txt"), { timeoutMs: 15_000 });
    expect(await readFile(join(root, "dest", "source.txt"), "utf8")).toBe("Source\n");

    await send(source, "j", "J", "d", "d");
    await source.screen.waitForText("Cut 2 entries");
    for (const textItem of textItems) await expect(lstat(join(root, "src", textItem))).rejects.toThrow();
    expect(await containsBasename(join(root, ".ori", "trash"), textItems[0]!)).toBe(true);
    await waitForClipboard(source, textItems[0]!);
    await send(destination, "p");
    await destination.screen.waitUntil(async () => (await readdir(join(root, "dest"))).includes(textItems[1]!), { timeoutMs: 15_000 });
    expect(await readFile(join(root, "dest", textItems[0]!), "utf8")).toBe("Moved one\n");
    expect(await readFile(join(root, "dest", textItems[1]!), "utf8")).toBe("Moved two\n");

    await send(source, ",");
    await waitForRoute(source, root, "");
    await searchVisibleList(source, "folder/");
    await send(source, "l");
    await source.screen.waitForText("Folder note");
    await send(source, "d", "d");
    await source.screen.waitForText("Cut 1 entry");
    await expect(lstat(join(root, "folder"))).rejects.toThrow();
    await send(destination, "p");
    await destination.screen.waitUntil(async () => (await readdir(join(root, "dest"))).includes("folder"), { timeoutMs: 15_000 });
    expect(await readFile(join(root, "dest", "folder", "inside.txt"), "utf8")).toBe("inside\n");
    // The source folds the folder it cut in a second write, which can reach the destination a poll later.
    await destination.screen.waitForText("▸ folder/");

    await searchVisibleList(source, "src/");
    await send(source, "y", "y");
    await waitForClipboard(source, "src");
    writeTerminalClipboard("External one\nExternal two\n", undefined, "external");
    await send(destination, "p");
    await destination.screen.waitUntil(async () => {
      const texts = await Promise.all((await readdir(join(root, "dest"))).filter((name) => name.endsWith(".md") && !textItems.includes(name))
        .map((name) => readFile(join(root, "dest", name), "utf8")));
      return texts.includes("External one\n") && texts.includes("External two\n");
    });
    expect((await readdir(join(root, "dest"))).includes("src")).toBe(false);
  });
}, 30_000);
