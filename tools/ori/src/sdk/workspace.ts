import { lstat, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** The file that marks a workspace root, since every directory may now hold a `.ori/` folder. */
const WORKSPACE_MARKER = ".ori/settings.json";
/** Also marks a root until the old format is removed, so a workspace without a settings file keeps working. */
const LEGACY_WORKSPACE_MARKER = ".ori/schema.json";

export interface InitOriWorkspaceOptions {
  path?: string;
}

export interface InitOriWorkspaceResult {
  path: string;
  created: boolean;
}

/** Create the settings file that marks an Ori workspace root. */
export async function initOriWorkspace(
  options: InitOriWorkspaceOptions = {},
): Promise<InitOriWorkspaceResult> {
  const root = resolve(options.path ?? process.cwd());

  try {
    await mkdir(root, { recursive: true });
  } catch (error) {
    if (["EEXIST", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      throw new Error(`Ori workspace target is not a directory: ${root}`, {
        cause: error,
      });
    }
    throw error;
  }

  const folder = join(root, dirname(WORKSPACE_MARKER));
  try {
    await mkdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    let folderStat;
    try {
      folderStat = await lstat(folder);
    } catch (statError) {
      throw new Error(`Could not inspect Ori workspace folder: ${folder}`, {
        cause: statError,
      });
    }
    if (!folderStat.isDirectory()) {
      throw new Error(`Ori workspace folder is not a directory: ${folder}`);
    }
  }
  try {
    await writeFile(join(root, WORKSPACE_MARKER), "{}\n", { flag: "wx" });
    return { path: root, created: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return { path: root, created: false };
  }
}

/** Whether a directory is a workspace root: it holds `.ori/settings.json`, or for now `.ori/schema.json`. */
export async function isWorkspaceRoot(path: string): Promise<boolean> {
  return (await isFile(join(path, WORKSPACE_MARKER))) || (await isFile(join(path, LEGACY_WORKSPACE_MARKER)));
}

export async function resolveWorkspaceRoot(
  startPath = process.cwd(),
): Promise<string> {
  let current = resolve(startPath);
  while (true) {
    if (await isWorkspaceRoot(current)) return current;
    const parent = dirname(current);
    if (parent === current) return defaultWorkspaceRoot();
    current = parent;
  }
}

/** `~/.config/ori/config.json` (or `$XDG_CONFIG_HOME/ori/config.json`). */
export function globalConfigPath(): string {
  const configHome = process.env.XDG_CONFIG_HOME || join(homeDirectory(), ".config");
  return join(configHome, "ori", "config.json");
}

/** The workspace used outside any `.ori/` directory: the global config's `defaultWorkspace`, else `~/my`. */
export async function defaultWorkspaceRoot(): Promise<string> {
  const configured = (await readGlobalConfig()).defaultWorkspace;
  if (typeof configured === "string" && configured.trim() !== "") {
    return resolve(expandHome(configured.trim()));
  }
  return resolve(homeDirectory(), "my");
}

/**
 * Whether the global config lists `root` in `soleWriterWorkspaces`: on this
 * machine nothing but Ori changes it, so the index never looks for outside
 * changes.
 */
export async function isSoleWriterWorkspace(root: string): Promise<boolean> {
  const configured = (await readGlobalConfig()).soleWriterWorkspaces;
  if (!Array.isArray(configured)) return false;
  return configured.some((path) =>
    typeof path === "string" && path.trim() !== "" && resolve(expandHome(path.trim())) === resolve(root)
  );
}

/**
 * The command that prints this workspace's change feed, from the global
 * config's `changeFeeds` (workspace root to `{ "command": [...] }`), or null.
 * The index appends `--since <cursor> --json` and reads the JSON it prints.
 */
export async function changeFeedCommand(root: string): Promise<string[] | null> {
  const configured = (await readGlobalConfig()).changeFeeds;
  if (typeof configured !== "object" || configured === null || Array.isArray(configured)) return null;
  for (const [path, feed] of Object.entries(configured)) {
    if (resolve(expandHome(path.trim())) !== resolve(root)) continue;
    const command = typeof feed === "object" && feed !== null ? (feed as { command?: unknown }).command : null;
    if (Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === "string")) {
      return command.map(expandHome);
    }
    throw new Error(`Invalid changeFeeds entry for ${path} in ${globalConfigPath()}: expected {"command": [...]}`);
  }
  return null;
}

/** The workspaces this machine's global config names: the default, sole-writer workspaces and change-feed workspaces. */
export async function configuredWorkspaceRoots(): Promise<string[]> {
  const config = await readGlobalConfig();
  const soleWriter = config.soleWriterWorkspaces;
  const listed = Array.isArray(soleWriter)
    ? soleWriter.filter((path): path is string => typeof path === "string" && path.trim() !== "").map((path) => resolve(expandHome(path.trim())))
    : [];
  const feeds = typeof config.changeFeeds === "object" && config.changeFeeds !== null && !Array.isArray(config.changeFeeds)
    ? Object.keys(config.changeFeeds).filter((path) => path.trim() !== "").map((path) => resolve(expandHome(path.trim())))
    : [];
  return [...new Set([await defaultWorkspaceRoot(), ...listed, ...feeds])];
}

/**
 * The plugins this machine loads (docs/PLUGINS.md): the paths in `ORI_PLUGINS`, separated by `:`, then the global
 * config's `plugins`, each a module path or `[path, options]`. Relative paths are relative to the config's folder.
 * The list is machine-local so that a synced workspace can never choose what code runs.
 */
export async function configuredPlugins(): Promise<Array<{ path: string; options: Record<string, unknown> }>> {
  const configured = (await readGlobalConfig()).plugins ?? [];
  if (!Array.isArray(configured)) throw new Error(`Invalid plugins in ${globalConfigPath()}: expected a list`);
  const fromConfig = configured.map((entry) => {
    const [path, options] = typeof entry === "string" ? [entry, {}] : Array.isArray(entry) ? entry : [];
    if (typeof path !== "string" || !path.trim() || typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new Error(`Invalid plugins entry in ${globalConfigPath()}: expected "path" or ["path", {options}]`);
    }
    return { path: resolve(dirname(globalConfigPath()), expandHome(path.trim())), options: options as Record<string, unknown> };
  });
  const fromEnvironment = (process.env.ORI_PLUGINS ?? "").split(":").filter((path) => path.trim()).map((path) => ({ path: resolve(expandHome(path.trim())), options: {} }));
  return [...fromEnvironment, ...fromConfig];
}

/** The ids of bundled plugins this machine turns off: the global config's `disabledPlugins`. */
export async function disabledPlugins(): Promise<string[]> {
  const disabled = (await readGlobalConfig()).disabledPlugins ?? [];
  if (!Array.isArray(disabled) || disabled.some((id) => typeof id !== "string")) throw new Error(`Invalid disabledPlugins in ${globalConfigPath()}: expected a list of plugin ids`);
  return disabled;
}

async function readGlobalConfig(): Promise<Record<string, unknown>> {
  const path = globalConfigPath();
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return {};
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid Ori global config: ${path}`, { cause: error });
  }
  return typeof config === "object" && config !== null && !Array.isArray(config)
    ? Object.fromEntries(Object.entries(config))
    : {};
}

function homeDirectory(): string {
  return process.env.HOME ?? "/tmp";
}

function expandHome(path: string): string {
  if (path === "~") return homeDirectory();
  if (path.startsWith("~/")) return join(homeDirectory(), path.slice(2));
  return path;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
