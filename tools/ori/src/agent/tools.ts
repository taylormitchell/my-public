import { access, readdir } from "node:fs/promises";
import { join } from "node:path";
import { TODOS_MOVED_SCHEMA_VERSION, workspaceSchemaVersion } from "../server/workspace-format";
import type { OriClient } from "../sdk/client";
import { connectOriClient, disposeOriClient } from "../sdk/runtime";
import { resolveWorkspaceRoot } from "../sdk/workspace";

/** The Ori API as agent tools, shared by the OpenCode plugin and the MCP server. */

const SPEC_URL = new URL("../sdk/openapi.json", import.meta.url);
const GUIDE_URL = new URL("./guide/", import.meta.url);

// Operations that exist for the TUI, service upkeep, or pre-session automation.
const EXCLUDED_OPERATIONS = new Set([
  "ori.changes.poll",
  "ori.clients.report",
  "ori.fs.add",
  "ori.index.rebuild",
  "ori.index.refresh",
  "ori.index.status",
  "ori.paste",
]);

/**
 * Where each operation Ori gives up went. The OpenCode plugin keeps these names, so that a session which learned them before
 * the todos moved is told the new call instead of "unknown tool".
 */
const MOVED_OPERATIONS: Record<string, string> = {
  "ori.todo.get": "tools.todo.get({ ref })",
  "ori.todo.statuses": "tools.todo.find({ includeDone: true })",
  "ori.todo.create": "tools.todo.create({ title, folder, notes })",
  "ori.todo.update": "tools.todo.update({ ref, patch }), whose patch has by, notBefore, repeat, waitingOn and blockedBy in place of schedule and blocked",
  "ori.todo.updateMany": "tools.todo.update({ ref, patch }), once for each todo",
  "ori.todo.scheduleLater": "tools.todo.update({ ref, patch: { by } })",
  "ori.todo.scheduleMany": "tools.todo.update({ ref, patch: { by } }), once for each todo",
  "ori.todo.logs.list": "tools.todo.comments({ ref })",
  "ori.todo.logs.append": "tools.todo.comment({ ref, text })",
  "ori.todo.assign": "tools.todo.assign({ ref })",
  "ori.todo.blockTime": "nothing: todos are no longer linked to calendar events",
  "ori.todo.linkEvent": "nothing: todos are no longer linked to calendar events",
  "ori.todo.complete": "tools.todo.complete({ ref }), or to reopen tools.todo.update({ ref, patch: { status: \"ready\" } })",
  "ori.todo.completeMany": "tools.todo.complete({ ref }), once for each todo",
  "ori.file.convertToTodos": "tools.todo.create({ title, folder })",
  "ori.decisions.create": "tools.todo.decide({ ref, title, context, questions })",
  "ori.decisions.get": "tools.todo.decisions({ status }), or read the file",
  "ori.decisions.update": "tools.todo.withdraw({ decision, reason }), or edit the file",
  "ori.decisions.withdraw": "tools.todo.withdraw({ decision, reason, supersededBy })",
};
const MOVED_TOPICS = ["todos", "working", "decisions"];

/** From this schema agents get no todo operations from Ori. */
export async function todosMoved(root: string): Promise<boolean> {
  return (await workspaceSchemaVersion(root)) >= TODOS_MOVED_SCHEMA_VERSION;
}

export function isMovedOperation(operationId: string): boolean {
  return Object.hasOwn(MOVED_OPERATIONS, operationId);
}

export function movedOperationMessage(operationId: string, request: Record<string, unknown> = {}): string {
  return `Todos and decisions have left Ori. Instead of tools.${operationId} use ${MOVED_OPERATIONS[operationId]}.${typeof request.path === "string" ? ` The path you have works as the ref: ${JSON.stringify(request.path)}.` : ""} Read tools.todo.guide() first. Without that tool, run \`todo call <operation> '<json>'\` in a shell.`;
}

/** Comments on a plain folder stay Ori's; those of a todo do not. */
export async function assertNotTodoComment(root: string, operationId: string, request: Record<string, unknown>): Promise<void> {
  if (!operationId.startsWith("ori.comments.") || typeof request.path !== "string") return;
  const path = request.path.replace(/\/$/, "");
  const inTodo = path.endsWith(".todo.md") || (await exists(join(root, `${path}.todo.md`)));
  if (inTodo || !(await exists(join(root, path)))) {
    throw new Error(`${inTodo ? `${path} is a todo, and todos have left Ori` : `There is no ${path} in Ori. If it was a todo, todos have left Ori`}: use tools.todo.${operationId === "ori.comments.add" ? "comment({ ref, text })" : "comments({ ref })"} with this path as the ref. Read tools.todo.guide() first.`);
  }
}

function exists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false);
}

export interface AgentOperation {
  operationId: string;
  description: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | undefined;
}

export async function readAgentOperations(): Promise<AgentOperation[]> {
  const spec: unknown = await Bun.file(SPEC_URL).json();
  if (!isRecord(spec) || !isRecord(spec.paths)) throw new Error("Ori OpenAPI spec has no paths");
  const operations: AgentOperation[] = [];
  for (const pathItem of Object.values(spec.paths)) {
    if (!isRecord(pathItem)) continue;
    for (const operation of Object.values(pathItem)) {
      if (!isRecord(operation)) continue;
      const operationId = operation.operationId;
      if (typeof operationId !== "string" || !operationId.startsWith("ori.")) continue;
      if (EXCLUDED_OPERATIONS.has(operationId)) continue;
      const summary = typeof operation.summary === "string" ? operation.summary : operationId;
      operations.push({
        operationId,
        description: typeof operation.description === "string" ? `${summary}\n\n${operation.description}` : summary,
        input: jsonSchema(operation.requestBody) ?? { type: "object", properties: {} },
        output: isRecord(operation.responses) ? jsonSchema(operation.responses["200"]) : undefined,
      });
    }
  }
  return operations;
}

/**
 * The generated SDK forwards only the fields an operation declares, so a
 * misnamed field would otherwise vanish silently instead of failing.
 */
export function assertKnownInput(operation: AgentOperation, request: Record<string, unknown>): void {
  const { properties, additionalProperties } = operation.input;
  if (!isRecord(properties) || (additionalProperties !== undefined && additionalProperties !== false)) return;
  const unknown = Object.keys(request).filter((key) => !Object.hasOwn(properties, key));
  if (unknown.length) {
    throw new Error(`Unknown field${unknown.length === 1 ? "" : "s"} for ${operation.operationId}: ${unknown.join(", ")}. Expected: ${Object.keys(properties).join(", ")}`);
  }
}

/** Each guide file except the overview is a topic. Topics that moved stay, as pointers. */
export async function guideTopics(): Promise<string[]> {
  const files = await readdir(GUIDE_URL);
  return files
    .filter((file) => file.endsWith(".md") && file !== "index.md")
    .map((file) => file.slice(0, -".md".length))
    .sort();
}

/** Read on each call so guide edits apply without restarting the host. `withoutTodos` is for a workspace whose todos moved. */
export async function readGuide(topic = "index", withoutTodos = false): Promise<string> {
  if (withoutTodos) {
    if (MOVED_TOPICS.includes(topic)) return "Todos and decisions have left Ori. Read `tools.todo.guide()`, and its topics `decisions` and `fields`.\n";
    return Bun.file(new URL(`without-todos/${topic}.md`, GUIDE_URL)).text();
  }
  const text = await Bun.file(new URL(`${topic}.md`, GUIDE_URL)).text();
  if (!text.includes("<!-- ori:generated-reference -->")) return text;
  const { GENERATED_REFERENCE_MARKER, generatedReference } = await import("./guide-reference");
  return text.replace(GENERATED_REFERENCE_MARKER, generatedReference());
}

/** The Ori client for one directory, opened on first use so hosts that never call Ori load no index. */
export function workspaceConnection(directory: string) {
  let client: Promise<OriClient> | undefined;
  return {
    connect: () => {
      client ??= resolveWorkspaceRoot(directory)
        .then((root) => connectOriClient(root))
        .catch((error: unknown) => {
          client = undefined;
          throw error;
        });
      return client;
    },
    dispose: async () => {
      const current = client;
      client = undefined;
      if (current) await disposeOriClient(await current);
    },
  };
}

/** The JSON schema of a request body or response object. */
function jsonSchema(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value) || !isRecord(value.content)) return undefined;
  const json = value.content["application/json"];
  if (!isRecord(json) || !isRecord(json.schema)) return undefined;
  return json.schema;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
