import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import createIgnore, { type Ignore } from "ignore";
import type { z } from "zod";
import { runProcess } from "./process";
import { OriIgnoreSettingsSchema } from "./settings-schema";

/**
 * Ignored paths are invisible to Ori: never listed, opened, or indexed. The
 * workspace's `.ori/settings.json` adds `ignore` patterns and, unless
 * `gitignore` is false, everything git ignores when the workspace is the
 * repository root (asked of git, so nested .gitignore files apply). A
 * workspace Tide syncs (it holds a `.tide-id`) asks `tide ignored` instead.
 */
export async function loadWorkspaceIgnorePolicy(root: string, extra: string[] = []): Promise<Ignore> {
  const policy = createIgnore().add([".git/", "node_modules/"]);
  policy.add(extra);
  const settings = await readIgnoreSettings(root);
  policy.add(settings.ignore);
  if (settings.gitignore) policy.add(await gitIgnoredPatterns(root));
  return policy;
}

async function readIgnoreSettings(root: string): Promise<z.infer<typeof OriIgnoreSettingsSchema>> {
  try {
    const parsed = OriIgnoreSettingsSchema.safeParse(JSON.parse(await readFile(join(root, ".ori/settings.json"), "utf8")));
    return parsed.success ? parsed.data : OriIgnoreSettingsSchema.parse({});
  } catch {
    return OriIgnoreSettingsSchema.parse({});
  }
}

async function gitIgnoredPatterns(root: string): Promise<string[]> {
  const listed = (await tideIgnored(root)) ?? (await gitIgnored(root));
  return listed.split("\0").filter(Boolean).map((path) => `/${path.replace(/[\\*?[\]]/g, "\\$&")}`);
}

async function tideIgnored(root: string): Promise<string | null> {
  if (!(await access(join(root, ".tide-id")).then(() => true, () => false))) return null;
  for (const tide of [join(homedir(), ".local/bin/tide"), "tide"]) {
    const result = await runProcess([tide, "ignored", "-z", "--dir", root]).catch(() => null);
    if (result?.exitCode === 0) return result.stdout;
  }
  return null;
}

async function gitIgnored(root: string): Promise<string> {
  const run = async (args: string[]) => {
    const { stdout, exitCode } = await runProcess(["git", "-C", root, ...args]);
    return exitCode === 0 ? stdout : null;
  };
  const top = (await run(["rev-parse", "--show-toplevel"]))?.trim();
  if (!top || resolve(top) !== root) return "";
  return (await run(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])) ?? "";
}
