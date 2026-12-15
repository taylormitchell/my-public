import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { ENGINE_RELEASE, engineAssetName, PLATFORM } from "../src/server/rust/native-library";

/**
 * Builds this platform's Rust engine to run on old systems and uploads it gzipped to the `ori-engine` release of my-public, named by the
 * hash of its Rust source, where `src/server/rust/native-library.ts` downloads it. my-public's "Ori engine" workflow runs it on macOS and Linux
 * whenever the Rust source changes (`linux-x64` needs `zig` and `cargo-zigbuild`); it skips a source already published and keeps the newest assets.
 */
const root = join(import.meta.dir, "..");
const core = join(root, "core");
const { repository, tag } = ENGINE_RELEASE;
const GLIBC = "2.31";
const KEEP = 100;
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

const release = run(["gh", "api", `repos/${repository}/releases/tags/${tag}`, "--jq", ".id"]).trim();

function assets(): { id: number; name: string; createdAt: string }[] {
  return run(["gh", "api", "--paginate", `repos/${repository}/releases/${release}/assets?per_page=100`, "--jq", ".[] | [.id, .name, .created_at] | @tsv"])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id, name, createdAt] = line.split("\t");
      return { id: Number(id), name: name!, createdAt: createdAt! };
    });
}

const asset = engineAssetName();
if (assets().some(({ name }) => name === asset)) {
  console.log(`${asset} is already published`);
  process.exit(0);
}
const engine = readFileSync(build());
const staging = join(core, "dist/publish");
mkdirSync(staging, { recursive: true });
writeFileSync(join(staging, asset), gzipSync(engine, { level: 9 }));
run(["gh", "release", "upload", tag, join(staging, asset), "-R", repository, "--clobber"]);
console.log(`Published ${asset} (${engine.length} bytes uncompressed)`);

const old = assets()
  .filter(({ name }) => name.startsWith(`ori-node-${PLATFORM}-`))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  .slice(KEEP);
for (const { id, name } of old) {
  run(["gh", "api", "-X", "DELETE", `repos/${repository}/releases/assets/${id}`]);
  console.log(`Deleted ${name}`);
}
