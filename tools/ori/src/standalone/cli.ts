import { parseArgs } from "node:util";
import { runCheck } from "../check/command";
import { completeFileTodo } from "../agent/complete";

export const STANDALONE_SCRIPT = "ori.mjs";

/** The standalone commands; its help and the generated guide both come from here. */
export const STANDALONE_COMMANDS = {
  check: {
    summary: "Validate Ori data and detect likely mistakes against an explicit base. Exit 0: no errors, 1: problems, 2: not checked.",
    options: {
      base: { type: "string", value: "ref", description: "Explicit baseline commit or Git ref" },
      json: { type: "boolean", description: "Print the result as JSON" },
    },
  },
  complete: {
    summary: "Complete a todo using Ori's shared rules; repeating todos advance and stay open.",
    options: {
      "as-of": { type: "string", value: "YYYY-MM-DD", description: "Local completion date; defaults to today in the supplied time zone" },
      "time-zone": { type: "string", value: "IANA-zone", description: "Time zone for local dates and reminder advancement" },
      json: { type: "boolean", description: "Print path, advanced, and resulting metadata as JSON" },
    },
  },
  reopen: {
    summary: "Reopen a todo: set ready and remove completedAt, as Ori does.",
    options: { json: { type: "boolean", description: "Print path, advanced, and resulting metadata as JSON" } },
  },
  help: { summary: "Print this guide.", options: {} },
} as const;

export function standaloneUsage(command: keyof typeof STANDALONE_COMMANDS): string {
  const options = Object.entries(STANDALONE_COMMANDS[command].options).map(([name, option]) =>
    "value" in option ? `[--${name} <${option.value}>]` : `[--${name}]`
  );
  return [`node <path>/${STANDALONE_SCRIPT} ${command}${command === "complete" || command === "reopen" ? " <todo-path>" : ""}`, ...options].join(" ");
}

/** The entry point: `root` is the workspace to operate on, `readme` the embedded guide. */
export async function runStandalone(argv: string[], root: string, readme: string): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(readme);
    return 0;
  }
  if (command !== "check" && command !== "complete" && command !== "reopen") {
    process.stderr.write(`Unknown command ${command}. Usage:\n${Object.keys(STANDALONE_COMMANDS).map((name) => `  ${standaloneUsage(name as keyof typeof STANDALONE_COMMANDS)}`).join("\n")}\n`);
    return 2;
  }
  const options = Object.fromEntries(Object.entries(STANDALONE_COMMANDS[command].options).map(([name, option]) => [name, { type: option.type }]));
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: rest, options, strict: true, allowPositionals: command !== "check" }));
    if (command !== "check" && positionals.length !== 1) throw new Error("Expected exactly one todo directory path");
  } catch (error) {
    const message = `${error instanceof Error ? error.message : String(error)}; usage: ${standaloneUsage(command)}`;
    if (rest.includes("--json")) process.stdout.write(`${JSON.stringify({ error: { code: "invalid-arguments", message } })}\n`);
    else process.stderr.write(`${message}\n`);
    return 2;
  }
  if (command !== "check") {
    try {
      const result = await completeFileTodo(root, positionals[0]!, command === "complete", { asOf: typeof values["as-of"] === "string" ? values["as-of"] : undefined, timeZone: typeof values["time-zone"] === "string" ? values["time-zone"] : undefined });
      process.stdout.write(values.json ? `${JSON.stringify(result, null, 2)}\n` : `${command === "reopen" ? "Reopened" : result.advanced ? "Advanced" : "Completed"} ${result.path}\n`);
      return 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (values.json) process.stdout.write(`${JSON.stringify({ error: { code: "operation-unavailable", message } })}\n`);
      else process.stderr.write(`${message}\n`);
      return 2;
    }
  }
  const base = typeof values.base === "string" ? values.base : undefined;
  return runCheck(root, { base, json: values.json === true });
}
