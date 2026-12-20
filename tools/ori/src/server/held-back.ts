import { changeFeedCommand } from "../sdk/workspace";
import { runProcess } from "./process";
import { OriRepositoryError } from "./repository-error";
import type { RustEngine } from "./rust/engine";

const FETCH_TIMEOUT_MS = 120_000;

/**
 * Tide leaves a new file over the device's size limit in the bucket (`tide ls` calls it `deferred`) and the workspace
 * has no such file. Downloads that one file through Tide, indexes it and answers whether it did; false for any path Tide does not
 * hold back. The workspace's Tide command is the feed command from the global config (`tide changes <config>`).
 */
export async function fetchHeldBack(engine: RustEngine, path: string): Promise<boolean> {
  const root = engine.root;
  const feed = await changeFeedCommand(root);
  if (!feed || feed[1] !== "changes") return false;
  const [tide, , ...config] = feed;
  const listed = await runProcess([tide!, "ls", ...config, path, "--json"], { cwd: root, timeout: FETCH_TIMEOUT_MS });
  if (listed.exitCode !== 0) return false;
  const entries = JSON.parse(listed.stdout) as Array<{ path: string; kind: string; status: string }>;
  if (!entries.some((entry) => entry.path === path && entry.kind === "file" && entry.status === "deferred")) return false;
  const fetched = await runProcess([tide!, "fetch", ...config, path], { cwd: root, timeout: FETCH_TIMEOUT_MS });
  if (fetched.exitCode !== 0) throw new OriRepositoryError(`Could not fetch ${path} from Tide: ${fetched.stderr.trim() || `exit ${fetched.exitCode}`}`);
  await engine.call("index-refresh", { paths: [path] });
  return true;
}
