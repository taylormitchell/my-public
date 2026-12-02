import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { runProcess } from "./process";

/**
 * Git queries the index uses to find what changed since its checkpoint. Paths
 * are relative to the workspace root, which may be a subdirectory of the
 * repository.
 */
export interface OriGitWorkspace {
  head(): Promise<string | null>;
  changedBetween(from: string, to: string): Promise<string[]>;
  dirtyPaths(): Promise<string[]>;
}

export async function openGitWorkspace(root: string): Promise<OriGitWorkspace | null> {
  const dirs = await git(root, ["rev-parse", "--git-dir", "--git-common-dir"]).catch(() => null);
  if (!dirs) return null;
  const [gitDir, commonDir] = dirs.trim().split("\n").map((dir) =>
    isAbsolute(dir) ? dir : join(root, dir)
  );
  if (!gitDir || !commonDir) return null;

  return {
    async head() {
      return (await readHead(gitDir, commonDir)) ??
        (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(
          (output) => output.trim() || null,
          () => null,
        ));
    },
    async changedBetween(from, to) {
      return paths(
        await git(root, ["diff", "--name-only", "--no-renames", "--relative", "-z", from, to]),
      );
    },
    async dirtyPaths() {
      const [tracked, untracked] = await Promise.all([
        // Nested repositories are not indexed, so their own edits don't matter.
        git(root, [
          "diff", "--name-only", "--no-renames", "--relative", "--ignore-submodules=dirty",
          "-z", "HEAD",
        ]),
        git(root, ["ls-files", "--others", "--exclude-standard", "-z"]),
      ]);
      return [...new Set([...paths(tracked), ...paths(untracked)])].sort();
    },
  };
}

/** Reads HEAD from disk so the frequent "did HEAD move?" check spawns nothing. */
async function readHead(gitDir: string, commonDir: string): Promise<string | null> {
  try {
    const head = (await readFile(join(gitDir, "HEAD"), "utf8")).trim();
    if (/^[0-9a-f]{40,64}$/.test(head)) return head;
    const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
    if (!ref) return null;
    const loose = await readFile(join(commonDir, ref), "utf8").then(
      (value) => value.trim(),
      () => null,
    );
    if (loose && /^[0-9a-f]{40,64}$/.test(loose)) return loose;
    const packed = await readFile(join(commonDir, "packed-refs"), "utf8");
    for (const line of packed.split("\n")) {
      const [hash, name] = line.split(" ");
      if (name === ref && hash && /^[0-9a-f]{40,64}$/.test(hash)) return hash;
    }
    return null;
  } catch {
    return null;
  }
}

function paths(output: string): string[] {
  return output.split("\0").filter(Boolean);
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout, stderr, exitCode } = await runProcess(["git", ...args], { cwd });
  if (exitCode !== 0) {
    throw new Error(`git ${args[0]} failed: ${stderr.trim() || `exit ${exitCode}`}`);
  }
  return stdout;
}
