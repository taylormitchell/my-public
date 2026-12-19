import { test } from "bun:test";
import { join } from "node:path";

test("the command matrix has no unexcepted gap, drift, or stale or invalid exception", () => {
  const run = Bun.spawnSync(["bun", "scripts/parity.ts", "--check"], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`bun scripts/parity.ts --check failed:\n${run.stdout}${run.stderr}`);
});
