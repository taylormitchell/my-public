import { readdir } from "node:fs/promises";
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
  "ori.opencode.agents",
  "ori.opencode.sessions.search",
  "ori.paste",
]);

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

/** Each guide file except the overview is a topic. */
export async function guideTopics(): Promise<string[]> {
  const files = await readdir(GUIDE_URL);
  return files
    .filter((file) => file.endsWith(".md") && file !== "index.md")
    .map((file) => file.slice(0, -".md".length))
    .sort();
}

/** Read on each call so guide edits apply without restarting the host. */
export async function readGuide(topic = "index"): Promise<string> {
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
