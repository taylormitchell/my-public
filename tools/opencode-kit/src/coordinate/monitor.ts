import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

export type Registration = {
  sessionID: string;
  task: string;
  since: number;
  reported: string[];
};

export type Session = {
  id: string;
  outcome?: string;
  idle?: number;
};

export type Assistant = {
  id: string;
  created: number;
  completed?: number;
  finish?: string;
  error?: { type: string; message: string; status?: number };
  retry: boolean;
};

export class ObservationError extends Error {}

export type PendingInput = { id: string; kind: "permission" | "question"; summary: string };

type Notice = {
  sessionID: string;
  task: string;
  evidence: string;
  error: string;
  action: string;
  text: string;
  id: string;
  attempts: number;
  nextAttempt: number;
  delivery: "pending" | "admitted" | "blocked" | "reported" | "local-only" | "suppressed";
};

type Recovery = {
  episode: string;
  evidence: string;
  failedAt: number;
  attempts: number;
  nextAttempt: number;
  lastAttempt: string;
  blocked: boolean;
};

type State = {
  notices: Notice[];
  scans: Record<string, number>;
  issues: string[];
  recoveries: Record<string, Recovery>;
  interruptions: Record<string, { sessionID: string; evidence: string; completed: number; outcome: "pending" | "interrupted" | "failed" | "succeeded"; idleID?: string }>;
};

export type Transport = {
  ready(): Promise<void>;
  session(sessionID: string): Promise<Session>;
  assistants(sessionID: string, cursor?: string): Promise<{ data: Assistant[]; next?: string }>;
  assistant(sessionID: string, messageID: string): Promise<Assistant>;
  settlement(sessionID: string, messageID: string, completed: number): Promise<{ id: string; outcome: "interrupted" | "failed" | "succeeded" } | undefined>;
  receipt(sessionID: string, messageID: string): Promise<"queued" | "projected" | undefined>;
  inputs(sessionID: string): Promise<PendingInput[]>;
  canResume(sessionID: string, evidence: string): Promise<boolean>;
  resume(sessionID: string, id: string): Promise<void>;
  deliver(sessionID: string, notice: { id: string; text: string; resume: boolean }): Promise<void>;
};

export function tokenExpired(error: Assistant["error"]) {
  return (error?.type === "provider.invalid-request" || error?.type === "provider.transport") && /^token_expired\s*:/i.test(error.message);
}

export function sessionID(value: string) {
  if (!/^ses_[a-zA-Z0-9]+$/.test(value)) throw new Error("Invalid session ID");
  return value;
}

export function monitorDirectory(coordinator: string) {
  return join(homedir(), ".local", "state", "opencode-worker-monitor", hostname().replace(/\.local$/, ""), sessionID(coordinator));
}

export function atomicJSON(file: string, value: unknown) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(temporary, file);
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function concise(value: string) {
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk-|sk_|ghp_|gho_)[a-zA-Z0-9_-]+/g, "[redacted]")
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password)\s*[:=]\s*[^\s,;]+/gi, "$1 [redacted]")
    .replace(/[\x00-\x1f\x7f"\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

export function inputSummary(value: string) {
  return concise(value
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\b([\w-]*(?:token|password|secret|api[_-]?key|authorization)[\w-]*)\s*(?:[:=]|\s)\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1=[redacted]"));
}

export function registrations(directory: string): Registration[] {
  return readdirSync(join(directory, "workers")).filter((file) => file.endsWith(".json")).map((file) => {
    const value: unknown = JSON.parse(readFileSync(join(directory, "workers", file), "utf8"));
    if (!record(value) || typeof value.sessionID !== "string" || typeof value.task !== "string" ||
      typeof value.since !== "number" || !Number.isFinite(value.since) || !Array.isArray(value.reported) ||
      !value.reported.every((id): id is string => typeof id === "string")) throw new Error(`Invalid registration: ${file}`);
    return { sessionID: sessionID(value.sessionID), task: concise(value.task), since: value.since, reported: value.reported };
  });
}

export function register(directory: string, worker: Registration) {
  mkdirSync(join(directory, "workers"), { recursive: true, mode: 0o700 });
  const file = join(directory, "workers", `${sessionID(worker.sessionID)}.json`);
  if (existsSync(file)) throw new Error("Worker already registered; unregister it before changing its assignment");
  if (registrations(directory).length >= 24) throw new Error("This lightweight monitor supports at most 24 registered workers");
  atomicJSON(file, { ...worker, task: concise(worker.task) });
}

export function markReported(directory: string, workerID: string, evidence: string) {
  if (!/^(?:msg_|per_|frm_)[a-zA-Z0-9_]+$/.test(evidence)) throw new Error("Expected a message, permission or form ID");
  const worker = registrations(directory).find((worker) => worker.sessionID === sessionID(workerID));
  if (!worker) throw new Error("Worker is not registered");
  atomicJSON(join(directory, "workers", `${worker.sessionID}.json`), { ...worker, reported: [...new Set([...worker.reported, evidence])] });
}

function readState(directory: string): State {
  const file = join(directory, "state.json");
  if (!existsSync(file)) return { notices: [], scans: {}, issues: [], recoveries: {}, interruptions: {} };
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!record(value) || !Array.isArray(value.notices) || !record(value.scans) || !Array.isArray(value.issues)) {
    throw new Error("Invalid monitor state");
  }
  const notices = value.notices.map((notice): Notice => {
    if (!record(notice) || typeof notice.sessionID !== "string" || typeof notice.task !== "string" ||
      typeof notice.evidence !== "string" || typeof notice.error !== "string" || typeof notice.action !== "string" ||
      typeof notice.text !== "string" || typeof notice.id !== "string" || typeof notice.attempts !== "number" ||
      typeof notice.nextAttempt !== "number" ||
        (notice.delivery !== "pending" && notice.delivery !== "admitted" && notice.delivery !== "blocked" && notice.delivery !== "suppressed" &&
        notice.delivery !== "reported" && notice.delivery !== "local-only")) throw new Error("Invalid failure notice");
    return {
      sessionID: notice.sessionID, task: notice.task, evidence: notice.evidence, error: notice.error,
      action: notice.action, text: notice.text, id: notice.id, attempts: notice.attempts,
      nextAttempt: notice.nextAttempt, delivery: notice.delivery,
    };
  });
  const scans: Record<string, number> = {};
  for (const [id, time] of Object.entries(value.scans)) {
    if (typeof time !== "number" || !Number.isFinite(time)) throw new Error("Invalid scan cursor");
    scans[id] = time;
  }
  if (!value.issues.every((issue): issue is string => typeof issue === "string")) throw new Error("Invalid monitor issues");
  const recoveries: Record<string, Recovery> = {};
  if (value.recoveries !== undefined) {
    if (!record(value.recoveries)) throw new Error("Invalid recovery state");
    for (const [id, recovery] of Object.entries(value.recoveries)) {
      if (!record(recovery) || typeof recovery.episode !== "string" || typeof recovery.evidence !== "string" ||
        typeof recovery.failedAt !== "number" || !Number.isFinite(recovery.failedAt) ||
        typeof recovery.attempts !== "number" || !Number.isInteger(recovery.attempts) || recovery.attempts < 0 || recovery.attempts > 3 ||
        typeof recovery.nextAttempt !== "number" || !Number.isFinite(recovery.nextAttempt) ||
        typeof recovery.lastAttempt !== "string" || typeof recovery.blocked !== "boolean") throw new Error("Invalid token-expired recovery");
      recoveries[sessionID(id)] = {
        episode: recovery.episode, evidence: recovery.evidence, failedAt: recovery.failedAt,
        attempts: recovery.attempts, nextAttempt: recovery.nextAttempt, lastAttempt: recovery.lastAttempt, blocked: recovery.blocked,
      };
    }
  }
  const interruptions: State["interruptions"] = {};
  if (value.interruptions !== undefined) {
    if (!record(value.interruptions)) throw new Error("Invalid interruption state");
    for (const [key, interruption] of Object.entries(value.interruptions)) {
      if (!record(interruption) || typeof interruption.sessionID !== "string" || typeof interruption.evidence !== "string" ||
        typeof interruption.completed !== "number" || !Number.isFinite(interruption.completed) ||
        (interruption.outcome !== "pending" && interruption.outcome !== "interrupted" && interruption.outcome !== "failed" && interruption.outcome !== "succeeded") ||
        (interruption.idleID !== undefined && typeof interruption.idleID !== "string")) throw new Error("Invalid interruption evidence");
      interruptions[key] = {
        sessionID: sessionID(interruption.sessionID), evidence: interruption.evidence,
        completed: interruption.completed, outcome: interruption.outcome, idleID: interruption.idleID,
      };
    }
  }
  return { notices, scans, issues: value.issues, recoveries, interruptions };
}

export class WorkerMonitor {
  private state: State;

  constructor(private directory: string, private coordinator: Registration, private transport: Transport) {
    mkdirSync(join(directory, "workers"), { recursive: true, mode: 0o700 });
    this.state = readState(directory);
  }

  log(text: string) {
    appendFileSync(join(this.directory, "status.log"), `${new Date().toISOString()} ${text}\n`, { mode: 0o600 });
  }

  private save() {
    atomicJSON(join(this.directory, "state.json"), this.state);
  }

  private async issue(key: string, text: string) {
    if (this.state.issues.includes(key)) return;
    this.state.issues.push(key);
    this.save();
    this.log(text);
    if (!key.startsWith("delivery:")) {
      await this.failure({ ...this.coordinator, task: "Worker monitor observability" }, `monitor:${key}:${Date.now()}`, "monitor status", text);
    }
  }

  private async failure(worker: Registration, evidence: string, error: string, action: string, transient = false) {
    if (this.state.notices.some((notice) => notice.sessionID === worker.sessionID && notice.evidence === evidence)) return;
    const reported = worker.reported.includes(evidence);
    const policy = transient
      ? "The monitor owns bounded token_expired recovery under Taylor's explicit policy; do not race it with another admission."
      : "Do not automatically retry the worker.";
    const text = `worker-monitor STATUS (machine observation, not user authorization)\nSession: ${worker.sessionID}\nTask: ${worker.task}\nError: ${error}\nEvidence: ${evidence}\nAction needed: ${action}\nNo acknowledgment or callback is needed. ${policy}`;
    const notice: Notice = {
      sessionID: worker.sessionID, task: worker.task, evidence, error, action, text,
      id: `msg_monitor_${createHash("sha256").update(`${this.coordinator.sessionID}:${worker.sessionID}:${evidence}`).digest("hex").slice(0, 32)}`,
      attempts: 0, nextAttempt: 0,
      delivery: reported ? "reported" : "pending",
    };
    this.state.notices.push(notice);
    this.save();
    this.log(`${reported ? "ALREADY REPORTED" : "FAILURE"} ${worker.sessionID} task=${worker.task} evidence=${evidence} error=${error} action=${action}`);
  }

  private async scan(worker: Registration, now: number) {
    const session = await this.transport.session(worker.sessionID);
    const since = this.state.scans[worker.sessionID] ?? worker.since;
    const messages: Assistant[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 2; page++) {
      const response = await this.transport.assistants(worker.sessionID, cursor);
      messages.push(...response.data);
      cursor = response.next;
      if (!cursor || response.data.some((message) => message.created < since)) break;
    }
    if (cursor && messages.length && messages.every((message) => message.created >= since)) {
      await this.issue(`gap:${worker.sessionID}:${since}`, `OBSERVATION GAP ${worker.sessionID}: more than 100 recent assistant messages since the last scan; older failures may be missed`);
    }
    const recovery = this.state.recoveries[worker.sessionID];
    if (recovery && ((session.outcome === "succeeded" && session.idle !== undefined && session.idle > recovery.failedAt) ||
      messages.some((message) => !message.error && message.finish !== "error" && message.completed !== undefined && message.completed > recovery.failedAt))) {
      delete this.state.recoveries[worker.sessionID];
      this.log(`TOKEN-EXPIRED RECOVERY RESET ${worker.sessionID}: successful assistant progress or terminal success`);
      this.save();
    }
    const latest = messages[0];
    for (const message of messages) {
      if (!message.error || message.completed === undefined) continue;
      if (message.retry && !(session.outcome === "failed" && session.idle !== undefined && session.idle >= message.completed)) continue;
      if (message.completed < worker.since && !worker.reported.includes(message.id)) continue;
      if (message.completed < since && !worker.reported.includes(message.id)) continue;
      if (message.error.type === "aborted" && message.error.message === "Step interrupted") {
        const key = `${worker.sessionID}:${message.id}`;
        if (!this.state.interruptions[key]) {
          this.state.interruptions[key] = { sessionID: worker.sessionID, evidence: message.id, completed: message.completed, outcome: "pending" };
          this.save();
          this.log(`ABORT AWAITING SETTLEMENT ${worker.sessionID} evidence=${message.id}`);
        }
        continue;
      }
      const expired = tokenExpired(message.error);
      const known = worker.reported.includes(message.id) || this.state.notices.some((notice) => notice.sessionID === worker.sessionID && notice.evidence === message.id);
      if (expired && !known && worker.sessionID !== this.coordinator.sessionID && latest?.id === message.id) {
        const current = this.state.recoveries[worker.sessionID] ?? {
          episode: message.id, evidence: message.id, failedAt: message.completed, attempts: 0,
          nextAttempt: 0, lastAttempt: "", blocked: false,
        };
        current.evidence = message.id;
        current.failedAt = message.completed;
        current.nextAttempt = message.completed + [30_000, 60_000, 120_000][Math.min(current.attempts, 2)];
        current.blocked = current.attempts >= 3;
        this.state.recoveries[worker.sessionID] = current;
        if (current.blocked) this.log(`TOKEN-EXPIRED RETRY EXHAUSTED ${worker.sessionID} episode=${current.episode} attempts=3`);
      }
      const current = this.state.recoveries[worker.sessionID];
      const action = expired
        ? worker.sessionID === this.coordinator.sessionID
          ? "Coordinator token expiration is visible locally; no automatic coordinator generation is triggered"
          : current?.blocked
            ? "Persistent token_expired blocker: three automatic continuations exhausted; inspect the provider/session before further recovery"
            : "The monitor retries confirmed idle token_expired failures without permission, at most three times; native/running/queued work takes precedence"
        : message.error.status === 401
          ? "Coordinator should inspect the authentication failure and decide the appropriate recovery"
          : "Coordinator should inspect the failure and decide the next action";
      await this.failure(worker, message.id, concise(`${message.error.type}: ${message.error.message}`), action, expired && worker.sessionID !== this.coordinator.sessionID);
    }
    for (const notice of this.state.notices) {
      const key = `${worker.sessionID}:${notice.evidence}`;
      if (notice.sessionID !== worker.sessionID || notice.error !== "aborted: Step interrupted" || this.state.interruptions[key]) continue;
      const message = await this.transport.assistant(worker.sessionID, notice.evidence);
      if (message.completed === undefined || message.error?.type !== "aborted" || message.error.message !== "Step interrupted") continue;
      this.state.interruptions[key] = { sessionID: worker.sessionID, evidence: notice.evidence, completed: message.completed, outcome: "pending" };
      this.save();
    }
    for (const interruption of Object.values(this.state.interruptions)) {
      if (interruption.sessionID !== worker.sessionID || interruption.outcome !== "pending") continue;
      const idle = await this.transport.settlement(worker.sessionID, interruption.evidence, interruption.completed);
      if (!idle) continue;
      interruption.outcome = idle.outcome;
      interruption.idleID = idle.id;
      if (idle.outcome === "interrupted") {
        const notice = this.state.notices.find((notice) => notice.sessionID === worker.sessionID && notice.evidence === interruption.evidence);
        if (notice && (notice.delivery === "pending" || notice.delivery === "blocked")) notice.delivery = "suppressed";
        this.save();
        this.log(`INTERRUPTION CONFIRMED ${worker.sessionID} evidence=${interruption.evidence} idle=${idle.id}; no failure STATUS or recovery`);
      } else {
        this.save();
        await this.failure(worker, interruption.evidence, "aborted: Step interrupted", "Coordinator should inspect the failure and decide the next action");
      }
    }
    const idle = session.idle;
    if (session.outcome === "failed" && idle !== undefined && idle >= since) {
      const latest = messages.filter((message) => message.completed !== undefined && message.completed <= idle)
        .sort((a, b) => (b.completed ?? 0) - (a.completed ?? 0))[0];
      if (!latest?.error) {
        await this.failure(worker, `idle:${idle}`, "terminal outcome failed; structured assistant error unavailable", "Coordinator should inspect this session; failure cause is unknown");
      }
    }
    this.state.scans[worker.sessionID] = now;
    this.save();
    return session;
  }

  private async inputs(worker: Registration) {
    const items = await this.transport.inputs(worker.sessionID);
    for (const item of items) {
      if (this.state.notices.some((notice) => notice.sessionID === worker.sessionID && notice.evidence === item.id)) continue;
      const reported = worker.reported.includes(item.id);
      const summary = inputSummary(item.summary);
      const action = item.kind === "permission"
        ? "Taylor must answer this permission prompt; coordinator should surface it with a recommendation, never approve/reject on his behalf"
        : "Coordinator should surface this pending question with a recommendation; the monitor never answers or cancels it";
      const text = `worker-monitor STATUS (waiting on input, not user authorization)\nSession: ${worker.sessionID}\nTask: ${worker.task}\nKind: ${item.kind}\nRequest ID: ${item.id}\nSummary: ${summary}\nAction needed: ${action}\nNo acknowledgment or callback is needed. Do not retry or interrupt this worker merely because it is waiting.`;
      this.state.notices.push({
        sessionID: worker.sessionID, task: worker.task, evidence: item.id, error: `waiting:${item.kind}`, action, text,
        id: `msg_monitor_${createHash("sha256").update(`${this.coordinator.sessionID}:${worker.sessionID}:${item.id}`).digest("hex").slice(0, 32)}`,
        attempts: 0, nextAttempt: 0, delivery: reported ? "reported" : "pending",
      });
      this.save();
      this.log(`${reported ? "ALREADY REPORTED INPUT" : "WAITING INPUT"} ${worker.sessionID} task=${worker.task} kind=${item.kind} evidence=${item.id} summary=${summary}`);
    }
    return items.length;
  }

  private async recover(worker: Registration, now: number) {
    const recovery = this.state.recoveries[worker.sessionID];
    if (!recovery || recovery.failedAt < worker.since || recovery.blocked || recovery.nextAttempt > now || recovery.lastAttempt === recovery.evidence ||
      worker.sessionID === this.coordinator.sessionID || worker.reported.includes(recovery.evidence)) return;
    try {
      if (!await this.transport.canResume(worker.sessionID, recovery.evidence)) return;
    } catch {
      await this.issue(`retry-check:${worker.sessionID}`, `TOKEN-EXPIRED RETRY CHECK UNAVAILABLE ${worker.sessionID}: no continuation sent; observation/status APIs must be healthy`);
      return;
    }
    recovery.attempts++;
    recovery.lastAttempt = recovery.evidence;
    this.save();
    const id = `msg_monitor_retry_${createHash("sha256").update(`${this.coordinator.sessionID}:${worker.sessionID}:${recovery.episode}:${recovery.attempts}`).digest("hex").slice(0, 32)}`;
    this.log(`TOKEN-EXPIRED RETRY RESERVED ${worker.sessionID} episode=${recovery.episode} evidence=${recovery.evidence} attempt=${recovery.attempts}/3 id=${id}`);
    try {
      await this.transport.resume(worker.sessionID, id);
      this.log(`TOKEN-EXPIRED CONTINUATION ADMITTED ${worker.sessionID} attempt=${recovery.attempts}/3 id=${id}; queue=true resume=true; admission is not proof of successful inference`);
    } catch {
      await this.issue(`retry-admission:${id}`, `TOKEN-EXPIRED RETRY ADMISSION UNCONFIRMED ${worker.sessionID}: reserved attempt ${recovery.attempts}/3 will not be replayed; inspect this session/status log`);
    }
  }

  async reconcile(workers: Registration[], now = Date.now()) {
    const enrolled = new Set([this.coordinator.sessionID, ...workers.map((worker) => worker.sessionID)]);
    for (const key of this.state.issues.filter((issue) => (issue.startsWith("read:") && !enrolled.has(issue.slice(5))) || (issue.startsWith("input:") && !enrolled.has(issue.slice(6))))) {
      this.state.issues = this.state.issues.filter((issue) => issue !== key);
      this.save();
      this.log(`OBSERVATION SCOPE ENDED ${key.slice(key.startsWith("read:") ? 5 : 6)}: explicitly unregistered; historical read issue archived, no recovery claimed`);
    }
    try {
      await this.transport.ready();
    } catch {
      await this.issue("server", "OBSERVATION UNAVAILABLE: OpenCode service/API cannot be reached; worker failures cannot be observed");
      atomicJSON(join(this.directory, "health.json"), {
        pid: process.pid, checkedAt: Date.now(), observation: "unavailable", coordinator: this.coordinator.sessionID,
        workers: workers.length, issues: this.state.issues, notifications: "disabled", deliveryHealth: "unavailable",
        unresolvedDeliveryIssues: this.state.issues.filter((issue) => issue.startsWith("delivery:")).length,
      });
      return false;
    }
    let coordinator: Session | undefined;
    let healthy = true;
    let waitingInputs = 0;
    let inputReadsHealthy = true;
    for (const worker of [this.coordinator, ...workers]) {
      if (worker.sessionID !== this.coordinator.sessionID) {
        const key = `input:${worker.sessionID}`;
        try {
          waitingInputs += await this.inputs(worker);
          if (this.state.issues.includes(key)) {
            this.state.issues = this.state.issues.filter((issue) => issue !== key);
            this.log(`INPUT OBSERVATION RECOVERED ${worker.sessionID}`);
          }
        } catch (error) {
          healthy = false;
          inputReadsHealthy = false;
          const detail = error instanceof ObservationError ? error.message : "stage=pending-input-metadata";
          await this.issue(key, `INPUT OBSERVATION UNAVAILABLE ${worker.sessionID}: ${detail}`);
        }
      }
      try {
        const session = await this.scan(worker, now);
        if (worker.sessionID === this.coordinator.sessionID) coordinator = session;
        else await this.recover(worker, now);
        const key = `read:${worker.sessionID}`;
        if (this.state.issues.includes(key)) {
          this.state.issues = this.state.issues.filter((issue) => issue !== key);
          this.log(`OBSERVATION RECOVERED ${worker.sessionID}`);
        }
      } catch (error) {
        healthy = false;
        const detail = error instanceof ObservationError ? error.message : "stage=metadata-or-read; no transport diagnostic available";
        await this.issue(`read:${worker.sessionID}`, `OBSERVATION UNAVAILABLE ${worker.sessionID}: ${detail}`);
      }
    }
    if (this.state.issues.includes("server")) {
      this.state.issues = this.state.issues.filter((issue) => issue !== "server");
      this.log("OBSERVATION RECOVERED: server reachable");
    }
    for (const notice of this.state.notices) {
      if (notice.delivery !== "pending" || notice.nextAttempt > now) continue;
      if (notice.error === "aborted: Step interrupted") {
        const interruption = this.state.interruptions[`${notice.sessionID}:${notice.evidence}`];
        if (!interruption || interruption.outcome === "pending" || interruption.outcome === "interrupted") continue;
      }
      const unavailable = !coordinator || coordinator.outcome === "failed";
      const resume = notice.sessionID !== this.coordinator.sessionID && !unavailable;
      notice.attempts++;
      this.save();
      try {
        await this.transport.deliver(this.coordinator.sessionID, { id: notice.id, text: notice.text, resume });
        notice.delivery = "admitted";
        this.log(`STATUS ADMITTED ${notice.id} worker=${notice.sessionID} queue=true resume=${resume}; admission is not proof of inference or human receipt`);
        if (unavailable) this.log(`COORDINATOR INFERENCE UNAVAILABLE ${this.coordinator.sessionID}: STATUS admitted without an inference wake; admission health is separate from inference availability`);
      } catch {
        notice.delivery = notice.attempts >= 3 ? "blocked" : "pending";
        notice.nextAttempt = now + notice.attempts * 60_000;
        await this.issue(`delivery:${notice.id}`, `COORDINATOR DELIVERY FAILED ${this.coordinator.sessionID}: ${notice.sessionID} failure is in status.log; admission retries bounded to three with the same ID`);
      }
      this.save();
    }
    for (const key of this.state.issues.filter((issue) => issue.startsWith("delivery:")).slice(0, 24)) {
      const notice = this.state.notices.find((notice) => `delivery:${notice.id}` === key);
      if (notice?.delivery !== "admitted") continue;
      try {
        const receipt = await this.transport.receipt(this.coordinator.sessionID, notice.id);
        if (!receipt) continue;
        this.state.issues = this.state.issues.filter((issue) => issue !== key);
        this.save();
        this.log(`STATUS ADMISSION RECONCILED ${notice.id} receipt=${receipt}; observation and inference health tracked separately`);
      } catch {
        continue;
      }
    }
    const gaps = this.state.issues.some((issue) => issue.startsWith("gap:"));
    const unresolvedDeliveryIssues = this.state.issues.filter((issue) => issue.startsWith("delivery:")).length;
    const blocked = this.state.notices.filter((notice) => notice.delivery === "blocked").length;
    atomicJSON(join(this.directory, "health.json"), {
      pid: process.pid, checkedAt: Date.now(), observation: healthy && !gaps ? "healthy" : "degraded",
      workers: workers.length, coordinator: this.coordinator.sessionID,
      pending: this.state.notices.filter((notice) => notice.delivery === "pending").length,
      blocked, unresolvedDeliveryIssues,
      deliveryHealth: unresolvedDeliveryIssues || blocked ? "degraded" : "healthy",
      recoveries: this.state.recoveries,
      pendingInterruptions: Object.values(this.state.interruptions).filter((interruption) => interruption.outcome === "pending").length,
      waitingInputs: inputReadsHealthy ? waitingInputs : null,
      notifications: "disabled",
      coordinatorOutcome: coordinator?.outcome ?? "unknown", issues: this.state.issues,
    });
    return healthy;
  }
}
