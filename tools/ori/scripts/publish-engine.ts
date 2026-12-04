import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * Builds this platform's Rust engine to run on old systems, uploads it gzipped to the `ori-engine` release of my-public under a name that
 * holds the start of its sha256, and records the sha256 in `engine.json`, where `src/server/rust/native-library.ts` finds it.
 * Run it on each platform that needs one (`linux-x64` on a Linux host with `zig` or `python3 -m ziglang` and `cargo-zigbuild`, `darwin-arm64` on the Mac)
 * after the engine's Rust changes; the bundle (`build:node-cli`) then downloads it on machines that cannot build it.
 */
const root = join(import.meta.dir, "..");
const core = join(root, "core");
const manifestPath = join(root, "engine.json");
const platform = `${process.platform}-${process.arch}`;
const repository = "taylormitchell/my-public";
const release = "ori-engine";
const GLIBC = "2.31";
// The binary is public, so the build's home directory is not written into its panic messages.
const env = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}`, RUSTFLAGS: `--remap-path-prefix=${process.env.HOME}=/build` };

function run(command: string[], options: { cwd?: string } = {}): string {
  const result = Bun.spawnSync(command, { cwd: options.cwd, env, stdout: "pipe", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")} exited with ${result.exitCode}`);
  return result.stdout.toString();
}

function build(): string {
  if (process.platform === "darwin") {
    run(["cargo", "build", "--release", "-p", "ori-node"], { cwd: core });
    return join(core, "target/release/libori_node.dylib");
  }
  const triple = `${process.arch === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-gnu`;
  run(["cargo", "zigbuild", "--release", "-p", "ori-node", "--target", `${triple}.${GLIBC}`], { cwd: core });
  return join(core, "target", triple, "release/libori_node.so");
}

const engine = readFileSync(build());
const sha256 = createHash("sha256").update(engine).digest("hex");
const asset = `ori-node-${platform}-${sha256.slice(0, 16)}.node.gz`;

const staging = join(core, "dist/publish");
mkdirSync(staging, { recursive: true });
writeFileSync(join(staging, asset), gzipSync(engine, { level: 9 }));

const released = Bun.spawnSync(["gh", "release", "view", release, "-R", repository, "--json", "assets", "--jq", ".assets[].name"], { env });
if (released.exitCode !== 0) {
  run(["gh", "release", "create", release, "-R", repository, "--target", "main", "--title", "Ori engine", "--notes", "Prebuilt Rust engines, named by the start of their sha256. Published by tools/ori/scripts/publish-engine.ts."]);
}
if (!released.stdout.toString().split("\n").includes(asset)) {
  run(["gh", "release", "upload", release, join(staging, asset), "-R", repository]);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { url: string; engines: Record<string, string> };
manifest.engines[platform] = sha256;
manifest.engines = Object.fromEntries(Object.entries(manifest.engines).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Published ${asset} (${engine.length} bytes uncompressed) and recorded it in engine.json`);
