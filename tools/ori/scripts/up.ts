import { resolve } from "node:path";

const workspaceRoot = resolve(import.meta.dir, "..");

// A machine without cargo downloads the prebuilt engine on first run instead (`engine.json`).
const hasCargo = Bun.which("cargo") !== null || Bun.file(`${process.env.HOME}/.cargo/bin/cargo`).size > 0;
for (const command of [["bun", "install"], ["bun", "link"], ...(hasCargo ? [["bun", "core/scripts/build-node.ts"]] : [])]) {
  const proc = Bun.spawn(command, { cwd: workspaceRoot, stdio: ["inherit", "inherit", "inherit"] });
  if (await proc.exited !== 0) throw new Error(`${command.join(" ")} failed`);
}
