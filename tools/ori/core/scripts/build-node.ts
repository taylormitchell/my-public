import { copyFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { engineSourceHash } from "@my/ori/server/rust/native-library";

/**
 * Builds the Node-API library the Bun server, CLI and TUI load (`src/server/rust/engine.ts`) into `core/dist/ori-node.node`, and records
 * the hash of the source it was built from in `core/dist/ori-node.source`. Run by `apply:impl`, and by `bun run up` when no prebuilt engine is published.
 */
const core = join(import.meta.dir, "..");
const env = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };
const library = process.platform === "darwin" ? "libori_node.dylib" : "libori_node.so";

/** Ori cannot run without the module, so a failed build fails, leaving the module of the last good build in place. */
try {
  const source = engineSourceHash();
  const build = Bun.spawnSync(["cargo", "build", "--release", "-p", "ori-node"], { cwd: core, env, stdio: ["inherit", "inherit", "inherit"] });
  if (build.exitCode !== 0) throw new Error(`cargo build -p ori-node exited with ${build.exitCode}`);
  mkdirSync(join(core, "dist"), { recursive: true });
  // A running server has the old module mapped, so it is replaced by a new file; writing over it crashes that server.
  copyFileSync(join(core, "target/release", library), join(core, "dist/ori-node.node.tmp"));
  renameSync(join(core, "dist/ori-node.node.tmp"), join(core, "dist/ori-node.node"));
  writeFileSync(join(core, "dist/ori-node.source"), `${source}\n`);
  console.log(`Built ${join(core, "dist/ori-node.node")}`);
} catch (error) {
  console.error(`Ori's Rust engine was not built: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
