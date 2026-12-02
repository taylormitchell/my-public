import { watch } from "node:fs";
import { mkdir, rename, stat, chmod, writeFile, appendFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { minutes: { type: "string", default: "120" } } });
const minutes = Number(values.minutes);
if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) throw new Error("minutes must be 1–240");
const directory = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "nvim");
await mkdir(directory, { recursive: true });
const output = join(directory, "observed-errors.jsonl");
const statusPath = join(directory, "observer-status.json");
const started = new Date().toISOString();
const until = new Date(Date.now() + minutes * 60000).toISOString();
let events = 0;
let finished = false;
let collecting = false;
let again = false;
const offsets = new Map<string, number>();
const sources = ["lsp.log", "nvim.log", "lsp-context.jsonl"];
const baselines = new Map<string, { inode: number; end: number }>();
const identities = new Map<string, number>();
for (const source of sources) {
  const info = await stat(join(directory, source)).catch(() => undefined);
  offsets.set(source, info ? Math.max(0, info.size - 16384) : 0);
  if (info) {
    baselines.set(source, { inode: info.ino, end: info.size });
    identities.set(source, info.ino);
  }
}

const fields: unknown = await Bun.file(new URL("./lsp-context-fields.json", import.meta.url)).json();
if (typeof fields !== "object" || fields === null || !("metadata" in fields) || !("clients" in fields) || !Array.isArray(fields.metadata) || !Array.isArray(fields.clients)) throw new Error("Invalid diagnostic field contract");
const metadataKeys = new Set(["event", "time", "pid", "cwd", ...fields.metadata.filter((key): key is string => typeof key === "string")]);
const clientKeys = new Set(fields.clients.filter((key): key is string => typeof key === "string"));

function safeContext(entry: object) {
  const context: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (!metadataKeys.has(key)) continue;
    if (typeof value === "string" && value.length <= 4096 || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) context[key] = value;
    if (key === "position" && typeof value === "object" && value !== null && "line" in value && "character" in value && typeof value.line === "number" && typeof value.character === "number") context[key] = { line: value.line, character: value.character };
    if (key === "clients" && Array.isArray(value)) {
      context[key] = value.slice(0, 20).flatMap((client: unknown) => {
        if (typeof client !== "object" || client === null) return [];
        return [Object.fromEntries(Object.entries(client).filter(([field, item]) => clientKeys.has(field) && (typeof item === "string" && item.length <= 4096 || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item))))];
      });
    }
  }
  return context;
}

async function status(running: boolean) {
  await writeFile(statusPath, JSON.stringify({ pid: process.pid, running, started, until, events, output, sources }), { mode: 0o600 });
}

async function collect() {
  if (collecting) {
    again = true;
    return;
  }
  collecting = true;
  let changed = false;
  try {
    for (const source of sources) {
      const path = join(directory, source);
      const info = await stat(path).catch(() => undefined);
      if (!info) continue;
      let old = offsets.get(source) ?? 0;
      if (identities.has(source) && identities.get(source) !== info.ino || info.size < old) {
        old = 0;
        baselines.delete(source);
      }
      identities.set(source, info.ino);
      const start = Math.max(0, info.size - 65536, old);
      if (start === info.size) continue;
      changed = true;
      const text = await Bun.file(path).slice(start, info.size).text();
      offsets.set(source, info.size);
      let position = start;
      for (const line of text.split("\n")) {
        const boundary = baselines.get(source);
        const baseline = boundary !== undefined && boundary.inode === info.ino && position < boundary.end;
        position += Buffer.byteLength(line, "utf8") + 1;
        if (source === "lsp-context.jsonl") {
          let entry: unknown;
          try { entry = JSON.parse(line); } catch { continue; }
          if (typeof entry !== "object" || entry === null || !("event" in entry) || typeof entry.event !== "string") continue;
          if (!["notification", "environment-check", "server-exit", "server-init", "request", "request-rejected", "response", "attachment-check", "definition-unavailable", "editor-error-state", "root-invalidated", "checkout-identity"].includes(entry.event)) continue;
          events++;
          await append({ event: "context-observed", time: new Date().toISOString(), baseline, source, context: safeContext(entry) });
          continue;
        }
        if (!/^\[(ERROR|WARN)\]|^ERR /.test(line) || /"Pausing\\n"|"Resuming\\n"|warning is harmless|timer_exceeds_one_week/.test(line)) continue;
        const kind = /GemNotFound|locally installed gems/.test(line) ? "missing-gems"
          : /couldn't exec process|No such file or directory/.test(line) ? "missing-executable-or-file"
          : /database connection/.test(line) ? "ruby-rails-database"
          : /loop_close/.test(line) ? "editor-shutdown"
          : /File Not Found.*gem-rbis/.test(line) ? "missing-gem-rbis"
          : "editor-or-server-error";
        events++;
        const sourceTime = line.match(/\[(?:ERROR|WARN)\]\[([^\]]+)\]|^ERR (\S+)/);
        await append({ event: "editor-log-error", time: new Date().toISOString(), source_time: sourceTime?.[1] ?? sourceTime?.[2], baseline, source, kind, hash: new Bun.CryptoHasher("sha256").update(line).digest("hex") });
      }
    }
    if (changed) await status(!finished);
  } finally {
    collecting = false;
    if (again && !finished) {
      again = false;
      await collect();
    }
  }
}

async function append(data: object) {
  const info = await stat(output).catch(() => undefined);
  if (info && info.size > 1024 * 1024) await rename(output, output + ".1");
  await appendFile(output, JSON.stringify(data) + "\n", { mode: 0o600 });
  await chmod(output, 0o600);
}

await status(true);
await collect();
console.log(JSON.stringify({ pid: process.pid, until, statusPath, output }));
let debounce: ReturnType<typeof setTimeout> | undefined;
const watcher = watch(directory, (_, filename) => {
  if (filename === null || !sources.includes(filename.toString())) return;
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => { collect().catch(console.error); }, 250);
});
const sweep = setInterval(() => { collect().catch(console.error); }, 2000);
const end = setTimeout(() => { finish().catch(console.error); }, minutes * 60000);
async function finish() {
  if (finished) return;
  finished = true;
  watcher.close();
  clearTimeout(end);
  clearInterval(sweep);
  if (debounce) clearTimeout(debounce);
  await collect();
  await status(false);
  console.log(JSON.stringify({ stopped: new Date().toISOString(), events }));
}
process.on("SIGTERM", () => { finish().catch(console.error); });
process.on("SIGINT", () => { finish().catch(console.error); });
