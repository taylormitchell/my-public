import { resolve } from "node:path";

const workspaceRoot = resolve(import.meta.dir, "..");

for (const command of [["bun", "install"], ["bun", "link"], ["bun", "core/scripts/build-node.ts"]]) {
  const proc = Bun.spawn(command, { cwd: workspaceRoot, stdio: ["inherit", "inherit", "inherit"] });
  if (await proc.exited !== 0) throw new Error(`${command.join(" ")} failed`);
}
