import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication, createOriDependencies } from "./app";
import { readWorkspaceSettings, remapWorkspaceDestinations, remapWorkspacePathState, updateWorkspaceSettings } from "./settings";
import { readViewState, remapViewState, updateViewState } from "./view-state";
import { WorkspaceItemPathSchema } from "./settings-schema";

test("workspace destination paths remain exact and cannot escape the root", () => {
  expect(WorkspaceItemPathSchema.parse("")).toBe("");
  expect(WorkspaceItemPathSchema.parse("notes/folder ")).toBe("notes/folder ");
  for (const path of ["../outside", "/outside", "notes/", "notes//folder", "notes/../outside", "notes\\folder"]) {
    expect(WorkspaceItemPathSchema.safeParse(path).success).toBe(false);
  }
});

test("deduplicates configured OpenCode service IDs", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-settings-"));
  try {
    await mkdir(join(root, ".ori"));
    await writeFile(
      join(root, ".ori", "settings.json"),
      JSON.stringify({
        integrations: {
          opencode: {
            servers: ["my-pc", "my-pc", "my-server"],
          },
        },
      }),
    );

    expect((await readWorkspaceSettings(root)).opencodeServers).toEqual([
      "my-pc",
      "my-server",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("shared settings and disclosure preserve independent edits and follow a renamed destination", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-settings-"));
  try {
    await mkdir(join(root, ".ori"));
    await writeFile(join(root, ".ori/settings.json"), JSON.stringify({
      notesParent: "notes",
      custom: { keep: true },
      integrations: { custom: true, opencode: { servers: [], custom: "keep" } },
    }));
    await Promise.all([
      updateWorkspaceSettings(root, { todoParent: "todo" }),
      updateWorkspaceSettings(root, { opencodeServers: ["my-pc"] }),
      updateViewState(root, { entries: [{ hostKind: "directory", hostPath: "notes", path: "notes/assets", expanded: true }] }),
      updateViewState(root, { entries: [{ hostKind: "directory", hostPath: "notes", path: "notes/heading.md", folded: true }] }),
      updateViewState(root, { metadata: [{ path: "notes/assets", expanded: false }, { path: "todo/a", expanded: false }] }),
    ]);
    await updateViewState(root, { metadata: [{ path: "todo/a", expanded: true }] });
    await updateWorkspaceSettings(root, { notesParent: "journal" }, { notesParent: "notes" });
    await expect(updateWorkspaceSettings(root, { notesParent: "overwritten" }, { notesParent: "notes" })).rejects.toThrow("changed elsewhere");
    await expect(updateWorkspaceSettings(root, { notesParent: "../outside" })).rejects.toThrow();
    await expect(updateViewState(root, {
      entries: [{ hostKind: "directory", hostPath: "notes", path: "notes/folder", expanded: true, folded: true }],
    })).rejects.toThrow("expanded and folded");
    await remapWorkspacePathState(root, "notes", "journal");
    await remapWorkspaceDestinations(root, "journal", "archive/journal");
    await remapWorkspacePathState(root, "journal", "archive/journal");
    const settings = await readWorkspaceSettings(root);
    expect(settings.notesParent).toBe("archive/journal");
    expect(settings.todoParent).toBe("todo");
    expect(settings.opencodeServers).toEqual(["my-pc"]);
    const stored: unknown = JSON.parse(await readFile(join(root, ".ori/settings.json"), "utf8"));
    expect(stored).toMatchObject({ custom: { keep: true }, integrations: { custom: true, opencode: { custom: "keep" } } });
    expect((await readViewState(root)).entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ hostPath: "archive/journal", path: "archive/journal/assets", expanded: true }),
      expect.objectContaining({ hostPath: "archive/journal", path: "archive/journal/heading.md", folded: true }),
    ]));
    expect((await readViewState(root)).collapsedMetadata).toEqual(["archive/journal/assets"]);
    expect((await readViewState(root)).expandedMetadata).toEqual(["todo/a"]);
    await remapViewState(root, "archive/journal/assets", null);
    expect((await readViewState(root)).entries).toHaveLength(1);
    expect((await readViewState(root)).collapsedMetadata).toEqual([]);
    await writeFile(join(root, ".ori/view-state.json"), "not JSON");
    expect(await readViewState(root)).toEqual({ version: 1, entries: [], collapsedMetadata: [], expandedMetadata: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("successful path mutations remap settings and shared disclosure as one workspace-state write", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-settings-remap-"));
  const dependencies = createOriDependencies({ root });
  try {
    await mkdir(join(root, "notes", "folder", "child"), { recursive: true });
    await mkdir(join(root, "archive"));
    await mkdir(join(root, ".ori"), { recursive: true });
    await writeFile(join(root, ".ori/settings.json"), JSON.stringify({ todoParent: "notes/folder" }));
    await writeFile(join(root, ".ori/view-state.json"), JSON.stringify({
      version: 1,
      entries: [
        { hostKind: "directory", hostPath: "notes", path: "notes/folder", expanded: true },
        { hostKind: "directory", hostPath: "notes/folder", path: "notes/folder/child", expanded: true },
      ],
    }));
    await dependencies.mutations.move({ path: "notes/folder", parentPath: "archive" });
    expect((await readWorkspaceSettings(root)).todoParent).toBe("archive/folder");
    expect((await readViewState(root)).entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ hostPath: "archive", path: "archive/folder", expanded: true }),
      expect.objectContaining({ hostPath: "archive/folder", path: "archive/folder/child", expanded: true }),
    ]));
  } finally {
    await dependencies.dispose?.();
    await rm(root, { recursive: true, force: true });
  }
});

test("settings API names invalid destinations and publishes valid structured updates", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-settings-api-"));
  const application = createOriApplication({ root });
  try {
    await mkdir(join(root, "notes"));
    const invalid = await application.app.request("/settings/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patch: { notesParent: "missing" } }),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: expect.stringContaining("notesParent") });

    const valid = await application.app.request("/settings/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patch: { notesParent: "notes" } }),
    });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({ notesParent: "notes" });
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("ignore settings are accepted, returned, and hide paths until changed", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-settings-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "exports"));
  await mkdir(join(root, "notes"));
  await writeFile(join(root, ".ori/settings.json"), JSON.stringify({ ignore: ["exports/"], custom: true }));
  const application = createOriApplication({ root });
  const post = (path: string, body: unknown) => application.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const names = async () => {
    const listing: { entries: Array<{ name: string }> } = await (await post("/list", { path: "" })).json();
    return listing.entries.map((entry) => entry.name);
  };
  try {
    expect(await (await application.app.request("/config")).json()).toMatchObject({ ignore: ["exports/"], gitignore: true });
    expect(await names()).toEqual(["notes"]);

    const updated = await post("/settings/update", { patch: { ignore: [], gitignore: false }, expected: { ignore: ["exports/"] } });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ ignore: [], gitignore: false });
    expect((await names()).sort()).toEqual(["exports", "notes"]);
    const stored: unknown = JSON.parse(await readFile(join(root, ".ori/settings.json"), "utf8"));
    expect(stored).toMatchObject({ ignore: [], gitignore: false, custom: true });
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
