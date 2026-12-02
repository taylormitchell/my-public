import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transport } from "./api";
import { ObservationError, record, WorkerMonitor, type Registration } from "./monitor";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

const coordinator: Registration = { sessionID: "ses_coordinator", task: "Coordinator", since: 1000, reported: [] };
const worker: Registration = { sessionID: "ses_worker", task: "Fixture worker", since: 1000, reported: [] };
const recordedError = {
  id: "msg_11b60e506001IK5Z9bWEQJHB76", type: "assistant",
  time: { created: 1791460697354, completed: 1791460698292 },
  error: { type: "provider.invalid-request", message: "token_expired: Provided authentication token is expired. Please try signing in again." },
};
const time = recordedError.time.completed;

function fixture(expired = false) {
  const directory = mkdtempSync(join(tmpdir(), "worker-monitor-test-"));
  directories.push(directory);
  const deliveries: unknown[] = [];
  const resumes: unknown[] = [];
  const reads: string[] = [];
  const markers: Array<{ id: string; type: string; time: { created: number }; outcome?: string }> = [];
  const assistantHistory: Array<typeof recordedError & { finish?: string }> = [];
  const permissions: Array<{ id: string; sessionID: string; action: string; resources: string[] }> = [];
  const forms: Array<{ id: string; sessionID: string; title: string; fields: Array<{ key: string; type: string; title?: string; hidden?: boolean; default?: string }> }> = [];
  const state = {
    outcome: "failed", coordinatorOutcome: "succeeded", idle: time + 3,
    offline: false, deliveryFails: false, resumeFails: false, projectionFails: false, inputFails: false, errors: true, coordinatorErrors: false, receipt: "projected", receiptID: "msg_existingStatus",
    active: false, queued: false, nativeRetry: false, progressAt: 0, progressComplete: true, progressFinish: "stop", becomeActiveAt: 0, activityChecks: 0,
    message: expired ? recordedError : { ...recordedError, error: { type: "provider.invalid-request", message: "Invalid request: unsupported parameter" } },
    markers, assistantHistory, permissions, forms,
  };
  const connection = transport(async (method, path, body) => {
    reads.push(path);
    if (path === `/api/session/${coordinator.sessionID}/synthetic`) {
      if (state.deliveryFails) throw new Error("Coordinator API unavailable");
      deliveries.push(body);
      if (!record(body)) throw new Error("Invalid body");
      return { data: { id: body.id, type: "synthetic", sessionID: coordinator.sessionID } };
    }
    if (path === `/api/session/${worker.sessionID}/synthetic`) {
      resumes.push(body);
      if (state.resumeFails) throw new Error("Admission response lost");
      if (!record(body)) throw new Error("Invalid body");
      return { data: { id: body.id, type: "synthetic", sessionID: worker.sessionID } };
    }
    if (method !== "GET") throw new Error("Unexpected route");
    if (path === `/api/session/${worker.sessionID}/permission`) {
      if (state.inputFails) throw new ObservationError("stage=permission-read");
      return { data: state.permissions };
    }
    if (path === `/api/session/${worker.sessionID}/form`) return { data: state.forms };
    if (path === "/api/session/active") {
      state.activityChecks++;
      const active = state.active || (state.becomeActiveAt > 0 && state.activityChecks >= state.becomeActiveAt);
      return { data: active ? { [worker.sessionID]: { type: "running" } } : {} };
    }
    if (path === `/api/session/${coordinator.sessionID}/inbox`) {
      if (state.receipt === "error") throw new Error("Receipt API unavailable");
      return { data: state.receipt === "queued" ? [{ id: state.receiptID, type: "synthetic" }] : [] };
    }
    if (path.startsWith(`/api/session/${coordinator.sessionID}/message/`)) {
      return { data: { id: path.split("/").at(-1), type: state.receipt === "projected" ? "synthetic" : "user" } };
    }
    if (path.endsWith("/inbox")) return { data: state.queued ? [{ id: "msg_queued", type: "user" }] : [] };
    if (path.includes("/message/")) {
      const message = [state.message, ...state.assistantHistory].find((message) => path.endsWith(message.id));
      if (!message) throw new Error("Unknown fixture assistant");
      return { data: message };
    }
    if (path.includes("/message?")) {
      const isWorker = path.includes(worker.sessionID);
      if (isWorker && state.projectionFails) throw new ObservationError(`stage=json-parse API GET /api/session/${worker.sessionID}/message limit=50 type=assistant exit=0 stdoutBytes=65536 stderrBytes=0`);
      const errors = isWorker ? state.errors : state.coordinatorErrors;
      const data: Array<Omit<typeof recordedError, "error" | "time"> & { time: { created: number; completed?: number }; error?: typeof recordedError.error; retry?: { attempt: number; at: number }; finish?: string }> =
        errors ? [{ ...state.message, ...(state.nativeRetry ? { retry: { attempt: 1, at: time } } : {}) }] : [];
      if (isWorker && errors) data.push(...state.assistantHistory);
      if (isWorker) data.push(...state.markers.filter((marker) => marker.type === "assistant"));
      if (isWorker && state.progressAt) data.push({ ...recordedError, id: "msg_progress", time: { created: state.progressAt - 1, completed: state.progressComplete ? state.progressAt : undefined }, finish: state.progressFinish, error: undefined });
      data.sort((a, b) => b.time.created - a.time.created);
      if (!path.includes("type=assistant")) return { data: [...data, ...state.markers.filter((marker) => marker.type !== "assistant")].sort((a, b) => b.time.created - a.time.created), cursor: {} };
      return { data: path.includes("limit=1&") ? data.slice(0, 1) : data, cursor: {} };
    }
    const id = path.split("/").at(-1);
    return { data: { id, outcome: id === worker.sessionID ? state.outcome : state.coordinatorOutcome, time: { idle: state.idle } } };
  }, async () => { if (state.offline) throw new Error("Service unavailable"); });
  const monitor = () => new WorkerMonitor(directory, coordinator, connection);
  const log = () => readFileSync(join(directory, "status.log"), "utf8");
  const persisted = (): unknown => JSON.parse(readFileSync(join(directory, "state.json"), "utf8"));
  const fail = (id: string, at: number) => {
    state.message = { ...recordedError, id, time: { created: at - 1, completed: at } };
    state.idle = at + 3;
    state.outcome = "failed";
    state.errors = true;
  };
  return { directory, deliveries, resumes, reads, state, monitor, log, persisted, fail };
}

test("non-auth failures retain queued coordinator status and dedupe across restart, without recovery", async () => {
  const f = fixture();
  await f.monitor().reconcile([worker], time + 1000);
  await f.monitor().reconcile([worker], time + 100_000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.deliveries[0]).toMatchObject({ delivery: "queue", resume: true, metadata: { statusOnly: true } });
  expect(f.resumes).toHaveLength(0);
  expect(f.log()).toContain("unsupported parameter");
  expect(f.reads.filter((path) => path.includes("message?")).every((path) => path.includes("type=assistant"))).toBe(true);
});

test("confirmed token_expired quietly resumes once after backoff and persists attempt independently of status delivery", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([worker], time + 1000);
  expect(f.resumes).toHaveLength(0);
  await f.monitor().reconcile([worker], time + 30_001);
  await f.monitor().reconcile([worker], time + 300_000);
  expect(f.resumes).toHaveLength(1);
  expect(f.resumes[0]).toMatchObject({ delivery: "queue", resume: true, metadata: { recovery: "token_expired" } });
  expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { attempts: 1, lastAttempt: recordedError.id } } });
  expect(f.log()).toContain("CONTINUATION ADMITTED");
  expect(f.log()).not.toContain("must sign in");
});

test("native/running activity and queued work suppress recovery without consuming budget", async () => {
  for (const mode of ["running", "native", "queued", "became-running"]) {
    const f = fixture(true);
    f.state.active = mode === "running" || mode === "native";
    f.state.nativeRetry = mode === "native";
    f.state.queued = mode === "queued";
    f.state.becomeActiveAt = mode === "became-running" ? 2 : 0;
    await f.monitor().reconcile([worker], time + 30_001);
    expect(f.resumes).toHaveLength(0);
    expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { attempts: 0 } } });
  }
});

test("an error observed before its terminal projection remains eligible after restart without an early resume", async () => {
  const f = fixture(true);
  f.state.outcome = "succeeded";
  f.state.idle = time - 1000;
  await f.monitor().reconcile([worker], time + 1000);
  expect(f.resumes).toHaveLength(0);
  f.state.outcome = "failed";
  f.state.idle = time + 3;
  await f.monitor().reconcile([worker], time + 30_001);
  expect(f.resumes).toHaveLength(1);
});

test("three continuous-failure retries use 30/60/120-second backoff, then persist a blocker", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([worker], time + 30_001);
  f.fail("msg_second", time + 40_000);
  await f.monitor().reconcile([worker], time + 50_000);
  expect(f.resumes).toHaveLength(1);
  await f.monitor().reconcile([worker], time + 100_001);
  f.fail("msg_third", time + 110_000);
  await f.monitor().reconcile([worker], time + 220_000);
  expect(f.resumes).toHaveLength(2);
  await f.monitor().reconcile([worker], time + 230_001);
  f.fail("msg_fourth", time + 240_000);
  await f.monitor().reconcile([worker], time + 500_000);
  await f.monitor().reconcile([worker], time + 1_000_000);
  expect(f.resumes).toHaveLength(3);
  expect(new Set(f.resumes.map((value) => record(value) ? value.id : undefined)).size).toBe(3);
  expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { attempts: 3, blocked: true } } });
  expect(f.log()).toContain("RETRY EXHAUSTED");
  expect(f.deliveries.some((value) => record(value) && typeof value.text === "string" && value.text.includes("Persistent token_expired blocker"))).toBe(true);
});

test("successful completed progress resets the continuous episode", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([worker], time + 30_001);
  f.state.progressAt = time + 40_000;
  f.fail("msg_afterProgress", time + 50_000);
  await f.monitor().reconcile([worker], time + 80_001);
  expect(f.resumes).toHaveLength(2);
  expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { episode: "msg_afterProgress", attempts: 1 } } });
  expect(f.log()).toContain("RECOVERY RESET");
});

test("an incomplete request or error finish without a structured error does not reset retry budget", async () => {
  for (const mode of ["started", "error-finish"]) {
    const f = fixture(true);
    await f.monitor().reconcile([worker], time + 30_001);
    f.state.progressAt = time + 40_000;
    f.state.progressComplete = mode !== "started";
    f.state.progressFinish = mode === "error-finish" ? "error" : "stop";
    await f.monitor().reconcile([worker], time + 50_000);
    expect(f.resumes).toHaveLength(1);
    expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { attempts: 1 } } });
    expect(f.log()).not.toContain("RECOVERY RESET");
  }
});

test("terminal success clears recovery and historical failure cannot resume a successful worker", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([worker], time + 1000);
  f.state.outcome = "succeeded";
  f.state.idle = time + 20_000;
  await f.monitor().reconcile([worker], time + 100_000);
  expect(f.resumes).toHaveLength(0);
  expect(f.persisted()).toMatchObject({ recoveries: {} });
});

test("only the exact observed token-expired provider classification is retried", async () => {
  for (const error of [
    { type: "provider.invalid-request", message: "Invalid credentials" },
    { type: "provider.invalid-credentials", message: recordedError.error.message },
    { type: "tool.execution", message: recordedError.error.message },
    { type: "provider.invalid-request", message: "Other error mentioning token_expired" },
  ]) {
    const f = fixture(true);
    f.state.message = { ...recordedError, error };
    await f.monitor().reconcile([worker], time + 100_000);
    expect(f.resumes).toHaveLength(0);
    expect(f.deliveries).toHaveLength(1);
  }
  const f = fixture(true);
  f.state.message = { ...recordedError, error: { ...recordedError.error, type: "provider.transport" } };
  await f.monitor().reconcile([worker], time + 30_001);
  expect(f.resumes).toHaveLength(1);
});

test("reported and legacy handled episodes never acquire a new retry budget", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([{ ...worker, reported: [recordedError.id] }], time + 100_000);
  expect(f.resumes).toHaveLength(0);
  expect(f.deliveries).toHaveLength(0);
  expect(f.log()).toContain("ALREADY REPORTED");
  const existing = f.persisted();
  if (!record(existing)) throw new Error("Invalid fixture state");
  const notice: unknown = Array.isArray(existing.notices) ? existing.notices[0] : undefined;
  if (!record(notice)) throw new Error("Missing historical notice");
  notice.evidence = "msg_11b847413001fum3zgvXAblwr4";
  notice.delivery = "admitted";
  f.state.message = { ...recordedError, id: "msg_11b847413001fum3zgvXAblwr4" };
  delete existing.recoveries;
  existing.scans = {};
  writeFileSync(join(f.directory, "state.json"), JSON.stringify(existing));
  await f.monitor().reconcile([worker], time + 200_000);
  expect(f.resumes).toHaveLength(0);
  expect(f.persisted()).toMatchObject({ recoveries: {} });
});

test("a lost recovery admission response is recorded and never replayed on reconnect", async () => {
  const f = fixture(true);
  f.state.resumeFails = true;
  await f.monitor().reconcile([worker], time + 30_001);
  await f.monitor().reconcile([worker], time + 300_000);
  expect(f.resumes).toHaveLength(1);
  expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { attempts: 1 } } });
  expect(f.log()).toContain("ADMISSION UNCONFIRMED");
});

test("re-enrollment does not resume a pending failure from before the new registration", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([worker], time + 1000);
  await f.monitor().reconcile([{ ...worker, since: time + 20_000 }], time + 100_000);
  expect(f.resumes).toHaveLength(0);
  expect(f.persisted()).toMatchObject({ recoveries: { [worker.sessionID]: { attempts: 0 } } });
});

test("ordinary idle, success and interruption outcomes alone neither report failures nor resume", async () => {
  for (const outcome of ["succeeded", "interrupted", ""]) {
    const f = fixture();
    f.state.outcome = outcome;
    f.state.errors = false;
    await f.monitor().reconcile([worker]);
    expect(f.deliveries).toHaveLength(0);
    expect(f.resumes).toHaveLength(0);
  }
});

test("unregistered workers are never read or resumed", async () => {
  const f = fixture(true);
  await f.monitor().reconcile([], time + 100_000);
  expect(f.reads.some((path) => path.includes(worker.sessionID))).toBe(false);
  expect(f.resumes).toHaveLength(0);
});

test("outage is logged quietly and reconciled after recovery with a queued coordinator status", async () => {
  const f = fixture();
  f.state.offline = true;
  expect(await f.monitor().reconcile([worker], time - 1000)).toBe(false);
  await f.monitor().reconcile([worker], time);
  expect(f.deliveries).toHaveLength(0);
  expect(f.log()).toContain("OBSERVATION UNAVAILABLE");
  f.state.offline = false;
  await f.monitor().reconcile([worker], time + 1000);
  expect(f.deliveries).toHaveLength(2);
  expect(f.deliveries.some((value) => record(value) && value.resume === false)).toBe(true);
  expect(f.log()).toContain("OBSERVATION RECOVERED");
});

test("coordinator token expiration stays visible in logs/inbox without triggering itself or worker feedback", async () => {
  const f = fixture(true);
  f.state.coordinatorErrors = true;
  f.state.coordinatorOutcome = "failed";
  await f.monitor().reconcile([], time + 100_000);
  await f.monitor().reconcile([], time + 200_000);
  expect(f.resumes).toHaveLength(0);
  expect(f.deliveries).toHaveLength(1);
  expect(f.deliveries[0]).toMatchObject({ resume: false });
  expect(f.log()).toContain("token_expired");
});

test("coordinator delivery retries stay separately bounded and do not create notification/status loops", async () => {
  const f = fixture();
  f.state.deliveryFails = true;
  for (let i = 0; i < 6; i++) await f.monitor().reconcile([worker], time + i * 300_000);
  expect(f.persisted()).toMatchObject({ notices: [{ attempts: 3, delivery: "blocked" }], recoveries: {} });
  expect(f.resumes).toHaveLength(0);
  expect(f.log()).toContain("DELIVERY FAILED");
});

test("terminal failure without a structured error remains a deduped unknown-cause status", async () => {
  const f = fixture();
  f.state.errors = false;
  await f.monitor().reconcile([worker], time + 1000);
  await f.monitor().reconcile([worker], time + 2000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.log()).toContain("cause is unknown");
  expect(f.resumes).toHaveLength(0);
});

const recordedAbort = {
  id: "msg_11be5677b001imYOA9I1naWWu4", type: "assistant",
  time: { created: 1791469381505, completed: 1791469954567 },
  finish: "error", error: { type: "aborted", message: "Step interrupted" },
};
const interruptedIdle = {
  id: "msg_11bee26090017ql3Yk9omkZgAy", type: "idle",
  time: { created: 1791469954569 }, outcome: "interrupted",
};
const resumedUser = { id: "msg_11bee1f8f001RM4Af0os57XfHX", type: "user", time: { created: 1791469954594 } };
const resumedAssistant = { id: "msg_11bee262c001jszRkxrlpgpx88", type: "assistant", time: { created: 1791469954611 } };

test("recorded aborted step with its interrupted idle and newer running user work is not an actionable failure", async () => {
  const f = fixture();
  f.state.message = recordedAbort;
  f.state.outcome = "interrupted";
  f.state.idle = interruptedIdle.time.created;
  f.state.active = true;
  f.state.markers.push(
    { id: "msg_fixture_agentSwitch", type: "agent-switched", time: { created: 1791469952906 } },
    interruptedIdle, resumedUser, resumedAssistant,
  );
  await f.monitor().reconcile([worker], 1791469955000);
  await f.monitor().reconcile([worker], 1791469960000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.resumes).toHaveLength(0);
  expect(f.log()).toContain(`INTERRUPTION CONFIRMED ${worker.sessionID} evidence=${recordedAbort.id} idle=${interruptedIdle.id}`);
  expect(f.persisted()).toMatchObject({ interruptions: { [`${worker.sessionID}:${recordedAbort.id}`]: { outcome: "interrupted", idleID: interruptedIdle.id } } });
});

test("interrupted idle alone is not a failure", async () => {
  const f = fixture();
  f.state.errors = false;
  f.state.outcome = "interrupted";
  f.state.idle = interruptedIdle.time.created;
  f.state.markers.push(interruptedIdle);
  await f.monitor().reconcile([worker], 1791469955000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.resumes).toHaveLength(0);
});

test("the same aborted error with a same-generation failed idle still reports its original evidence, even with newer running work", async () => {
  const f = fixture();
  f.state.message = recordedAbort;
  f.state.active = true;
  f.state.outcome = "interrupted";
  f.state.idle = interruptedIdle.time.created + 100;
  f.state.markers.push({ ...interruptedIdle, outcome: "failed" }, resumedUser, resumedAssistant);
  await f.monitor().reconcile([worker], 1791469955000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.deliveries[0]).toMatchObject({ metadata: { statusOnly: true } });
  expect(f.deliveries[0]).toMatchObject({ text: expect.stringContaining(`Evidence: ${recordedAbort.id}`) });
  expect(f.resumes).toHaveLength(0);
});

test("an aborted-step projection race waits for its own interrupted terminal marker across restart", async () => {
  const f = fixture();
  f.state.message = recordedAbort;
  f.state.outcome = "succeeded";
  f.state.idle = recordedAbort.time.created - 1;
  await f.monitor().reconcile([worker], 1791469955000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.persisted()).toMatchObject({ interruptions: { [`${worker.sessionID}:${recordedAbort.id}`]: { outcome: "pending" } } });
  f.state.markers.push(interruptedIdle, resumedUser, resumedAssistant);
  f.state.active = true;
  await f.monitor().reconcile([worker], 1791469960000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.log()).toContain("INTERRUPTION CONFIRMED");
});

test("an aborted-step projection race reports a subsequently projected genuine failed terminal", async () => {
  const f = fixture();
  f.state.message = recordedAbort;
  f.state.outcome = "interrupted";
  f.state.idle = recordedAbort.time.created - 1;
  f.state.markers.push({ ...interruptedIdle, id: "msg_priorIdle", time: { created: recordedAbort.time.created - 1 } });
  await f.monitor().reconcile([worker], 1791469955000);
  expect(f.deliveries).toHaveLength(0);
  f.state.markers.push({ ...interruptedIdle, outcome: "failed" });
  await f.monitor().reconcile([worker], 1791469960000);
  await f.monitor().reconcile([worker], 1791469970000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.resumes).toHaveLength(0);
});

test("an interrupted idle after a new generation boundary cannot suppress an older aborted step", async () => {
  const f = fixture();
  f.state.message = recordedAbort;
  f.state.outcome = "interrupted";
  f.state.idle = resumedUser.time.created + 100;
  f.state.markers.push(resumedUser, { ...interruptedIdle, time: { created: resumedUser.time.created + 100 } });
  await f.monitor().reconcile([worker], 1791469960000);
  expect(f.persisted()).toMatchObject({ interruptions: { [`${worker.sessionID}:${recordedAbort.id}`]: { outcome: "pending" } } });
  expect(f.deliveries).toHaveLength(0);
  expect(f.log()).not.toContain("INTERRUPTION CONFIRMED");
  f.state.markers.push({ ...interruptedIdle, outcome: "failed" });
  await f.monitor().reconcile([worker], 1791469970000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.resumes).toHaveLength(0);
});

test("other aborted errors are not globally suppressed", async () => {
  const f = fixture();
  f.state.message = { ...recordedAbort, error: { type: "aborted", message: "Provider request unexpectedly aborted" } };
  f.state.outcome = "interrupted";
  f.state.idle = interruptedIdle.time.created;
  f.state.markers.push(interruptedIdle);
  await f.monitor().reconcile([worker], 1791469955000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.resumes).toHaveLength(0);
});

test("legacy false positives are classified without replaying delivery or deleting their history", async () => {
  for (const delivery of ["pending", "admitted"]) {
    const f = fixture();
    f.state.message = recordedAbort;
    writeFileSync(join(f.directory, "state.json"), JSON.stringify({
      notices: [{ sessionID: worker.sessionID, task: worker.task, evidence: recordedAbort.id, error: "aborted: Step interrupted", action: "Old classification", text: "Old classification", id: "msg_oldStatus", attempts: 0, nextAttempt: 0, delivery }],
      scans: { [worker.sessionID]: 1791469960000 }, issues: [], recoveries: {},
    }));
    f.state.markers.push(interruptedIdle, resumedUser, resumedAssistant);
    await f.monitor().reconcile([worker], 1791469970000);
    expect(f.deliveries).toHaveLength(0);
    expect(f.resumes).toHaveLength(0);
    expect(f.persisted()).toMatchObject({ notices: [{ evidence: recordedAbort.id, text: "Old classification", delivery: delivery === "pending" ? "suppressed" : "admitted" }] });
  }
});

test("recovered observation is separate from unresolved delivery health until a durable receipt is found", async () => {
  for (const receipt of ["queued", "projected", "missing", "error"]) {
    const f = fixture();
    f.state.errors = false;
    f.state.outcome = "succeeded";
    f.state.receipt = receipt;
    writeFileSync(join(f.directory, "state.json"), JSON.stringify({
      notices: [{ sessionID: coordinator.sessionID, task: "Monitor observability", evidence: "monitor:pastOutage", error: "monitor status", action: "Historical outage", text: "Historical outage", id: f.state.receiptID, attempts: 1, nextAttempt: 0, delivery: "admitted" }],
      scans: {}, issues: [`delivery:${f.state.receiptID}`], recoveries: {},
    }));
    await f.monitor().reconcile([worker], time + 1000);
    const resolved = receipt === "queued" || receipt === "projected";
    expect(f.persisted()).toMatchObject({ issues: resolved ? [] : [`delivery:${f.state.receiptID}`], notices: [{ id: f.state.receiptID, delivery: "admitted", text: "Historical outage" }] });
    expect(JSON.parse(readFileSync(join(f.directory, "health.json"), "utf8"))).toMatchObject({ observation: "healthy", deliveryHealth: resolved ? "healthy" : "degraded", unresolvedDeliveryIssues: resolved ? 0 : 1 });
    expect(f.deliveries).toHaveLength(0);
    expect(f.resumes).toHaveLength(0);
  }
});

test("intentional no-resume STATUS does not manufacture a delivery issue when inference is unavailable", async () => {
  const f = fixture(true);
  f.state.coordinatorErrors = true;
  f.state.coordinatorOutcome = "failed";
  await f.monitor().reconcile([], time + 1000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.deliveries[0]).toMatchObject({ resume: false });
  expect(f.persisted()).toMatchObject({ issues: [] });
  expect(JSON.parse(readFileSync(join(f.directory, "health.json"), "utf8"))).toMatchObject({ observation: "healthy", deliveryHealth: "healthy", coordinatorOutcome: "failed" });
  expect(f.log()).toContain("COORDINATOR INFERENCE UNAVAILABLE");
});

const steeringAborts = [
  { ...recordedAbort, id: "msg_11bfbc3c20019quKGZ6PtgHz6e", time: { created: 1791470846921, completed: 1791470855201 } },
  { ...recordedAbort, id: "msg_11bfc3784001LiyWBaxUQkOEVy", time: { created: 1791470876555, completed: 1791470908200 } },
  { ...recordedAbort, id: "msg_11bfceaf9001UBOju9Bib04UI3", time: { created: 1791470922497, completed: 1791470939822 } },
];
const steeringIdles = [
  { id: "msg_11bfbe42200107Jq4PcUzAeSNi", type: "idle", time: { created: 1791470855202 }, outcome: "interrupted" },
  { id: "msg_11bfcb329001nz3bMiUIyxY91h", type: "idle", time: { created: 1791470908201 }, outcome: "interrupted" },
  { id: "msg_11bfd2eaf0012hJ0tntnhHnDvV", type: "idle", time: { created: 1791470939823 }, outcome: "interrupted" },
];
const latestSteering = { id: "msg_11bfd8769001z2lfki2enMaosa", type: "user", time: { created: 1791470962570 } };

test("several recorded interrupted steering turns in one snapshot do not become failure or retry episodes", async () => {
  const f = fixture();
  f.state.message = steeringAborts[2];
  f.state.assistantHistory.push(...steeringAborts.slice(0, 2));
  f.state.markers.push(...steeringIdles, latestSteering, { id: "msg_fixture_activeTurn", type: "assistant", time: { created: latestSteering.time.created + 1 } });
  f.state.active = true;
  f.state.outcome = "interrupted";
  f.state.idle = steeringIdles[2].time.created;
  await f.monitor().reconcile([worker], latestSteering.time.created + 1000);
  await f.monitor().reconcile([worker], latestSteering.time.created + 2000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.resumes).toHaveLength(0);
  expect(f.persisted()).toMatchObject({ recoveries: {}, notices: [] });
  for (let i = 0; i < steeringAborts.length; i++) {
    expect(f.persisted()).toMatchObject({ interruptions: { [`${worker.sessionID}:${steeringAborts[i].id}`]: { outcome: "interrupted", idleID: steeringIdles[i].id } } });
  }
  expect(f.log().match(/INTERRUPTION CONFIRMED/g)).toHaveLength(3);
});

test("rapid sequential steering and reconnect preserve a separate interruption identity for each turn", async () => {
  const f = fixture();
  f.state.active = true;
  f.state.outcome = "interrupted";
  for (let i = 0; i < steeringAborts.length; i++) {
    f.state.message = steeringAborts[i];
    if (i > 0) f.state.assistantHistory.push(steeringAborts[i - 1]);
    f.state.markers.push(steeringIdles[i], { id: `msg_fixture_steering_${i}`, type: "user", time: { created: steeringIdles[i].time.created + 1 } });
    f.state.idle = steeringIdles[i].time.created;
    await f.monitor().reconcile([worker], steeringIdles[i].time.created + 10);
  }
  f.state.markers.push(latestSteering, { id: "msg_fixture_activeTurn", type: "assistant", time: { created: latestSteering.time.created + 1 } });
  await f.monitor().reconcile([worker], latestSteering.time.created + 1000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.resumes).toHaveLength(0);
  expect(f.log().match(/INTERRUPTION CONFIRMED/g)).toHaveLength(3);
  expect(f.persisted()).toMatchObject({ recoveries: {}, notices: [] });
});

test("projection failure logs safe stage evidence and stays degraded until a complete read succeeds", async () => {
  const f = fixture();
  f.state.projectionFails = true;
  expect(await f.monitor().reconcile([worker], time + 1000)).toBe(false);
  expect(f.log()).toContain("stage=json-parse");
  expect(f.log()).toContain("limit=50 type=assistant exit=0 stdoutBytes=65536");
  expect(JSON.parse(readFileSync(join(f.directory, "health.json"), "utf8"))).toMatchObject({ observation: "degraded" });
  f.state.projectionFails = false;
  await f.monitor().reconcile([worker], time + 2000);
  expect(f.persisted()).toMatchObject({ issues: [] });
  expect(f.log()).toContain("OBSERVATION RECOVERED");
  expect(JSON.parse(readFileSync(join(f.directory, "health.json"), "utf8"))).toMatchObject({ observation: "healthy" });
});

test("explicit unregistration archives a read issue without claiming successful observation or deleting history", async () => {
  const f = fixture();
  f.state.projectionFails = true;
  await f.monitor().reconcile([worker], time + 1000);
  const readCount = f.reads.filter((path) => path.includes(worker.sessionID)).length;
  await f.monitor().reconcile([], time + 2000);
  expect(f.reads.filter((path) => path.includes(worker.sessionID))).toHaveLength(readCount);
  expect(f.persisted()).toMatchObject({ issues: [], notices: [{ evidence: expect.stringContaining(`monitor:read:${worker.sessionID}`) }] });
  expect(f.log()).toContain("OBSERVATION SCOPE ENDED");
  expect(f.log()).not.toContain(`OBSERVATION RECOVERED ${worker.sessionID}`);
});

test("a running worker pending permission is reported once across restart, never answered, and no longer reported when resolved", async () => {
  const f = fixture();
  f.state.errors = false;
  f.state.outcome = "succeeded";
  f.state.active = true;
  f.state.permissions.push({ id: "per_fixture", sessionID: worker.sessionID, action: "shell", resources: ["git reset --hard fixture-branch", "ACCESS_TOKEN=private-permission-value command --password private-password -H Authorization:Bearer private-bearer https://user:private-url@example.invalid"] });
  await f.monitor().reconcile([worker], time + 1000);
  await f.monitor().reconcile([worker], time + 2000);
  expect(f.deliveries).toHaveLength(1);
  const permissionStatus = f.deliveries[0];
  if (!record(permissionStatus) || typeof permissionStatus.text !== "string") throw new Error("Missing permission STATUS");
  expect(permissionStatus.text).toContain("Kind: permission");
  expect(permissionStatus.text).toContain("git reset --hard fixture-branch");
  expect(f.log()).not.toContain("private-permission-value");
  expect(f.log()).not.toContain("private-password");
  expect(f.log()).not.toContain("private-bearer");
  expect(f.log()).not.toContain("private-url");
  expect(JSON.stringify(f.persisted())).not.toContain("private-permission-value");
  f.state.permissions.splice(0);
  await f.monitor().reconcile([worker], time + 3000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.resumes).toHaveLength(0);
  expect(f.reads.some((path) => path.includes("/reply"))).toBe(false);
  expect(JSON.parse(readFileSync(join(f.directory, "health.json"), "utf8"))).toMatchObject({ waitingInputs: 0 });
});

test("a new pending form is reported once with title/field labels and without values, hidden fields or full prompts", async () => {
  const f = fixture();
  f.state.errors = false;
  f.state.outcome = "succeeded";
  f.state.forms.push({ id: "frm_fixture", sessionID: worker.sessionID, title: "Choose an approach", fields: [
    { key: "choice", type: "string", title: "Approach", default: "private-form-value" },
    { key: "private-hidden-field", type: "string", hidden: true, default: "private-secret" },
  ] });
  await f.monitor().reconcile([worker], time + 1000);
  await f.monitor().reconcile([worker], time + 2000);
  expect(f.deliveries).toHaveLength(1);
  const questionStatus = f.deliveries[0];
  if (!record(questionStatus) || typeof questionStatus.text !== "string") throw new Error("Missing question STATUS");
  expect(questionStatus.text).toContain("Kind: question");
  expect(questionStatus.text).toContain("Choose an approach; fields: Approach (string)");
  expect(JSON.stringify(f.persisted())).not.toContain("private-form-value");
  expect(JSON.stringify(f.persisted())).not.toContain("private-hidden-field");
  f.state.forms.splice(0);
  await f.monitor().reconcile([worker], time + 3000);
  expect(f.deliveries).toHaveLength(1);
  expect(f.resumes).toHaveLength(0);
  expect(f.reads.filter((path) => path.endsWith("/permission"))).toHaveLength(3);
  expect(f.reads.filter((path) => path.endsWith("/form"))).toHaveLength(3);
});

test("known pending permission is persisted as already reported without delivery or request changes", async () => {
  const f = fixture();
  f.state.errors = false;
  f.state.outcome = "succeeded";
  const id = "per_11e8a631a001S8zwPP3DyLgj1R";
  f.state.permissions.push({ id, sessionID: worker.sessionID, action: "shell", resources: ["git reset --hard fixture"] });
  await f.monitor().reconcile([{ ...worker, reported: [id] }], time + 1000);
  await f.monitor().reconcile([worker], time + 2000);
  expect(f.deliveries).toHaveLength(0);
  expect(f.persisted()).toMatchObject({ notices: [{ evidence: id, delivery: "reported" }] });
  expect(f.log()).toContain("ALREADY REPORTED INPUT");
});

test("pending-input read failure degrades input observation without skipping genuine failure monitoring", async () => {
  const f = fixture();
  f.state.inputFails = true;
  await f.monitor().reconcile([worker], time + 1000);
  expect(f.log()).toContain("stage=permission-read");
  expect(f.log()).toContain("unsupported parameter");
  expect(JSON.parse(readFileSync(join(f.directory, "health.json"), "utf8"))).toMatchObject({ observation: "degraded", waitingInputs: null });
  f.state.inputFails = false;
  await f.monitor().reconcile([worker], time + 2000);
  expect(f.log()).toContain("INPUT OBSERVATION RECOVERED");
});
