// Runs the iOS UI suites on the simulator against a scratch workspace, on a Mac: `bun run ios:test [OriFlows|RowActionFlows|TodoFlows|CreationFlows ...] [--no-core] [--release] [--keep] [--test <name>]`.
// Each suite gets its own run directory under /tmp/ori-ios-e2e/: a folder Tide store, a host device with a fresh fixture (`host.ts`) and the app's replica. The app never opens R2 or reaches my-pc in this mode (docs/IOS.md, "UI tests").
import { existsSync } from "node:fs";
import { appendFile, mkdir, rm } from "node:fs/promises";
import { useSimulator } from "@my/libraries/ios-simulator";

const here = import.meta.dir;
const root = "/tmp/ori-ios-e2e";
const allSuites = ["OriFlows", "RowActionFlows", "TodoFlows", "CreationFlows"];
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const suites = args.filter((a) => allSuites.includes(a));
const only = args.includes("--test") ? `/${args[args.indexOf("--test") + 1]}` : "";
const backends = ["rust"];
const bundleId = "org.taylormitchell.ori";
const logDir = `${root}/logs`;
await mkdir(logDir, { recursive: true });

const build = Bun.spawnSync(["bun", `${here}/../build.ts`, "test", ...["--no-core", "--release"].filter(flag)], { stdout: "inherit", stderr: "inherit" });
if (build.exitCode !== 0) throw new Error("the build failed");
const simulator = (await useSimulator("ori", { name: process.env.ORI_SIM, boot: true })).name;

type Result = { suite: string; backend: string; ok: boolean; log: string };
const results: Result[] = [];

async function runSuite(suite: string, backend: string): Promise<Result> {
  const name = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${suite}-${backend}`;
  const run = `${root}/${name}`;
  const log = `${logDir}/${name}.log`;
  await mkdir(run, { recursive: true });
  const host = Bun.spawn(["bun", `${here}/host.ts`, run], {
    stdout: "pipe",
    stderr: Bun.file(`${logDir}/${name}.host.log`),
    env: { ...process.env, ORI_HOST: "ios-test-host", ORI_DB_HOST: "ios-test-host", ORI_DB_ROOT: `${run}/db` },
  });
  try {
    const reader = host.stdout.getReader();
    const first = await reader.read();
    const ready = new TextDecoder().decode(first.value).match(/READY (\d+)/);
    if (!ready) throw new Error(`the test host did not start; see ${logDir}/${name}.host.log`);
    const shots = `${run}/screenshots`;
    await mkdir(shots, { recursive: true });
    // Uninstalling drops the app's files, but the simulator's preferences daemon keeps its settings (groupings, layouts, recents) and
    // hands them to the next install, so they are deleted through it as well.
    Bun.spawnSync(["xcrun", "simctl", "uninstall", simulator, bundleId]);
    Bun.spawnSync(["xcrun", "simctl", "spawn", simulator, "defaults", "delete", bundleId]);
    const test = Bun.spawnSync(
      [
        "xcodebuild", "test-without-building", "-project", "Ori.xcodeproj", "-scheme", "Ori", "-configuration", flag("--release") ? "Release" : "Debug", "-destination", `platform=iOS Simulator,name=${simulator}`,
        "-derivedDataPath", `${here}/../build/derived`, `-only-testing:OriUITests/${suite}${only}`, "ARCHS=arm64",
      ],
      {
        cwd: `${here}/../app`,
        stdout: Bun.file(log),
        stderr: Bun.file(log),
        env: {
          ...process.env,
          TEST_RUNNER_ORI_TEST_DIR: run,
          TEST_RUNNER_ORI_HELPER_URL: `http://127.0.0.1:${ready[1]}`,
          TEST_RUNNER_ORI_BACKEND: backend,
          TEST_RUNNER_MOCKUP_OUT: shots,
        },
      },
    );
    const summary = (await Bun.file(log).text()).split("\n").filter((line) => /Test Case .* (passed|failed)|\*\* TEST/.test(line)).join("\n");
    // The replica starts empty, so a first sync that Tide refuses leaves it so (`ios-test/` is the fixture's folder).
    const synced = existsSync(`${run}/app/my/ios-test`);
    if (!synced) console.log(`${suite} (${backend}): the app's first sync did not fill its empty replica`);
    const ok = test.exitCode === 0 && synced;
    console.log(`${suite} (${backend}): ${ok ? "passed" : "FAILED"}\n${summary}`);
    return { suite, backend, ok, log };
  } finally {
    host.kill();
    if (!flag("--keep")) await rm(run, { recursive: true, force: true });
  }
}

for (const backend of backends) for (const suite of suites.length ? suites : allSuites) results.push(await runSuite(suite, backend));
await appendFile(`${logDir}/summary.txt`, `${new Date().toISOString()} ${results.map((r) => `${r.suite}/${r.backend}:${r.ok ? "ok" : "FAIL"}`).join(" ")}\n`);
console.log(results.map((r) => `${r.ok ? "passed" : "FAILED"}  ${r.suite} (${r.backend})${r.ok ? "" : `  ${r.log}`}`).join("\n"));
process.exit(results.every((r) => r.ok) ? 0 : 1);
