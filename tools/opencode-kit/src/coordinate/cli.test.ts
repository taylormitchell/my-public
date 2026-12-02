import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { record } from "./monitor";

test("helper starts a real detached watcher, enrolls before prompt, and explicit stop retains state", async () => {
  const directory = mkdtempSync(join(tmpdir(), "worker-monitor-cli-test-"));
  const bin = join(directory, "bin");
  mkdirSync(bin);
  const fakeCLI = `#!${process.execPath}
import { appendFileSync, existsSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
const args = process.argv.slice(2);
if (args[0] === "service" && args[1] === "status") {
  console.log("http://fixture.invalid");
} else if (args[0] === "api") {
  const method = args[1];
  const path = args[2];
  const body = args.includes("--data") ? JSON.parse(args[args.indexOf("--data") + 1]) : undefined;
  appendFileSync(process.env.MOCK_CALLS, JSON.stringify({ method, path, title: body?.title, location: body?.location, model: body?.model, permissions: body?.permissions, parentID: body?.parentID, delivery: body?.delivery, resume: body?.resume }) + "\\n");
  const id = process.env.MOCK_WORKER || "ses_fixtureWorker";
  if (method === "POST" && path === "/api/session") {
    const permissions = process.env.MOCK_CREATION === "missing" ? undefined
      : process.env.MOCK_CREATION === "overridden" ? [...body.permissions, { action: "*", resource: "*", effect: "allow" }]
      : body.permissions;
    console.log(JSON.stringify({ data: { id, permissions, ...(process.env.MOCK_CREATION === "child" ? { parentID: "ses_fixtureCoordinator" } : {}) } }));
  }
  else if (path.endsWith("/prompt")) {
    const worker = join(process.env.HOME, ".local/state/opencode-worker-monitor", hostname().replace(/\\.local$/, ""), "ses_fixtureCoordinator/workers/" + id + ".json");
    if (!existsSync(worker)) throw new Error("Prompt admitted before worker registration");
    console.log(JSON.stringify({ data: { id: "msg_fixture", sessionID: id, type: "user" } }));
   } else if (path.endsWith("/permission") || path.endsWith("/form")) console.log(JSON.stringify({ data: [] }));
   else if (path.includes("/message?")) console.log(JSON.stringify({ data: [], cursor: {} }));
  else console.log(JSON.stringify({ data: { id: path.split("/").at(-1), outcome: "succeeded", time: { idle: Date.now() } } }));
} else throw new Error("Unexpected CLI command");
`;
  writeFileSync(join(bin, "opencode"), fakeCLI, { mode: 0o700 });
  const calls = join(directory, "calls.jsonl");
  const prompt = join(directory, "prompt.md");
  writeFileSync(prompt, "Isolated fixture task; no inference.");
  const env = { ...process.env, HOME: directory, PATH: `${bin}:${process.env.PATH}`, MOCK_CALLS: calls };
  const root = join(directory, ".local/state/opencode-worker-monitor", hostname().replace(/\.local$/, ""), "ses_fixtureCoordinator");
  const invoke = async (args: string[], overrides: Record<string, string> = {}) => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), ...args], { env: { ...env, ...overrides }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (exit !== 0) throw new Error(stderr || stdout);
    return stdout;
  };
  try {
    const args = ["spawn", "ses_fixtureCoordinator", "--task", "Fixture", "--directory", directory, "--prompt-file", prompt];
    for (const option of ["--parentID", "--subagent", "--subtask"]) {
      await expect(invoke([...args, option, "ses_fixtureCoordinator"])).rejects.toThrow("unknown option");
    }
    expect(existsSync(calls)).toBe(false);
    await invoke(args);
    const value: unknown = JSON.parse(await invoke(["status", "ses_fixtureCoordinator"]));
    expect(value).toMatchObject({ running: true, fresh: true, observation: "healthy", registrations: [{ sessionID: "ses_fixtureWorker" }] });
    const requests: unknown[] = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const creation = requests.find((request) => record(request) && request.method === "POST" && request.path === "/api/session");
    expect(creation).toEqual({ method: "POST", path: "/api/session", title: "Fixture", location: { directory },
      permissions: [{ action: "subagent", resource: "*", effect: "deny" }] });
    expect(requests.find((request) => record(request) && request.path === "/api/session/ses_fixtureWorker/prompt"))
      .toEqual({ method: "POST", path: "/api/session/ses_fixtureWorker/prompt", delivery: "queue", resume: true });
    await invoke([...args, "--model", "fixture/model#custom"], { MOCK_WORKER: "ses_fixtureOverride" });
    const updated: unknown[] = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(updated.filter((request) => record(request) && request.path === "/api/session").at(-1))
      .toEqual({ method: "POST", path: "/api/session", title: "Fixture", location: { directory },
        model: { providerID: "fixture", id: "model", variant: "custom" },
        permissions: [{ action: "subagent", resource: "*", effect: "deny" }] });
     await invoke(["register", "ses_fixtureCoordinator", "ses_fixtureReused", "--task", "Existing fixture"]);
     expect(existsSync(join(root, "workers/ses_fixtureReused.json"))).toBe(true);
     await invoke(["mark-reported", "ses_fixtureCoordinator", "ses_fixtureWorker", "per_knownFixture"]);
     expect(JSON.parse(readFileSync(join(root, "workers/ses_fixtureWorker.json"), "utf8"))).toMatchObject({ reported: ["per_knownFixture"] });
    for (const mode of ["child", "missing", "overridden"]) {
      const worker = `ses_fixtureRejected${mode}`;
      await expect(invoke(args, { MOCK_WORKER: worker, MOCK_CREATION: mode }))
        .rejects.toThrow(mode === "child" ? "Top-level worker creation not confirmed" : "subagent denial not confirmed");
      expect(existsSync(join(root, "workers", `${worker}.json`))).toBe(false);
      const rejected: unknown[] = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      expect(rejected.some((request) => record(request) && request.path === `/api/session/${worker}/prompt`)).toBe(false);
    }
    const health: unknown = JSON.parse(readFileSync(join(root, "health.json"), "utf8"));
    if (!record(health)) throw new Error("Invalid fixture health");
    writeFileSync(join(root, "health.json"), JSON.stringify({ ...health, deliveryHealth: "degraded", unresolvedDeliveryIssues: 1 }));
    const degraded = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "status", "ses_fixtureCoordinator"], { env, stdout: "pipe", stderr: "pipe" });
    const [degradedOutput, , degradedExit] = await Promise.all([new Response(degraded.stdout).text(), new Response(degraded.stderr).text(), degraded.exited]);
    expect(degradedExit).toBe(1);
    expect(JSON.parse(degradedOutput)).toMatchObject({ observation: "healthy", deliveryHealth: "degraded", running: true });
    writeFileSync(join(root, "health.json"), JSON.stringify(health));
    await invoke(["stop", "ses_fixtureCoordinator"]);
    for (let attempt = 0; attempt < 40 && existsSync(join(root, "pid")); attempt++) await Bun.sleep(50);
    expect(existsSync(join(root, "pid"))).toBe(false);
    expect(existsSync(join(root, "workers/ses_fixtureWorker.json"))).toBe(true);
    expect(existsSync(join(root, "workers/ses_fixtureOverride.json"))).toBe(true);
    expect(readFileSync(join(root, "status.log"), "utf8")).toContain("MONITOR STOPPED");
    await invoke(["start", "ses_fixtureCoordinator"]);
    const restarted: unknown = JSON.parse(await invoke(["status", "ses_fixtureCoordinator"]));
    expect(restarted).toMatchObject({ running: true, fresh: true, observation: "healthy", workers: 3,
      registrations: expect.arrayContaining([expect.objectContaining({ sessionID: "ses_fixtureWorker" }), expect.objectContaining({ sessionID: "ses_fixtureOverride" }),
        expect.objectContaining({ sessionID: "ses_fixtureReused" })]) });
    const restartedCalls: unknown[] = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(restartedCalls.filter((request) => record(request) && request.path === "/api/session")).toHaveLength(5);
    expect(restartedCalls.some((request) => record(request) && request.method === "PATCH")).toBe(false);
    await invoke(["unregister", "ses_fixtureCoordinator", "ses_fixtureWorker"]);
    expect(existsSync(join(root, "workers/ses_fixtureWorker.json"))).toBe(false);
  } finally {
    if (existsSync(join(root, "pid"))) {
      await invoke(["stop", "ses_fixtureCoordinator"]);
      for (let attempt = 0; attempt < 40 && existsSync(join(root, "pid")); attempt++) await Bun.sleep(50);
    }
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);

test("a real watcher crash writes health/log state without calling even a fake notification helper", async () => {
  const directory = mkdtempSync(join(tmpdir(), "worker-monitor-silent-test-"));
  const root = join(directory, ".local/state/opencode-worker-monitor", hostname().replace(/\.local$/, ""), "ses_fixtureCrash");
  mkdirSync(join(root, "workers"), { recursive: true });
  writeFileSync(join(root, "coordinator.json"), JSON.stringify({ sessionID: "ses_fixtureCrash", since: Date.now() }));
  writeFileSync(join(root, "workers/broken.json"), "invalid fixture JSON");
  mkdirSync(join(directory, "work/bin"), { recursive: true });
  const marker = join(directory, "notification-called");
  writeFileSync(join(directory, "work/bin/notify"), `#!${process.execPath}\nawait Bun.write(${JSON.stringify(marker)}, "unexpected notification");\n`, { mode: 0o700 });
  try {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "run", "ses_fixtureCrash"], {
      env: { ...process.env, HOME: directory }, stdout: "pipe", stderr: "pipe",
    });
    const [, , exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(exit).toBe(1);
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(root, "status.log"), "utf8")).toContain("MONITOR CRASHED");
    expect(JSON.parse(readFileSync(join(root, "health.json"), "utf8"))).toMatchObject({ observation: "stopped" });
    expect(existsSync(join(root, "pid"))).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
