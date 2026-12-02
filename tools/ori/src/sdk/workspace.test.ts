import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { initOriWorkspace, resolveWorkspaceRoot } from "./workspace";

test("falls back to the global config's default workspace outside any workspace", async () => {
  const parent = await mkdtemp(join(tmpdir(), "ori-default-"));
  const previous = process.env.XDG_CONFIG_HOME;
  try {
    process.env.XDG_CONFIG_HOME = join(parent, "config");
    expect(await resolveWorkspaceRoot(parent)).toBe(join(process.env.HOME ?? "/tmp", "my"));
    await Bun.write(join(parent, "config", "ori", "config.json"), JSON.stringify({ defaultWorkspace: join(parent, "work") }));
    expect(await resolveWorkspaceRoot(parent)).toBe(join(parent, "work"));
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
    await rm(parent, { recursive: true, force: true });
  }
});

test("initializes a new workspace directory", async () => {
  const parent = await mkdtemp(join(tmpdir(), "ori-init-"));
  const root = join(parent, "nested");
  try {
    const result = await initOriWorkspace({ path: root });
    expect(result).toEqual({ path: root, created: true });
    expect(await readFile(join(root, ".ori/settings.json"), "utf8")).toBe("{}\n");
    // A directory's `.ori/` folder holds its metadata and comments; only the settings file marks a root.
    await mkdir(join(root, "notes", ".ori"), { recursive: true });
    expect(await resolveWorkspaceRoot(join(root, "notes"))).toBe(root);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("initializes an existing directory and is idempotent", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-init-"));
  try {
    const first = await initOriWorkspace({ path: root });
    const second = await initOriWorkspace({ path: root });
    expect(first.created).toBe(true);
    expect(second).toEqual({ path: root, created: false });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects a target that is not a directory", async () => {
  const parent = await mkdtemp(join(tmpdir(), "ori-init-"));
  const target = join(parent, "file");
  try {
    await writeFile(target, "not a directory");
    await expect(initOriWorkspace({ path: target })).rejects.toThrow(
      `Ori workspace target is not a directory: ${target}`,
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("rejects a marker that is not a directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-init-"));
  try {
    await writeFile(join(root, ".ori"), "not a directory");
    await expect(initOriWorkspace({ path: root })).rejects.toThrow(
      `Ori workspace folder is not a directory: ${join(root, ".ori")}`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
