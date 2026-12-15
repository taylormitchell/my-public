import { resolve } from "node:path";
import { downloadNativeLibrary } from "../src/server/rust/native-library";

const workspaceRoot = resolve(import.meta.dir, "..");

async function run(command: string[]) {
  const proc = Bun.spawn(command, { cwd: workspaceRoot, stdio: ["inherit", "inherit", "inherit"] });
  if (await proc.exited !== 0) throw new Error(`${command.join(" ")} failed`);
}

await run(["bun", "install"]);
await run(["bun", "link"]);
// The engine built from this Rust source is downloaded when my-public's workflow has published it, and built here otherwise.
try {
  await downloadNativeLibrary();
} catch (error) {
  const hasCargo = Bun.which("cargo") !== null || Bun.file(`${process.env.HOME}/.cargo/bin/cargo`).size > 0;
  if (!hasCargo) throw error;
  console.error(`${error instanceof Error ? error.message : error}. Building it.`);
  await run(["bun", "core/scripts/build-node.ts"]);
}
