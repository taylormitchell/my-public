import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const entrypoint = fileURLToPath(new URL("../tui/main.tsx", import.meta.url));

test("read, write, and API commands use their distinct path conventions", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-cli-"));
  const workingDirectory = join(root, "nested");
  const source = "---\ntitle: Original\n---\nOriginal text\n";
  const replacement = "---\ntitle: Replaced\n---\nNew complete source\n";
  await mkdir(join(root, ".ori"));
  await writeFile(join(root, ".ori/settings.json"), "{}\n");
  await mkdir(workingDirectory);
  await writeFile(join(workingDirectory, "note.md"), source);
  try {
    const read = await runCli(workingDirectory, ["read", "note.md"]);
    expect(read.exitCode).toBe(0);
    expect(read.stdout).toBe(source);
    expect(read.stderr).toBe("");

    const write = await runCli(
      workingDirectory,
      ["write", "note.md"],
      replacement,
    );
    expect(write.exitCode).toBe(0);
    expect(await readFile(join(workingDirectory, "note.md"), "utf8"))
      .toBe(replacement);

    const api = await runCli(
      workingDirectory,
      ["api", "document.read", '{"path":"nested/note.md"}'],
    );
    expect(api.exitCode).toBe(0);
    expect(JSON.parse(api.stdout)).toMatchObject({
      path: "nested/note.md",
      resolvedPath: "nested/note.md",
      content: replacement,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CLI paths cannot escape the workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-cli-path-"));
  const cwd = join(root, "workspace");
  await mkdir(join(cwd, ".ori"), { recursive: true });
  await writeFile(join(cwd, ".ori/settings.json"), "{}\n");
  try {
    const result = await runCli(cwd, ["read", "../outside"]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("outside the Ori workspace");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function runCli(
  cwd: string,
  args: string[],
  input?: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const child = Bun.spawn([process.execPath, entrypoint, ...args], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (input !== undefined) {
    child.stdin.write(input);
    child.stdin.end();
  } else {
    child.stdin.end();
  }
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}
