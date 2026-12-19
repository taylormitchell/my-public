import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { currentHost } from "../../server/database-link";

export const WEB_BUILD = resolve(".e2e/web");

/** Each Playwright worker owns one API server and sample workspace. Bun serves the production web build. */
export function workerOrigin(): string {
  return `http://[::1]:${Number(process.env.ORI_E2E_PORT) + Number(process.env.TEST_PARALLEL_INDEX ?? 0)}`;
}

export async function startWorkerServer(): Promise<{ origin: string; stop(): Promise<void> }> {
  const origin = workerOrigin();
  const directory = mkdtempSync(join(tmpdir(), "ori-web-e2e-"));
  const workspace = join(directory, "workspace");
  const setup = spawnSync("bun", ["scripts/web-e2e-workspace.ts", workspace], { encoding: "utf8" });
  if (setup.status !== 0) throw new Error(`Sample workspace failed\n${setup.stderr}`);
  const server = spawn("bun", ["src/server/standalone.ts"], {
    env: {
      ...process.env,
      HOST: "::1",
      PORT: new URL(origin).port,
      ORI_ROOT: workspace,
      ORI_DB_HOST: currentHost(),
      ORI_DB_ROOT: join(directory, "db"),
      ORI_WEB_ROOT: WEB_BUILD,
      ORI_STRICT_CRITICAL_PATH: "1",
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const exited = new Promise<void>((done) => server.once("exit", () => done()));
  const stop = async () => {
    server.kill();
    await exited;
    rmSync(directory, { recursive: true, force: true });
  };
  for (const deadline = Date.now() + 10_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 20))) {
    if (server.exitCode !== null) break;
    if (await fetch(`${origin}/api/health`).then((response) => response.ok, () => false)) return { origin, stop };
  }
  await stop();
  throw new Error(`Ori server did not start on ${origin}`);
}
