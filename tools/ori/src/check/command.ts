import { checkWorkspace, type CheckResult } from "./check";

export interface CheckCommandOptions {
  base?: string;
  json?: boolean;
}

/** Exit 1 means invalid edits; exit 2 means validation could not be completed. */
export async function runCheck(root: string, options: CheckCommandOptions): Promise<number> {
  let result: CheckResult;
  try {
    result = await checkWorkspace(root, { base: options.base });
  } catch (error) {
    result = { base: null, findings: [{ severity: "error", code: "check-unavailable", path: "", message: error instanceof Error ? error.message : String(error), fix: "Make the workspace and its Git data readable, then rerun the same check.", docs: "README.md#checking-your-edit" }], baselineIssues: 0, todos: 0, changedPaths: 0 };
  }
  process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\n` : formatCheckResult(result));
  if (result.findings.some(({ code }) => code === "base-unavailable" || code === "check-unavailable")) return 2;
  return result.findings.some((finding) => finding.severity === "error") ? 1 : 0;
}

export function formatCheckResult(result: CheckResult): string {
  const lines = result.findings.map((finding) =>
    `${finding.severity} ${finding.code} ${finding.path || "."}${finding.field ? ` (${finding.field})` : ""}: ${finding.message}${finding.fix ? `\n  Fix: ${finding.fix}` : ""}${finding.docs ? `\n  Read: ${finding.docs}` : ""}`
  );
  const errors = result.findings.filter((finding) => finding.severity === "error").length;
  const warnings = result.findings.length - errors;
  const scope = result.base ? `${result.changedPaths} changed paths since ${result.base.slice(0, 12)}` : "snapshot only, no --base";
  const unavailable = result.findings.some(({ code }) => code === "base-unavailable" || code === "check-unavailable");
  lines.push(`${unavailable ? "Not checked" : errors ? "Check failed" : "OK"}: ${plural(errors, "error")}, ${plural(warnings, "warning")}; ${result.todos} todos; ${scope}; ${plural(result.baselineIssues, "baseline issue")} omitted.`);
  return `${lines.join("\n")}\n`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
