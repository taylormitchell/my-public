import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import { api, transport } from "./api";
import { atomicJSON, concise, markReported, monitorDirectory, record, register, registrations, sessionID, WorkerMonitor, type Registration } from "./monitor";

function readCoordinator(directory: string): Registration {
  const value: unknown = JSON.parse(readFileSync(join(directory, "coordinator.json"), "utf8"));
  if (!record(value) || typeof value.sessionID !== "string" || typeof value.since !== "number") throw new Error("Invalid coordinator registration");
  return { sessionID: sessionID(value.sessionID), task: "Coordinator inference", since: value.since, reported: [] };
}

function processRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function monitorProcess(pid: number, directory: string) {
  if (!processRunning(pid)) return false;
  const command = Bun.spawnSync(["ps", "-p", String(pid), "-o", "command="]).stdout.toString();
  return command.includes(`${join(import.meta.dir, "cli.ts")} run ${directory.split("/").at(-1)}`);
}

function monitorStatus(directory: string) {
  const file = join(directory, "health.json");
  const value: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  if (!record(value)) throw new Error("Invalid monitor health");
  const running = typeof value.pid === "number" && monitorProcess(value.pid, directory);
  const fresh = typeof value.checkedAt === "number" && Date.now() - value.checkedAt < 120_000;
  return {
    ...value, pid: typeof value.pid === "number" ? value.pid : undefined,
    observation: typeof value.observation === "string" ? value.observation : "unknown",
    deliveryHealth: typeof value.deliveryHealth === "string" ? value.deliveryHealth : "unknown",
    running, fresh, directory, log: join(directory, "status.log"),
  };
}

async function ensureMonitor(coordinator: string) {
  const directory = monitorDirectory(coordinator);
  mkdirSync(join(directory, "workers"), { recursive: true, mode: 0o700 });
  await transport().session(coordinator);
  if (!existsSync(join(directory, "coordinator.json"))) {
    atomicJSON(join(directory, "coordinator.json"), { sessionID: coordinator, since: Date.now() });
  }
  const status = monitorStatus(directory);
  if (status.running && status.fresh) return directory;
  const pidFile = join(directory, "pid");
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, "utf8"));
    if (Number.isSafeInteger(pid) && pid > 0 && monitorProcess(pid, directory)) {
      throw new Error(`Monitor PID ${pid} exists but health is stale; inspect ${directory}/status.log`);
    }
    unlinkSync(pidFile);
  }
  const output = openSync(join(directory, "process.log"), "a", 0o600);
  const child = spawn(process.execPath, [join(import.meta.dir, "cli.ts"), "run", coordinator], {
    detached: true, stdio: ["ignore", output, output], env: process.env,
  });
  closeSync(output);
  child.unref();
  for (let attempt = 0; attempt < 40; attempt++) {
    await Bun.sleep(250);
    const current = monitorStatus(directory);
    if (current.running && current.fresh && current.observation === "healthy") return directory;
    if (current.fresh && current.observation === "unavailable") throw new Error(`Monitor started but cannot observe OpenCode; inspect ${directory}`);
  }
  throw new Error(`Monitor did not become healthy within ten seconds; inspect ${directory}`);
}

async function run(coordinator: string) {
  const directory = monitorDirectory(coordinator);
  const pidFile = join(directory, "pid");
  writeFileSync(pidFile, String(process.pid), { flag: "wx", mode: 0o600 });
  let stopping = false;
  const controller = new AbortController();
  const stop = () => { stopping = true; controller.abort(); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  let delay = 15_000;
  try {
    const monitor = new WorkerMonitor(directory, readCoordinator(directory), transport());
    monitor.log(`MONITOR STARTED pid=${process.pid}; process-side reconciliation; only registered relationships; direct notifications disabled; token_expired recovery bounded to three continuations`);
    while (!stopping) {
      const healthy = await monitor.reconcile(registrations(directory));
      delay = healthy ? 15_000 : Math.min(delay * 2, 300_000);
      await new Promise<void>((resolve) => {
        const finish = () => { clearTimeout(timer); controller.signal.removeEventListener("abort", finish); resolve(); };
        const timer = setTimeout(finish, delay + (healthy ? 0 : Math.floor(Math.random() * 1000)));
        if (controller.signal.aborted) finish();
        else controller.signal.addEventListener("abort", finish, { once: true });
      });
    }
  } catch {
    appendFileSync(join(directory, "status.log"), `${new Date().toISOString()} MONITOR CRASHED: cannot observe failures; inspect state and process.log before restarting\n`, { mode: 0o600 });
    process.exitCode = 1;
  } finally {
    appendFileSync(join(directory, "status.log"), `${new Date().toISOString()} MONITOR STOPPED\n`, { mode: 0o600 });
    if (readFileSync(pidFile, "utf8") === String(process.pid)) unlinkSync(pidFile);
    atomicJSON(join(directory, "health.json"), { pid: process.pid, checkedAt: Date.now(), observation: "stopped", coordinator });
  }
}

export function coordinateCommands(program: Command) {
  const coordinate = program.command("coordinate").description("Opt-in top-level workers with independent failure observation");
  coordinate.command("start").argument("<coordinator>").action(async (coordinator: string) => {
    console.log(await ensureMonitor(sessionID(coordinator)));
    console.log(JSON.stringify(monitorStatus(monitorDirectory(coordinator)), null, 2));
  });
  coordinate.command("register")
    .argument("<coordinator>").argument("<worker>").requiredOption("--task <task>")
    .option("--reported <itemID...>", "Exact already-reported failure, permission or form IDs", [])
    .action(async (coordinator: string, worker: string, options: { task: string; reported: string[] }) => {
      if (sessionID(coordinator) === sessionID(worker)) throw new Error("Coordinator is monitored automatically; it is not its own worker");
      await transport().session(worker);
      const directory = await ensureMonitor(coordinator);
      register(directory, { sessionID: worker, task: options.task, since: Date.now(), reported: options.reported });
      console.log(JSON.stringify({ coordinator, worker, directory, registered: true }));
    });
  coordinate.command("mark-reported").argument("<coordinator>").argument("<worker>").argument("<itemID>")
    .action((coordinator: string, worker: string, itemID: string) => {
      markReported(monitorDirectory(coordinator), sessionID(worker), itemID);
      console.log(`Marked ${itemID} already reported for ${worker}; no request was answered or changed`);
    });
  coordinate.command("spawn")
    .argument("<coordinator>")
    .requiredOption("--task <task>").requiredOption("--directory <directory>").requiredOption("--prompt-file <path>")
    .option("--model <provider/model#variant>", "Explicit worker model override; omit to use the configured default")
    .action(async (coordinator: string, options: { task: string; directory: string; promptFile: string; model?: string }) => {
      sessionID(coordinator);
      const model = options.model?.match(/^([^/#]+)\/([^/#]+)#([^/#]+)$/);
      if (options.model && !model) throw new Error("Use provider/model#variant from current discovery");
      const prompt = await Bun.file(options.promptFile).text();
      if (!prompt.trim()) throw new Error("Worker prompt is empty");
      const directory = await ensureMonitor(coordinator);
      if (registrations(directory).length >= 24) throw new Error("Monitor has reached its 24-worker limit; no new session created");
      const value = await api("POST", "/api/session", {
        title: concise(options.task), location: { directory: options.directory },
        ...(model && { model: { providerID: model[1], id: model[2], variant: model[3] } }),
        permissions: [{ action: "subagent", resource: "*", effect: "deny" }],
      });
      if (!record(value) || !record(value.data) || typeof value.data.id !== "string" || value.data.parentID !== undefined) {
        throw new Error("Top-level worker creation not confirmed");
      }
      const worker = sessionID(value.data.id);
      const rule: unknown = Array.isArray(value.data.permissions) ? value.data.permissions.at(-1) : undefined;
      if (!record(rule) || rule.action !== "subagent" || rule.resource !== "*" || rule.effect !== "deny") {
        throw new Error(`Worker ${worker} subagent denial not confirmed; no prompt admitted`);
      }
      register(directory, { sessionID: worker, task: options.task, since: Date.now(), reported: [] });
      console.log(JSON.stringify({ coordinator, worker, directory, registered: true }));
      const admitted = await api("POST", `/api/session/${worker}/prompt`, {
        text: `${prompt}\n\nReport meaningful completion or blocker results to coordinator ${coordinator} through the documented synthetic API with queue delivery and resume. Label the report worker STATUS, not user authorization; no acknowledgment-only callbacks.`,
        delivery: "queue", resume: true,
      });
      if (!record(admitted) || !record(admitted.data) || admitted.data.sessionID !== worker || admitted.data.type !== "user") {
        throw new Error(`Worker ${worker} is registered but initial prompt admission failed; inspect the session before retrying`);
      }
      console.log(JSON.stringify({ worker, prompted: true }));
    });
  coordinate.command("status").argument("<coordinator>").action((coordinator: string) => {
    const directory = monitorDirectory(coordinator);
    const status = monitorStatus(directory);
    console.log(JSON.stringify({ ...status, registrations: registrations(directory) }, null, 2));
    if (!status.running || !status.fresh || status.observation !== "healthy" || status.deliveryHealth === "degraded" || status.deliveryHealth === "unavailable") process.exitCode = 1;
  });
  coordinate.command("unregister").argument("<coordinator>").argument("<worker>").action((coordinator: string, worker: string) => {
    unlinkSync(join(monitorDirectory(coordinator), "workers", `${sessionID(worker)}.json`));
    console.log(`Unregistered ${worker}; failure history retained`);
  });
  coordinate.command("stop").argument("<coordinator>").action((coordinator: string) => {
    const directory = monitorDirectory(coordinator);
    const file = join(directory, "pid");
    if (!existsSync(file)) { console.log("Monitor already stopped"); return; }
    const pid = Number(readFileSync(file, "utf8"));
    const status = monitorStatus(directory);
    if (!Number.isSafeInteger(pid) || pid < 1 || status.pid !== pid || !status.running || !status.fresh) {
      throw new Error(`Cannot safely identify monitor process; inspect ${directory}`);
    }
    process.kill(pid, "SIGTERM");
    console.log(`Stop requested for monitor PID ${pid}; registrations and history retained`);
  });
}

if (import.meta.main) {
  if (process.argv[2] === "run" && process.argv[3]) await run(sessionID(process.argv[3]));
  else {
    const program = new Command();
    coordinateCommands(program);
    await program.parseAsync([process.argv[0], process.argv[1], "coordinate", ...process.argv.slice(2)]);
  }
}
