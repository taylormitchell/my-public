import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Builds `ori-store` (with `ori-view`'s bindings) to WebAssembly into `src/client/view-wasm`, the committed copy every client loads: `ori_view.js` (the wasm-bindgen glue), `ori_view_bg.wasm` and the type declarations.
 * Only a change to `ori-view` or `ori-store` needs it. `--check` builds into a scratch directory instead and fails when the committed copy differs, or skips when there is no Rust.
 * The output is the same on every host because the Rust toolchain and wasm-bindgen are pinned here, and the build maps its paths to fixed ones.
 */
const RUST = "1.99.1";
const WASM_BINDGEN = "0.2.100";
const core = join(import.meta.dir, "..");
const committed = join(core, "../src/client/view-wasm");
const cargoBin = `${process.env.HOME}/.cargo/bin`;
const env = { ...process.env, PATH: `${cargoBin}:${process.env.PATH}` };
const check = process.argv.includes("--check");

const output = (command: string[]) => {
  if (!Bun.which(command[0]!, { PATH: env.PATH })) return null;
  const result = Bun.spawnSync(command, { cwd: core, env });
  return result.success ? result.stdout.toString().trim() : null;
};
const run = (command: string[], extra: Record<string, string> = {}) => {
  const result = Bun.spawnSync(command, { cwd: core, env: { ...env, ...extra }, stdio: ["inherit", "inherit", "inherit"] });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")} exited with ${result.exitCode}`);
};

if (!output(["rustup", "--version"])) {
  if (check) {
    console.log("view-wasm: skipped, no Rust toolchain on this host");
    process.exit(0);
  }
  throw new Error("Building ori-view needs Rust (https://rustup.rs)");
}

run(["rustup", "toolchain", "install", RUST, "--profile", "minimal", "--target", "wasm32-unknown-unknown", "--no-self-update"]);
if (!output(["wasm-bindgen", "--version"])?.endsWith(WASM_BINDGEN)) run(["cargo", "install", "wasm-bindgen-cli", "--version", WASM_BINDGEN, "--locked"]);

const sysroot = output(["rustc", `+${RUST}`, "--print", "sysroot"])!;
const remap = [[core, "/ori-core"], [`${process.env.HOME}/.cargo`, "/cargo"], [sysroot, "/rustc"]].map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join(" ");
run(["cargo", `+${RUST}`, "build", "--profile", "wasm", "--target", "wasm32-unknown-unknown", "-p", "ori-store", "--features", "wasm"], { RUSTFLAGS: remap });

const out = check ? mkdtempSync(join(tmpdir(), "ori-view-wasm-")) : committed;
mkdirSync(out, { recursive: true });
run(["wasm-bindgen", "--target", "web", "--out-dir", out, "--out-name", "ori_view", join(core, "target/wasm32-unknown-unknown/wasm/ori_store.wasm")]);

if (!check) {
  console.log(`Built ${committed} (${(Bun.file(join(committed, "ori_view_bg.wasm")).size / 1024).toFixed(0)} KB wasm)`);
  process.exit(0);
}
const files = readdirSync(out);
const stale = files.filter((name) => !existsSync(join(committed, name)) || !readFileSync(join(out, name)).equals(readFileSync(join(committed, name))));
rmSync(out, { recursive: true });
if (stale.length) {
  console.error(`view-wasm: ${stale.join(", ")} in src/client/view-wasm differ from a build of core/ori-view. Run \`bun core/scripts/build-view.ts\` and commit the result.`);
  process.exit(1);
}
console.log(`view-wasm: src/client/view-wasm matches core/ori-view (${files.length} files)`);
