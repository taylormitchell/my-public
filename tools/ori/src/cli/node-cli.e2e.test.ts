import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The `node` package installs beside the workspace or, in a fork, hoisted to `tools/`.
const nodeBinary = process.env.ORI_TEST_NODE ?? [
  fileURLToPath(new URL("../../node_modules/.bin/node", import.meta.url)),
  fileURLToPath(new URL("../../../node_modules/.bin/node", import.meta.url)),
].find((path) => existsSync(path))!;
const buildScript = fileURLToPath(new URL("../../scripts/build-node-cli.ts", import.meta.url));

let scratch: string;
let bundle: string;
let workspace: string;

function run(command: string, args: string[], input?: string) {
  const result = spawnSync(command, args, {
    cwd: workspace,
    input: input ?? "",
    encoding: "utf8",
    env: { ...process.env, HOME: scratch, XDG_CONFIG_HOME: join(scratch, ".config"), NODE_ENV: "production" },
  });
  return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
}

function ori(args: string[], input?: string) {
  const result = run(nodeBinary, [bundle, ...args], input);
  if (result.exitCode !== 0) {
    throw new Error(`ori ${args.join(" ")} exited ${result.exitCode}: ${result.stderr}`);
  }
  expect(result.stderr).toBe("");
  return result.stdout;
}

function api(operation: string, request: unknown) {
  return JSON.parse(ori(["api", operation, JSON.stringify(request)]));
}

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "ori-node-cli-")));
  bundle = join(scratch, "ori-node.mjs");
  workspace = join(scratch, "workspace");
  await mkdir(workspace);
  const build = spawnSync(process.execPath, [buildScript, "--outfile", bundle], { encoding: "utf8" });
  if (build.status !== 0) throw new Error(`build failed: ${build.stderr}`);
  for (const args of [["init", "-q", "."], ["config", "user.email", "ori@example.com"], ["config", "user.name", "Ori"]]) {
    expect(run("git", args).exitCode).toBe(0);
  }
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

test("the Node bundle runs the headless CLI against a fresh workspace", async () => {
  expect(ori(["init", "."])).toBe(`Initialized Ori workspace at ${workspace}\n`);
  ori(["migrate", ".", "--apply"]);
  expect(await readFile(join(workspace, ".ori/schema.json"), "utf8")).toBeTruthy();
  await mkdir(join(workspace, "todo"));
  await mkdir(join(workspace, "notes"));
  await mkdir(join(workspace, "done"));
  await writeFile(join(workspace, "notes/README.md"), "# Notes\n\nSee the todos.\n");

  const created = api("todo.create", { title: "First todo", parentPath: "todo" });
  expect(created.title).toBe("First todo");
  const todo: string = created.path;
  api("todo.create", {
    title: "Assigned todo",
    parentPath: "todo",
    assignee: "opencode://session/ses_abc123",
  });
  expect(api("todo.update", { path: todo, patch: { status: "active" } }).status).toBe("active");

  api("todo.logs.append", { path: todo, body: "Did a thing", summary: "Thing", author: "example-session://host/abc" });
  const logs = api("todo.logs.list", { path: todo });
  expect(JSON.stringify(logs)).toContain("example-session://host/abc");
  const logFiles = await readdir(join(workspace, todo, "log"));
  const logSource = await readFile(join(workspace, todo, "log", logFiles[0]!), "utf8");
  expect(logSource).toContain("author: example-session://host/abc");

  api("symlink.create", { parentPath: "notes", targetPath: todo });

  await writeFile(
    join(workspace, ".ori/settings.json"),
    JSON.stringify({ integrations: { opencode: { servers: ["example-host"] } } }),
  );
  const listing = ori(["ls", "-l", "todo"]);
  expect(listing).toContain("First todo");
  expect(listing).toContain("assignee=opencode://session/ses_abc123");
  const assignedPath = JSON.parse(ori(["ls", "--json", "todo"])).find(
    (row: { label: string }) => row.label.includes("Assigned todo"),
  ).path;
  expect(api("get", { path: assignedPath }).assignee).toMatchObject({ uri: "opencode://session/ses_abc123", target: null });

  const notes = ori(["read", "notes"]);
  expect(notes).toContain("README.md");
  ori(["write", "notes"], notes);
  expect(ori(["read", "notes"])).toBe(notes);

  const movedPath: string = api("move", { path: todo, parentPath: "done" }).item.path;
  expect(movedPath).toBe(`done/${todo.slice("todo/".length)}`);
  expect(ori(["ls", "notes"])).toContain(`-> ${movedPath}`);

  api("remove", { paths: [movedPath] });
  expect(ori(["ls", "done"])).not.toContain("First todo");

  const refreshed = JSON.parse(ori(["index", "refresh"]));
  expect(refreshed).toBeTruthy();
}, 120_000);
