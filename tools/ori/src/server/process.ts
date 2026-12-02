import { execFile } from "node:child_process";

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function runProcess(command: readonly string[], options: { cwd?: string; input?: string; timeout?: number } = {}): Promise<ProcessResult> {
  const [file, ...args] = command;
  if (!file) return Promise.reject(new Error("runProcess needs a command"));
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { cwd: options.cwd, encoding: "utf8", maxBuffer: Number.POSITIVE_INFINITY, timeout: options.timeout },
      (error, stdout, stderr) => {
        const code = error?.code;
        if (typeof code === "string") {
          reject(error);
          return;
        }
        resolve({ stdout, stderr, exitCode: error ? (code ?? 1) : 0 });
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input);
  });
}
