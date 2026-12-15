import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const PLATFORM = `${process.platform}-${process.arch}`;
/** The my-public release that its "Ori engine" workflow (`scripts/publish-engine.ts`) publishes each platform's engine to. */
export const ENGINE_RELEASE = { repository: "taylormitchell/my-public", tag: "ori-engine" };
const HERE = dirname(fileURLToPath(import.meta.url));
const CORE = join(HERE, "../../../core");
/** Where `core/scripts/build-node.ts` puts the Node-API library, and beside it the source hash it was built from. */
const BUILT = join(CORE, "dist/ori-node.node");
const BUILT_SOURCE = join(CORE, "dist/ori-node.source");
/** Where `build:node-cli` puts the copy a bundle finds. */
const BESIDE = join(HERE, "ori-node.node");
/** The crates `ori-node` is built from. */
const CRATES = ["ori-data", "ori-host", "ori-node", "ori-store", "ori-view"];

/** The start of a sha256 over the Rust source of the engine, which names its published build. */
export function engineSourceHash(core = CORE): string {
  const files = ["Cargo.toml", "Cargo.lock"];
  for (const crate of CRATES) {
    files.push(`${crate}/Cargo.toml`);
    if (existsSync(join(core, crate, "build.rs"))) files.push(`${crate}/build.rs`);
    for (const file of readdirSync(join(core, crate, "src"), { recursive: true, encoding: "utf8" })) {
      if (file.endsWith(".rs")) files.push(`${crate}/src/${file}`);
    }
  }
  const hash = createHash("sha256");
  for (const file of files.sort()) hash.update(`${file}\0`).update(readFileSync(join(core, file))).update("\0");
  return hash.digest("hex").slice(0, 16);
}

let source: string | undefined;
/** A bundle has no Rust source, so `build:node-cli` defines the hash of the source it was built from. */
function currentSource(): string {
  return source ??= process.env.ORI_ENGINE_SOURCE ?? engineSourceHash();
}

export function engineAssetName(hash = currentSource()): string {
  return `ori-node-${PLATFORM}-${hash}.node.gz`;
}

function cachedPath(): string {
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "ori", `ori-node-${PLATFORM}-${currentSource()}.node`);
}

/** `core/dist`'s build when it was built from the current source. */
export function currentBuild(): string | null {
  return existsSync(BUILT) && existsSync(BUILT_SOURCE) && readFileSync(BUILT_SOURCE, "utf8").trim() === currentSource() ? BUILT : null;
}

function currentLibrary(): string | null {
  if (process.env.ORI_NATIVE_PATH) return process.env.ORI_NATIVE_PATH;
  return currentBuild() ?? [BESIDE, cachedPath()].find((path) => existsSync(path)) ?? null;
}

/**
 * `ORI_NATIVE_PATH`, else the first that exists of `core/dist`'s build of the current Rust source, the copy beside a bundle and the download cache,
 * else `core/dist`'s build of older source.
 */
export function nativeLibraryPath(): string {
  return currentLibrary() ?? (existsSync(BUILT) ? BUILT : cachedPath());
}

/**
 * Downloads the engine built from the current Rust source into the cache when there is none, so pulling Ori needs no Rust toolchain.
 * `ORI_NATIVE_URL` names another gzipped copy of the same module. Throws when none is published.
 */
export async function downloadNativeLibrary(): Promise<void> {
  if (currentLibrary()) return;
  const url = process.env.ORI_NATIVE_URL ?? `https://github.com/${ENGINE_RELEASE.repository}/releases/download/${ENGINE_RELEASE.tag}/${engineAssetName()}`;
  console.error(`Downloading Ori's Rust engine from ${url}`);
  const response = await fetch(url).catch((error: unknown) => {
    throw new Error(`Could not download Ori's Rust engine from ${url}: ${error instanceof Error ? error.message : error}`);
  });
  if (!response.ok) {
    throw new Error(`Ori's Rust engine for this source is not at ${url} (HTTP ${response.status}); my-public's "Ori engine" workflow publishes it a few minutes after the Rust source changes, or build it with \`bun core/scripts/build-node.ts\` in tools/ori`);
  }
  const path = cachedPath();
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, gunzipSync(Buffer.from(await response.arrayBuffer())));
  await rename(temporary, path);
}

/** `downloadNativeLibrary`, falling back to `core/dist`'s build from older source with a warning while the current one is unpublished. */
export async function ensureNativeLibrary(): Promise<void> {
  try {
    await downloadNativeLibrary();
  } catch (error) {
    if (!existsSync(BUILT)) throw error;
    console.error(`${error instanceof Error ? error.message : error}. Using the engine in core/dist, built from older source.`);
  }
}
