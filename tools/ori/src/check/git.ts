import { runProcess } from "../server/process";
import { spawnSync } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";

export interface GitChange {
  path: string;
  status: "added" | "modified" | "removed";
  symlink: boolean;
}

export async function git(root: string, args: string[]): Promise<string | null> {
  const { stdout, exitCode } = await runProcess(["git", "-C", root, ...args]);
  return exitCode === 0 ? stdout : null;
}

export async function isGitWorkTree(root: string): Promise<boolean> {
  return (await git(root, ["rev-parse", "--is-inside-work-tree"]))?.trim() === "true";
}

/** Tracked and untracked, not ignored, files under the root, relative to it. */
export async function listGitFiles(root: string): Promise<string[]> {
  const files = await requiredGit(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  return [...new Set(split(files))];
}

export async function resolveCommit(root: string, rev: string): Promise<string | null> {
  return (await git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`]))?.trim() || null;
}

/** The working tree, including uncommitted and untracked files, against a commit. */
export async function changesSince(root: string, base: string): Promise<GitChange[]> {
  const raw = split(await requiredGit(root, ["diff", "--raw", "-z", "--no-renames", "--relative", base, "--", "."]));
  const changes: GitChange[] = [];
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const [oldMode = "", newMode = "", , , status = ""] = raw[index]!.slice(1).split(" ");
    changes.push({
      path: raw[index + 1]!,
      status: status.startsWith("A") ? "added" : status.startsWith("D") ? "removed" : "modified",
      symlink: oldMode === "120000" || newMode === "120000",
    });
  }
  for (const path of split(await requiredGit(root, ["ls-files", "-z", "--others", "--exclude-standard"]))) {
    const symlink = await lstat(join(root, path)).then((stats) => stats.isSymbolicLink(), () => false);
    changes.push({ path, status: "added", symlink });
  }
  return changes;
}

/** Paths and storage kinds at a commit, including implicit parent directories. */
export async function treeAt(root: string, commit: string): Promise<Map<string, "file" | "directory" | "symlink">> {
  const paths = new Map<string, "file" | "directory" | "symlink">();
  const prefix = (await requiredGit(root, ["rev-parse", "--show-prefix"])).trim();
  for (const entry of split(await requiredGit(root, ["ls-tree", "--full-tree", "-r", "-z", prefix ? `${commit}:${prefix.slice(0, -1)}` : commit]))) {
    const tab = entry.indexOf("\t");
    const file = entry.slice(tab + 1);
    const mode = entry.slice(0, 6);
    paths.set(file, mode === "120000" ? "symlink" : mode === "160000" ? "directory" : "file");
    let path = file;
    while (path) {
      const slash = path.lastIndexOf("/");
      path = slash === -1 ? "" : path.slice(0, slash);
      if (path) paths.set(path, "directory");
    }
  }
  return paths;
}

/** File contents at a commit; missing files are absent from the result. */
export async function readAt(root: string, commit: string, paths: string[]): Promise<Map<string, string>> {
  const contents = new Map<string, string>();
  if (paths.length === 0) return contents;
  const prefix = (await requiredGit(root, ["rev-parse", "--show-prefix"])).trim();
  const result = spawnSync("git", ["-C", root, "cat-file", "--batch", "-z"], {
    input: paths.map((path) => `${commit}:${prefix}${path}\0`).join(""),
    maxBuffer: Number.POSITIVE_INFINITY,
  });
  if (result.error || result.status !== 0) throw new Error(`Cannot read Git base: ${result.error?.message ?? result.stderr.toString()}`);
  const output = result.stdout;
  let offset = 0;
  for (const path of paths) {
    const newline = output.indexOf(10, offset);
    if (newline === -1) break;
    const header = output.subarray(offset, newline).toString("utf8");
    if (header.endsWith(" missing") || header.endsWith(" ambiguous")) {
      offset = newline + 1;
      continue;
    }
    const size = Number(header.split(" ")[2]);
    contents.set(path, output.subarray(newline + 1, newline + 1 + size).toString("utf8"));
    offset = newline + 1 + size + 1;
  }
  return contents;
}

function split(text: string): string[] {
  return text.split("\0").filter(Boolean);
}

async function requiredGit(root: string, args: string[]): Promise<string> {
  const output = await git(root, args);
  if (output === null) throw new Error(`Could not run git ${args[0]} in ${root}`);
  return output;
}
