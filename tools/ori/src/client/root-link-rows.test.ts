import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { expect, test } from "bun:test";
import { createOriApplication } from "../server/app";
import type { OriDirectory, OriItem } from "./types";
import type { Row, RowState } from "./rows";
import { directoryRows } from "./view";

test("an expanded link to the root lists the root's entries, and stops where the root is already open above it", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-root-link-rows-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "notes"));
  await writeFile(join(root, "welcome.md"), "welcome\n");
  const application = createOriApplication({ root });
  const post = async <T>(path: string, body: unknown): Promise<T> => (await application.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })).json() as Promise<T>;
  try {
    await post("/symlink/create", { parentPath: "notes", targetPath: "", name: "home" });
    await post("/symlink/create", { parentPath: "", targetPath: "", name: "self" });
    const rootItem = await post<OriItem>("/get", { path: "" });
    const notesItem = await post<OriItem>("/get", { path: "notes" });
    const listings = { "": await post<OriDirectory>("/list", { path: "" }), notes: await post<OriDirectory>("/list", { path: "notes" }) };
    const state = (expandedRows: Record<string, string>): RowState => ({
      collapsedHeadings: {}, contentByPath: {}, directoriesByPath: listings, expandedRows,
      itemsByPath: { "": rootItem, notes: notesItem }, queriesByPath: {}, revealedCollections: {}, revealedFileRows: {}, showHidden: false, todoProperties: true,
    });
    const text = (rows: Row[]) => rows.map((row) => row.kind === "item" ? `item:${row.item.path || "."}` : row.kind === "detail" ? `detail:${row.value}` : row.kind);

    const fromNotes = text(directoryRows(state({ "directory:notes:entry:notes/home": "" }), "notes"));
    expect(fromNotes).toEqual(expect.arrayContaining(["item:.", "item:notes", "item:welcome.md"]));

    const fromRoot = directoryRows(state({ "directory::entry:self": "", "directory::entry:notes": "notes", "directory:notes:entry:notes/home": "" }), "");
    expect(text(fromRoot).filter((row) => row === "detail:Already shown above")).toHaveLength(2);
    expect(fromRoot.length).toBeLessThan(20);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("an expanded link shows its file's metadata, one detail row per line", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-link-metadata-rows-"));
  await mkdir(join(root, ".ori"));
  await writeFile(join(root, "Quote Leap.uri"), "https://example.com/quote-leap\n# title: Quote Leap | Andy\n# selection: first\n# selection:\n# selection: second\n# saved by hand\n");
  const application = createOriApplication({ root });
  try {
    const listing = await (await application.app.request("/list", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "" }) })).json() as OriDirectory;
    const link = listing.entries.find((entry) => entry.name === "Quote Leap.uri")!;
    expect(link.link?.uri).toBe("https://example.com/quote-leap");
    const state: RowState = {
      collapsedHeadings: {}, contentByPath: {}, directoriesByPath: { "": listing }, expandedRows: { "directory::entry:Quote Leap.uri": "" },
      itemsByPath: {}, queriesByPath: {}, revealedCollections: {}, revealedFileRows: {}, showHidden: false, todoProperties: true,
    };
    const details = directoryRows(state, "").flatMap((row) => row.kind === "detail" ? [`${row.label}|${row.value}`] : []);
    expect(details).toEqual(["Title|Quote Leap | Andy", "Selection|first", "|second"]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
