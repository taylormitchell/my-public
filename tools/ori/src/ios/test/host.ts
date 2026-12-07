// The host side of the iOS UI tests: `bun src/ios/test/host.ts <run directory>`, started by `bun run ios:test` with ORI_HOST and ORI_DB_HOST set to `ios-test-host` and ORI_DB_ROOT inside the run directory.
// It builds a scratch workspace, publishes it to a folder store as the Tide device `ios-test-host`, leaves the simulator app an empty replica folder, which the app's own first sync fills as the device `ios-test-app`, and serves Ori over the host folder on 127.0.0.1. The app is the other device of the store. The tests play "another device" by calling this server (`/api/...`) and then `POST /host/sync`; the app also uses it as its my-pc (`/database/*`, `/opencode/*`, `/live`).
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createRunningClients } from "../../server/clients";
import { createOriServer } from "../../server/http";
import { buildLookSeed, withSessions, type Answered } from "../../desktop/look-seed";
import { buildFixture, withFixtureSessions } from "./fixture";

const run = resolve(process.argv[2] ?? "");
if (!run.startsWith("/tmp/ori-ios-e2e/")) throw new Error(`The run directory must be under /tmp/ori-ios-e2e/, not ${run}`);
if (!process.env.ORI_DB_ROOT?.startsWith(`${run}/`) || process.env.ORI_DB_HOST !== process.env.ORI_HOST) throw new Error("ORI_HOST, ORI_DB_HOST and ORI_DB_ROOT must put databases inside the run directory");

const root = join(run, "host", "my");
const store = { kind: "fs", dir: join(run, "store") };
const device = async (name: string, dir: string, state: string) => {
  const config = join(run, `${name}.json`);
  await mkdir(dir, { recursive: true });
  await writeFile(config, JSON.stringify({ device: name, workspace: "ori-ios-test", dir, state, store }));
  return config;
};
const tide = (config: string, ...args: string[]) => {
  const result = Bun.spawnSync(["tide", ...args, config], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`tide ${args.join(" ")} ${config} failed: ${result.stderr.toString()}${result.stdout.toString()}`);
};

const host = await device("ios-test-host", root, join(run, "host-state"));
tide(host, "init");
// `ORI_IOS_FIXTURE=look` builds the look seed instead, which the parity stories draw in every client (`scripts/parity-components.ts`).
await (process.env.ORI_IOS_FIXTURE === "look" ? buildLookSeed(root) : buildFixture(root));
tide(host, "sync");

await mkdir(join(run, "app", "my"), { recursive: true });

const app = createOriServer({ root, runningClients: createRunningClients() });
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    const look = process.env.ORI_IOS_FIXTURE === "look";
    if (path === "/api/live" || (!look && path === "/api/get")) {
      const response = await app.fetch(request);
      const body = await response.json() as Answered & { items?: Answered[] };
      (look ? withSessions : withFixtureSessions)([body, ...(body.items ?? [])]);
      return Response.json(body, { status: response.status });
    }
    if (path !== "/host/sync") return app.fetch(request);
    tide(host, "sync");
    return new Response("{}", { headers: { "content-type": "application/json" } });
  },
});
console.log(`READY ${server.port}`);
