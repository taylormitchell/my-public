import { realpath } from "node:fs/promises";
import type { Command } from "commander";
import { assertKnownInput, guideTopics, isRecord, readAgentOperations, readGuide, type AgentOperation } from "../../agent/tools";
import { connectOriClient, disposeOriClient } from "../../sdk/runtime";
import { invokeOriOperation, oriErrorMessage } from "../../sdk/operation";
import { resolveWorkspaceRoot } from "../../sdk/workspace";
import { openCodeSessionUri } from "../../server/link";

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
}

export function addOpenCodeToolCommands(program: Command): void {
  const tools = program.command("opencode-tools").description("Serve the OpenCode plugin's tools, one call per process");
  tools.command("catalog")
    .description("Print the tool catalog as JSON")
    .action(async () => {
      const catalog: OpenCodeToolCatalog = {
        operations: (await readAgentOperations()).map((operation) =>
          operation.operationId === ASSIGN_OPERATION ? { ...operation, input: optionalIdentity(operation.input, "assignee") } : operation,
        ),
        topics: await guideTopics(),
      };
      process.stdout.write(JSON.stringify(catalog));
    });
  tools.command("guide")
    .description("Print the guide or one of its topics")
    .argument("[topic]")
    .action(async (topic: string | undefined) => {
      process.stdout.write(await readGuide(topic));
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
        assertKnownInput(operation, request);
        const identityField = operationId === ASSIGN_OPERATION
          ? "assignee"
          : AUTHORED_OPERATIONS.has(operationId) ? "author" : null;
        if (identityField && request[identityField] === undefined) {
          request[identityField] = openCodeSessionUri(options.session);
        }
        const client = await connectOriClient(await realpath(await resolveWorkspaceRoot()));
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
