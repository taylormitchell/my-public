import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  assertKnownInput, assertNotTodoComment, guideTopics, isMovedOperation, movedOperationMessage, readAgentOperations, readGuide, todosMoved, workspaceConnection,
} from "../agent/tools";
import { invokeOriOperation, oriErrorMessage } from "../sdk/operation";
import { resolveWorkspaceRoot } from "../sdk/workspace";

/**
 * Serve the Ori API over stdio MCP. Operation `ori.todo.logs.append` becomes the
 * tool `todo_logs_append`, taking the same request object. The workspace
 * resolves from the server's working directory, as for the CLI. When its todos
 * have moved to the Todo app, the todo tools are not listed.
 */

const INSTRUCTIONS_PREAMBLE = `These tools are the Ori API. The guide below is written for OpenCode Code Mode: there, \`tools.ori.<a>.<b>(input)\` is the tool \`<a>_<b>\` here with the same input, and rules about \`execute\` programs do not apply. Read the guide's topics with the \`guide\` tool.

`;

export async function serveOriMcp(): Promise<void> {
  const operations = await readAgentOperations();
  const topics = await guideTopics();
  const workspace = workspaceConnection(process.cwd());
  const root = await resolveWorkspaceRoot();
  const operationsByTool = new Map(
    operations.map((operation) => [operation.operationId.slice("ori.".length).replaceAll(".", "_"), operation]),
  );

  const server = new Server(
    { name: "ori", version: "0.1.0" },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS_PREAMBLE + (await readGuide(undefined, await todosMoved(root))) },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const moved = await todosMoved(root);
    return { tools: [
      {
        name: "guide",
        description: "How to use the Ori tools. Without a topic, returns the rules and the topic list.",
        inputSchema: { type: "object", properties: { topic: { type: "string", enum: topics } }, additionalProperties: false },
      },
      ...[...operationsByTool].filter(([, { operationId }]) => !moved || !isMovedOperation(operationId)).map(([name, operation]) => ({
        name,
        description: operation.description,
        inputSchema: { ...operation.input, type: "object" as const },
      })),
    ] };
  });

  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const input = params.arguments ?? {};
    try {
      if (params.name === "guide") {
        const topic = typeof input.topic === "string" ? input.topic : undefined;
        return { content: [{ type: "text", text: await readGuide(topic, await todosMoved(root)) }] };
      }
      const operation = operationsByTool.get(params.name);
      if (operation === undefined) throw new Error(`Unknown Ori tool: ${params.name}`);
      if (await todosMoved(root)) {
        if (isMovedOperation(operation.operationId)) throw new Error(movedOperationMessage(operation.operationId, input));
        await assertNotTodoComment(root, operation.operationId, input);
      }
      assertKnownInput(operation, input);
      const result = await invokeOriOperation(await workspace.connect(), operation.operationId, input);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: oriErrorMessage(error) }] };
    }
  });

  await server.connect(new StdioServerTransport());
  await new Promise<void>((resolve) => {
    server.onclose = resolve;
  });
  await workspace.dispose();
}
