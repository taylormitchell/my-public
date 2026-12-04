import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import manifest from "../../../engine.json";

const PLATFORM = `${process.platform}-${process.arch}`;
const HERE = dirname(fileURLToPath(import.meta.url));
/** Where `core/scripts/build-node.ts` puts the Node-API library. */
const BUILT = join(HERE, "../../../core/dist/ori-node.node");
/** Where `build:node-cli` puts the copy a bundle finds. */
const BESIDE = join(HERE, "ori-node.node");

/** The release asset of this platform's prebuilt engine, named by the start of its sha256; null when none is published. */
function prebuiltAsset(): { name: string; sha256: string } | null {
  const sha256 = (manifest.engines as Record<string, string | undefined>)[PLATFORM];
  return sha256 ? { name: `ori-node-${PLATFORM}-${sha256.slice(0, 16)}`, sha256 } : null;
}

function cachedPath(): string | null {
  const asset = prebuiltAsset();
  return asset ? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "ori", `${asset.name}.node`) : null;
}

/** `ORI_NATIVE_PATH`, else the first that exists of the build in `core/dist`, the copy beside a bundle, and the download cache. */
export function nativeLibraryPath(): string {
  if (process.env.ORI_NATIVE_PATH) return process.env.ORI_NATIVE_PATH;
  const cache = cachedPath();
  const candidates = cache ? [BUILT, BESIDE, cache] : [BUILT, BESIDE];
  return candidates.find((path) => existsSync(path)) ?? candidates[candidates.length - 1]!;
}

/**
 * Downloads this platform's prebuilt engine (`engine.json`, published by `scripts/publish-engine.ts`) into the cache when no engine exists,
 * so a machine without a Rust toolchain runs Ori. `ORI_NATIVE_URL` names another gzipped copy of the same module.
 */
export async function ensureNativeLibrary(): Promise<void> {
  if (process.env.ORI_NATIVE_PATH || existsSync(nativeLibraryPath())) return;
  const asset = prebuiltAsset();
  const path = cachedPath();
  if (!asset || !path) {
    throw new Error(`Ori has no prebuilt Rust engine for ${PLATFORM}; build one with \`bun core/scripts/build-node.ts\` in tools/ori`);
  }
  const url = process.env.ORI_NATIVE_URL ?? `${manifest.url}/${asset.name}.node.gz`;
  console.error(`Downloading Ori's Rust engine from ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download Ori's Rust engine from ${url}: HTTP ${response.status}`);
  const engine = gunzipSync(Buffer.from(await response.arrayBuffer()));
  const sha256 = createHash("sha256").update(engine).digest("hex");
  if (sha256 !== asset.sha256) throw new Error(`The Rust engine downloaded from ${url} has sha256 ${sha256}, expected ${asset.sha256}`);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, engine);
  await rename(temporary, path);
}
