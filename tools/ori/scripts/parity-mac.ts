// The Mac's half of the native parity check (design/consistency.md 5.1). It runs what only the Mac can and writes the verdict to
// design/parity/report.json, which Tide syncs and scripts/parity.test.ts reads in `bun run test` on any host.
//
//   bun scripts/parity-mac.ts            run what is due: the native section when its inputs changed since its verdict; iOS when
//                                        its inputs changed and its verdict is over 20 hours old, and no other iOS build or test runs;
//                                        either again when its verdict holds an error and is over 2 hours old, since an error can come from a busy Mac;
//                                        neither while the Mac is busy, since the desktop's tests hold frame-time budgets, unless the
//                                        verdict is over half the hours the check allows (STALE_AFTER_HOURS) old
//   bun scripts/parity-mac.ts --force    run both now, unless the Mac is busy (iOS also skips while another iOS build or test runs)
//   bun scripts/parity-mac.ts --install  install the launchd agent com.taylor.ori-parity (every 30 minutes while awake) and start it;
//                                        the desktop app's auto-apply runs this after each build (src/desktop/package.json)
//
// The native section is the desktop's `cargo test --release --tests` and the expect tree of every story that has one, for the
// macOS app and web desktop; the iOS section is the ParityStories suite's trees. Output goes to /tmp/ori-parity.log.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir, hostname, loadavg, userInfo } from "node:os";
import { join } from "node:path";
import { stories, type Story } from "./parity-lib";
import { desktop, expectedPath, ios, treeDiff, webDesktop, type Client } from "./parity-trees";
import { REPORT, STALE_AFTER_HOURS, inputsHash, ori, readReport, type Result, type Run, type Section } from "./parity-verdict";

const LABEL = "com.taylor.ori-parity";
const LOG = "/tmp/ori-parity.log";
const PATH = [`${homedir()}/.local/bin`, `${homedir()}/.bun/bin`, `${homedir()}/.cargo/bin`, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":");
const IOS_EVERY_HOURS = 20;
const ERROR_RETRY_HOURS = 2;

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

function sh(command: string[], cwd = ori): { ok: boolean; output: string } {
  const run = Bun.spawnSync(command, { cwd, env: { ...process.env, PATH }, stdout: "pipe", stderr: "pipe" });
  return { ok: run.exitCode === 0, output: `${run.stdout}${run.stderr}` };
}

const tail = (text: string, lines = 80) => text.trimEnd().split("\n").slice(-lines).join("\n");

async function tree(client: Client, s: Story, draw: (s: Story) => Promise<string>): Promise<Result> {
  const subject = `tree:${s.id}`;
  try {
    const diff = treeDiff(client, s.id, await draw(s));
    if (diff === undefined) return { client, subject, status: "error", error: `no expected tree at ${expectedPath(client, s.id)}` };
    return diff ? { client, subject, status: "diff", diff } : { client, subject, status: "ok" };
  } catch (error) {
    return { client, subject, status: "error", error: tail(String((error as Error).stack ?? error)) };
  }
}

const withTree = (client: Client) => stories.filter((s) => existsSync(join(ori, expectedPath(client, s.id))) && !(client === "ios" && s.ios?.skip));

/** The look server and the iOS test host run Ori's server, which needs the native engine built for the current source. */
function engine() {
  const build = sh(["bun", "core/scripts/build-node.ts"]);
  if (!build.ok) throw new Error(`bun core/scripts/build-node.ts failed\n${tail(build.output)}`);
}

async function native(): Promise<Result[]> {
  engine();
  const app = join(ori, "src/desktop");
  const build = sh(["cargo", "build", "--release", "--bin", "ori-desktop"], app);
  log(`cargo build: ${build.ok ? "ok" : "failed"}`);
  let tests = sh(["cargo", "test", "--release", "--tests", "--no-fail-fast"], app);
  // Some tests hold frame-time budgets, which a busy Mac can miss, so a failing test file has to fail again alone, three times in a row, to count.
  const failing = [...new Set([...tests.output.matchAll(/`--test (\w+)`/g)].map((m) => m[1]!))];
  if (!tests.ok && failing.length) {
    const repeats = failing.map((name) => {
      const attempts: { ok: boolean; output: string }[] = [];
      while (attempts.length < 3 && !attempts.some((attempt) => attempt.ok)) attempts.push(sh(["cargo", "test", "--release", "--test", name], app));
      return { ok: attempts.some((attempt) => attempt.ok), output: attempts.map((attempt) => attempt.output).join("\n") };
    });
    tests = { ok: repeats.every((r) => r.ok), output: `${tests.output}\n--- repeated alone: ${failing.join(", ")} ---\n${repeats.map((r) => r.output).join("\n")}` };
  }
  log(`cargo test: ${tests.ok ? "ok" : "failed"}${failing.length ? ` (repeated ${failing.join(", ")})` : ""}`);
  const results: Result[] = [tests.ok ? { client: "desktop", subject: "cargo-tests", status: "ok" } : { client: "desktop", subject: "cargo-tests", status: "error", error: tail(tests.output) }];
  const web = sh(["bun", "run", "build:web"]);
  if (!web.ok) throw new Error(`bun run build:web failed\n${tail(web.output)}`);
  for (const s of withTree("web-desktop")) {
    results.push(await tree("web-desktop", s, (story) => webDesktop(story)));
    results.push(build.ok ? await tree("desktop", s, desktop) : { client: "desktop", subject: `tree:${s.id}`, status: "error", error: `cargo build failed\n${tail(build.output)}` });
    log(`${s.id}: ${results.slice(-2).map((r) => `${r.client} ${r.status}`).join(", ")}`);
  }
  return results;
}

/** Each story in its own ParityStories run, as its tree was promoted: the suite's test host keeps one workspace across stories, so one story's expansions would show in the next. */
async function iosTrees(): Promise<Result[]> {
  engine();
  const results: Result[] = [];
  for (const s of withTree("ios")) {
    results.push(await tree("ios", s, (story) => ios(story, false)));
    log(`ios ${s.id}: ${results.at(-1)!.status}`);
  }
  return results;
}

function against(): Pick<Run, "changeset" | "commit"> {
  const status = sh(["tide", "status", "--json"], join(homedir(), "my"));
  const commit = sh(["git", "rev-parse", "--short", "HEAD"], join(homedir(), "my"));
  return { changeset: status.ok ? (JSON.parse(status.output).head ?? null) : null, commit: commit.ok ? commit.output.trim() : null };
}

/** One run at a time: the launchd timer and an app build can start it together. */
function lock(): (() => void) | undefined {
  const path = "/tmp/ori-parity.lock";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return () => rmSync(path, { force: true });
    } catch {
      const holder = Number(readFileSync(path, "utf8"));
      try { process.kill(holder, 0); return undefined; } catch { rmSync(path, { force: true }); }
    }
  }
  return undefined;
}

async function runDue(force: boolean) {
  const release = lock();
  if (!release) { log("another run holds /tmp/ori-parity.lock"); return; }
  try {
    const due = (section: Section, inputs: string): boolean => {
      const last = readReport()[section];
      if (force || !last) return true;
      if (last.inputs === inputs) return last.results.some((result) => result.status === "error") && Date.now() - Date.parse(last.ranAt) > ERROR_RETRY_HOURS * 3_600_000;
      return section === "native" || Date.now() - Date.parse(last.ranAt) > IOS_EVERY_HOURS * 3_600_000;
    };
    for (const section of ["native", "ios"] as const) {
      const inputs = inputsHash(section);
      if (!due(section, inputs)) { log(`${section}: inputs unchanged or run recently, skipped`); continue; }
      // The desktop's tests hold frame-time budgets that a busy Mac misses, so a busy Mac waits for the next run, until the verdict is half as old as the check allows.
      const last = readReport()[section];
      const starved = last && Date.now() - Date.parse(last.ranAt) > (STALE_AFTER_HOURS[section] / 2) * 3_600_000;
      if (!starved && loadavg()[0] > cpus().length * 0.75) { log(`${section}: the Mac is busy (load ${loadavg()[0].toFixed(1)} on ${cpus().length} cores), skipped until the next run`); continue; }
      if (section === "ios" && (sh(["pgrep", "-x", "xcodebuild"]).ok || sh(["pgrep", "-f", "src/ios/(build|test/run)\\.ts"]).ok)) { log("ios: another iOS build or test run is going, skipped"); continue; }
      log(`${section}: running`);
      const ranAt = new Date().toISOString();
      const results = await (section === "native" ? native() : iosTrees()).catch((error: Error): Result[] => [{ client: section === "native" ? "desktop" : "ios", subject: "setup", status: "error", error: tail(String(error.stack ?? error)) }]);
      const run: Run = { ranAt, host: hostname().replace(/\.local$/, ""), ...against(), inputs, results };
      const report = { ...readReport(), [section]: run };
      writeFileSync(join(ori, REPORT), `${JSON.stringify(report, null, 2)}\n`);
      log(`${section}: wrote ${REPORT}: ${results.filter((r) => r.status !== "ok").map((r) => `${r.client} ${r.subject} ${r.status}`).join(", ") || "all ok"}`);
    }
  } finally {
    release();
  }
}

function install() {
  if (process.platform !== "darwin") throw new Error("the parity job runs on the Mac");
  const domain = `gui/${userInfo().uid}`;
  const plistPath = join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`);
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
      <string>${process.execPath}</string>
      <string>scripts/parity-mac.ts</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${ori}</string>
    <key>EnvironmentVariables</key>
    <dict>
      <key>PATH</key>
      <string>${PATH}</string>
    </dict>
    <key>StartInterval</key>
    <integer>1800</integer>
    <key>LowPriorityIO</key>
    <true/>
    <key>Nice</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    <string>${LOG}</string>
    <key>StandardErrorPath</key>
    <string>${LOG}</string>
  </dict>
</plist>
`;
  const loaded = sh(["launchctl", "print", `${domain}/${LABEL}`]).ok;
  if (!loaded || !existsSync(plistPath) || readFileSync(plistPath, "utf8") !== plist) {
    sh(["launchctl", "bootout", `${domain}/${LABEL}`]);
    mkdirSync(join(plistPath, ".."), { recursive: true });
    writeFileSync(plistPath, plist);
    const boot = sh(["launchctl", "bootstrap", domain, plistPath]);
    if (!boot.ok) throw new Error(`launchctl bootstrap failed: ${boot.output}`);
    log(`installed ${plistPath}`);
  }
  sh(["launchctl", "kickstart", `${domain}/${LABEL}`]);
  log(`started ${LABEL}; output in ${LOG}`);
}

if (process.argv.includes("--install")) install();
else await runDue(process.argv.includes("--force"));
