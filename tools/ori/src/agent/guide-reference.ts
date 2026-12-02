import { CHECK_DIAGNOSTICS } from "../check/check";
import { TODO_STATUS_VALUES } from "../shared/todo";
import { STANDALONE_COMMANDS, standaloneUsage } from "../standalone/cli";

/** Guide topics place this marker where the reference generated from Ori's rules belongs. */
export const GENERATED_REFERENCE_MARKER = "<!-- ori:generated-reference -->";

export function generatedReference(): string {
  const code = (values: readonly string[]) => values.map((value) => `\`${value}\``).join(", ");
  const commands = (Object.keys(STANDALONE_COMMANDS) as Array<keyof typeof STANDALONE_COMMANDS>).map((command) =>
    `- \`${standaloneUsage(command)}\`: ${STANDALONE_COMMANDS[command].summary}`
  );
  const diagnostics = Object.entries(CHECK_DIAGNOSTICS).map(([name, { severity, meaning }]) => `| \`${name}\` | ${severity} | ${meaning} |`);
  return [
    "## Reference",
    "",
    "Generated from Ori's rules. Checks validate data and catch likely mistakes; they do not authorize actions.",
    "",
    `Stored statuses: ${code(TODO_STATUS_VALUES)}.`,
    "",
    ...commands,
    "",
    "| Check | Severity | Meaning |",
    "| --- | --- | --- |",
    ...diagnostics,
    "",
  ].join("\n");
}
