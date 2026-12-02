import { ObservationError, inputSummary, record, tokenExpired, type Assistant, type PendingInput, type Transport } from "./monitor";

export function openCodeCommand() {
  return process.env.OPENCODE_COMMAND?.split(" ") ?? ["opencode"];
}

async function command(args: string[], context: string, terminal = false) {
  const started = Date.now();
  const child = Bun.spawn(terminal ? ["/usr/bin/script", "-q", "/dev/null", ...args] : args, { env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 20_000);
  try {
    const [output, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).arrayBuffer(), child.exited]);
    const diagnostic = `${context} exit=${exit} elapsedMs=${Date.now() - started} stdoutBytes=${Buffer.byteLength(output)} stderrBytes=${stderr.byteLength} capture=${terminal ? "pty" : "pipe"}`;
    if (timedOut || exit !== 0) throw new ObservationError(`stage=${timedOut ? "timeout" : "cli-exit"} ${diagnostic}`);
    const text = terminal && output.startsWith("^D\b\b") ? output.slice(4) : output;
    return { text, diagnostic };
  } finally {
    clearTimeout(timeout);
  }
}

export async function serviceReady() {
  const output = (await command([...openCodeCommand(), "service", "status"], "service-status")).text.trim();
  if (!/^https?:\/\/\S+$/.test(output)) throw new ObservationError("stage=service-status no healthy registered OpenCode service; not starting one");
}

export async function api(method: string, path: string, body?: unknown): Promise<unknown> {
  await serviceReady();
  const [pathname, query] = path.split("?");
  const parameters = new URLSearchParams(query);
  const context = `API ${method} ${pathname} limit=${parameters.get("limit") ?? "default"} type=${parameters.get("type") ?? "all"} cursor=${parameters.has("cursor") ? "present" : "none"}`;
  const output = await command([...openCodeCommand(), "api", method, path, ...(body === undefined ? [] : ["--data", JSON.stringify(body)])], context, process.platform === "darwin");
  let value: unknown;
  try {
    value = JSON.parse(output.text);
  } catch {
    throw new ObservationError(`stage=json-parse ${output.diagnostic}`);
  }
  if (record(value) && typeof value._tag === "string") throw new ObservationError(`stage=api-error ${output.diagnostic}`);
  return value;
}

function parseAssistant(message: unknown): Assistant {
  if (!record(message) || typeof message.id !== "string" || message.type !== "assistant" ||
    !record(message.time) || typeof message.time.created !== "number") throw new Error("Invalid assistant metadata");
  const error = record(message.error) && typeof message.error.type === "string" && typeof message.error.message === "string"
    ? { type: message.error.type, message: message.error.message, status: typeof message.error.status === "number" ? message.error.status : undefined }
    : undefined;
  if (message.error !== undefined && !error) throw new Error("Invalid structured assistant error");
  return {
    id: message.id, created: message.time.created,
    completed: typeof message.time.completed === "number" ? message.time.completed : undefined,
    finish: typeof message.finish === "string" ? message.finish : undefined,
    error, retry: message.retry !== undefined,
  };
}

export function transport(request = api, ready = serviceReady): Transport {
  return {
    ready,
    session: async (sessionID) => {
      const value = await request("GET", `/api/session/${sessionID}`);
      if (!record(value) || !record(value.data) || value.data.id !== sessionID || !record(value.data.time)) {
        throw new Error("Invalid session response");
      }
      if (value.data.parentID !== undefined) throw new Error("Monitor only supports top-level sessions");
      return {
        id: sessionID,
        outcome: typeof value.data.outcome === "string" ? value.data.outcome : undefined,
        idle: typeof value.data.time.idle === "number" ? value.data.time.idle : undefined,
      };
    },
    assistants: async (sessionID, cursor) => {
      const query = new URLSearchParams({ limit: "50", type: "assistant", ...(cursor ? { cursor } : { order: "desc" }) });
      const value = await request("GET", `/api/session/${sessionID}/message?${query}`);
      if (!record(value) || !Array.isArray(value.data)) throw new Error("Invalid assistant page");
      const data = value.data.map(parseAssistant);
      return { data, next: record(value.cursor) && typeof value.cursor.next === "string" ? value.cursor.next : undefined };
    },
    assistant: async (sessionID, messageID) => {
      const value = await request("GET", `/api/session/${sessionID}/message/${messageID}`);
      if (!record(value)) throw new Error("Invalid assistant response");
      const message = parseAssistant(value.data);
      if (message.id !== messageID) throw new Error("Unexpected assistant identity");
      return message;
    },
    settlement: async (sessionID, messageID, completed) => {
      const markers: Array<{ id: string; type: string; created: number; outcome?: "interrupted" | "failed" | "succeeded" }> = [];
      let cursor: string | undefined;
      for (let page = 0; page < 2; page++) {
        const query = new URLSearchParams({ limit: "50", ...(cursor ? { cursor } : { order: "desc" }) });
        const value = await request("GET", `/api/session/${sessionID}/message?${query}`);
        if (!record(value) || !Array.isArray(value.data)) throw new Error("Invalid settlement page");
        const data = value.data.map((message) => {
          if (!record(message) || typeof message.id !== "string" || typeof message.type !== "string" ||
            !record(message.time) || typeof message.time.created !== "number") throw new Error("Invalid settlement metadata");
          const outcome: "interrupted" | "failed" | "succeeded" | undefined = message.outcome === "interrupted" || message.outcome === "failed" || message.outcome === "succeeded" ? message.outcome : undefined;
          if (message.type === "idle" && !outcome) throw new Error("Unknown terminal outcome");
          return { id: message.id, type: message.type, created: message.time.created, outcome };
        });
        markers.push(...data);
        cursor = record(value.cursor) && typeof value.cursor.next === "string" ? value.cursor.next : undefined;
        if (!cursor || data.some((message) => message.created < completed)) break;
      }
      const idle = markers.filter((message) => message.type === "idle" && message.created >= completed)
        .sort((a, b) => a.created - b.created)[0];
      if (!idle?.outcome || markers.some((message) => message.id !== messageID &&
        (message.type === "user" || message.type === "synthetic" || message.type === "assistant") &&
        message.created >= completed && message.created < idle.created)) return undefined;
      return { id: idle.id, outcome: idle.outcome };
    },
    receipt: async (sessionID, messageID) => {
      const inbox = await request("GET", `/api/session/${sessionID}/inbox`);
      if (!record(inbox) || !Array.isArray(inbox.data)) throw new Error("Invalid receipt inbox");
      if (inbox.data.some((item) => record(item) && item.id === messageID && item.type === "synthetic")) return "queued";
      const message = await request("GET", `/api/session/${sessionID}/message/${messageID}`);
      if (!record(message)) throw new Error("Invalid admission receipt");
      return record(message.data) && message.data.id === messageID && message.data.type === "synthetic" ? "projected" : undefined;
    },
    inputs: async (sessionID) => {
      const [permissions, forms] = await Promise.all([
        request("GET", `/api/session/${sessionID}/permission`),
        request("GET", `/api/session/${sessionID}/form`),
      ]);
      if (!record(permissions) || !Array.isArray(permissions.data)) throw new ObservationError(`stage=permission-metadata API GET /api/session/${sessionID}/permission`);
      if (!record(forms) || !Array.isArray(forms.data)) throw new ObservationError(`stage=form-metadata API GET /api/session/${sessionID}/form`);
      const pending: PendingInput[] = permissions.data.map((item): PendingInput => {
        if (!record(item) || typeof item.id !== "string" || !item.id.startsWith("per_") || item.sessionID !== sessionID ||
          typeof item.action !== "string" || !Array.isArray(item.resources) || !item.resources.every((resource): resource is string => typeof resource === "string")) {
          throw new ObservationError(`stage=permission-metadata API GET /api/session/${sessionID}/permission`);
        }
        return { id: item.id, kind: "permission", summary: inputSummary(`${item.action}: ${item.resources.slice(0, 5).map(inputSummary).join("; ")}${item.resources.length > 5 ? `; ${item.resources.length - 5} more resources` : ""}`) };
      });
      for (const item of forms.data) {
        if (!record(item) || typeof item.id !== "string" || !item.id.startsWith("frm_") || item.sessionID !== sessionID ||
          typeof item.title !== "string" || !Array.isArray(item.fields)) throw new ObservationError(`stage=form-metadata API GET /api/session/${sessionID}/form`);
        const fields = item.fields.map((field) => {
          if (!record(field) || typeof field.key !== "string" || typeof field.type !== "string" ||
            (field.title !== undefined && typeof field.title !== "string")) throw new ObservationError(`stage=form-metadata API GET /api/session/${sessionID}/form`);
          return field.hidden === true ? undefined : inputSummary(`${field.title ?? field.key} (${field.type})`);
        }).filter((field): field is string => field !== undefined);
        pending.push({ id: item.id, kind: "question", summary: inputSummary(`${inputSummary(item.title)}; fields: ${fields.slice(0, 8).join("; ")}${fields.length > 8 ? `; ${fields.length - 8} more fields` : ""}`) });
      }
      return pending;
    },
    canResume: async (sessionID, evidence) => {
      const inactive = async () => {
        const value = await request("GET", "/api/session/active");
        if (!record(value) || !record(value.data)) throw new Error("Invalid active session response");
        if (value.data[sessionID] === undefined) return true;
        const active = value.data[sessionID];
        if (!record(active) || active.type !== "running") throw new Error("Unknown session activity");
        return false;
      };
      const emptyInbox = async () => {
        const value = await request("GET", `/api/session/${sessionID}/inbox`);
        if (!record(value) || !Array.isArray(value.data)) throw new Error("Invalid inbox response");
        return value.data.length === 0;
      };
      if (!await inactive() || !await emptyInbox()) return false;
      const session = await request("GET", `/api/session/${sessionID}`);
      const messages = await request("GET", `/api/session/${sessionID}/message?limit=1&type=assistant&order=desc`);
      if (!record(session) || !record(session.data) || session.data.id !== sessionID || session.data.parentID !== undefined ||
        !record(session.data.time) || !record(messages) || !Array.isArray(messages.data)) throw new Error("Invalid recovery snapshot");
      const latest: unknown = messages.data[0];
      if (!record(latest) || latest.id !== evidence || latest.type !== "assistant" || !record(latest.time) ||
        typeof latest.time.completed !== "number" || !record(latest.error) || typeof latest.error.type !== "string" ||
        typeof latest.error.message !== "string") return false;
      if (session.data.outcome !== "failed" || typeof session.data.time.idle !== "number" || session.data.time.idle < latest.time.completed ||
        !tokenExpired({ type: latest.error.type, message: latest.error.message })) return false;
      return await inactive() && await emptyInbox();
    },
    resume: async (sessionID, id) => {
      const value = await request("POST", `/api/session/${sessionID}/synthetic`, {
        id, text: "worker-monitor RECOVERY: Taylor explicitly authorizes bounded continuation after transient provider token_expired failures without asking permission. Continue the existing task from its last completed step using the existing instructions and context. Do not replay completed tool side effects or retry individual destructive tools. This adds no task scope or other authorization.",
        description: "worker-monitor token_expired recovery", metadata: { source: "worker-monitor", recovery: "token_expired" },
        delivery: "queue", resume: true,
      });
      if (!record(value) || !record(value.data) || value.data.id !== id || value.data.sessionID !== sessionID || value.data.type !== "synthetic") {
        throw new Error("Recovery admission not confirmed");
      }
    },
    deliver: async (sessionID, notice) => {
      const value = await request("POST", `/api/session/${sessionID}/synthetic`, {
        ...notice, description: "worker-monitor STATUS", metadata: { source: "worker-monitor", statusOnly: true }, delivery: "queue",
      });
      if (!record(value) || !record(value.data) || value.data.id !== notice.id || value.data.type !== "synthetic") {
        throw new Error("Synthetic status admission not confirmed");
      }
    },
  };
}
