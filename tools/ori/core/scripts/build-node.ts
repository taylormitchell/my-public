import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Builds the Node-API library the Bun server, CLI and TUI load (`src/server/rust/engine.ts`) into `core/dist/ori-node.node`.
 * Run by `apply:impl` and `bun run up`, so every host that runs Ori builds its own.
 */
const core = join(import.meta.dir, "..");
const env = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };
const library = process.platform === "darwin" ? "libori_node.dylib" : "libori_node.so";

/** Ori cannot run without the module, so a failed build fails, leaving the module of the last good build in place. */
try {
  const build = Bun.spawnSync(["cargo", "build", "--release", "-p", "ori-node"], { cwd: core, env, stdio: ["inherit", "inherit", "inherit"] });
  if (build.exitCode !== 0) throw new Error(`cargo build -p ori-node exited with ${build.exitCode}`);
  mkdirSync(join(core, "dist"), { recursive: true });
  copyFileSync(join(core, "target/release", library), join(core, "dist/ori-node.node"));
  console.log(`Built ${join(core, "dist/ori-node.node")}`);
} catch (error) {
  console.error(`Ori's Rust engine was not built: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
