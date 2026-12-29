import { readFile, realpath } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import {
  assertKnownInput, assertNotTodoComment, guideTopics, isMovedOperation, isRecord, movedOperationMessage, readAgentOperations, readGuide, todosMoved,
  type AgentOperation,
} from "../../agent/tools";
import { connectOriClient, disposeOriClient } from "../../sdk/runtime";
import { invokeOriOperation, oriErrorMessage } from "../../sdk/operation";
import { resolveWorkspaceRoot } from "../../sdk/workspace";
import { parseOpenCodeSettings, serviceOnHost } from "./settings";
import { openCodeSessionUri } from "./uri";

/**
 * The OpenCode plugin's tools, run as `ori opencode-tools` in a fresh process
 * on each call so OpenCode always runs the checked-out Ori without restarting.
 */

const ASSIGN_OPERATION = "ori.todo.assign";
/** Operations whose `author` defaults to the calling session. */
const AUTHORED_OPERATIONS = new Set(["ori.comments.add", "ori.todo.logs.append", "ori.decisions.create"]);

export interface OpenCodeToolCatalog {
  operations: AgentOperation[];
  topics: string[];
  /** Describes the namespace; the plugin has its own words when absent. */
  description?: string;
  workspaceRoot: string;
}

export function addOpenCodeToolCommands(program: Command): void {
  const tools = program.command("opencode-tools").description("Serve the OpenCode plugin's tools, one call per process");
  tools.command("catalog")
    .description("Print the tool catalog as JSON")
    .action(async () => {
      const workspaceRoot = await resolveWorkspaceRoot();
      const moved = await todosMoved(workspaceRoot);
      const catalog: OpenCodeToolCatalog = {
        operations: (await readAgentOperations()).map((operation) => {
          if (moved && isMovedOperation(operation.operationId)) return movedStub(operation);
          return operation.operationId === ASSIGN_OPERATION ? { ...operation, input: optionalIdentity(operation.input, "assignee") } : operation;
        }),
        topics: await guideTopics(),
        ...(moved ? { description: "Ori filesystem workspaces: folders, files and links. Todos are in `tools.todo`. Before first use in a session, `return await tools.ori.guide()` from execute and follow it." } : {}),
        workspaceRoot,
      };
      process.stdout.write(JSON.stringify(catalog));
    });
  tools.command("guide")
    .description("Print the guide or one of its topics")
    .argument("[topic]")
    .action(async (topic: string | undefined) => {
      process.stdout.write(await readGuide(topic, await todosMoved(await resolveWorkspaceRoot())));
    });
  tools.command("call")
    .description("Run one operation with a JSON request from stdin and print the JSON result")
    .argument("<operation>", "operation ID, such as ori.todo.create")
    .requiredOption("--session <id>", "calling OpenCode session")
    .action(async (operationId: string, options: { session: string }) => {
      try {
        const operation = (await readAgentOperations()).find((candidate) => candidate.operationId === operationId);
        if (operation === undefined) throw new Error(`Unknown Ori operation: ${operationId}`);
        const input: unknown = JSON.parse(await Bun.stdin.text());
        const request = isRecord(input) ? input : {};
        const root = await realpath(await resolveWorkspaceRoot());
        if (await todosMoved(root)) {
          if (isMovedOperation(operationId)) throw new Error(movedOperationMessage(operationId, request));
          await assertNotTodoComment(root, operationId, request);
        }
        assertKnownInput(operation, request);
        const identityField = operationId === ASSIGN_OPERATION
          ? "assignee"
          : AUTHORED_OPERATIONS.has(operationId) ? "author" : null;
        if (identityField && request[identityField] === undefined) {
          request[identityField] = openCodeSessionUri(options.session, await localService(root));
        }
        const client = await connectOriClient(root);
        try {
          process.stdout.write(JSON.stringify(await invokeOriOperation(client, operationId, request) ?? null));
        } finally {
          await disposeOriClient(client);
        }
      } catch (error) {
        process.stderr.write(oriErrorMessage(error));
        process.exitCode = 1;
      }
    });
}

/** The OpenCode service this machine runs, which the sessions it starts live on; none when the workspace does not name it. */
async function localService(root: string): Promise<string | undefined> {
  try {
    const settings = JSON.parse(await readFile(join(root, ".ori/settings.json"), "utf8"));
    return serviceOnHost(parseOpenCodeSettings(settings.integrations?.opencode ?? {}).connections, hostname());
  } catch {
    return undefined;
  }
}

/** Takes any input, so that a call from before the move reaches the error that names the new one. */
function movedStub({ operationId }: AgentOperation): AgentOperation {
  return { operationId, description: "Moved to `tools.todo`.", input: { type: "object", properties: {} }, output: {} };
}

function optionalIdentity(schema: Record<string, unknown>, field: string): Record<string, unknown> {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  return {
    ...schema,
    properties: {
      ...properties,
      [field]: {
        ...(isRecord(properties[field]) ? properties[field] : { type: "string" }),
        description: "Agent identity URI. Defaults to the calling OpenCode session.",
      },
    },
    required: required.filter((key) => key !== field),
  };
}
