import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

/**
 * A full copy of a workspace for the differential checks, git-ignored files included (the engines must hide them themselves).
 * The `.git` is copied whole, since the TypeScript index asks git for HEAD. Dependency and build folders git ignores are left out.
 */
export function copyWorkspace(source: string, work: string) {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const excludes = ["node_modules", "venv", "/tools/ori/core/target", "/tools/tide/target", ".ori/cache"].map((pattern) => `--exclude=${pattern}`);
  const copied = spawnSync("nice", ["rsync", "-a", ...excludes, `${source}/`, `${work}/`], { maxBuffer: 1 << 28 });
  if (copied.status !== 0 && copied.status !== 23 && copied.status !== 24) throw new Error(`rsync failed: ${copied.stderr}`);
}
