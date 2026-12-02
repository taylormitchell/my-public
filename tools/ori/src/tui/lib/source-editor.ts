import { spawnSync } from "node:child_process";

export function editSourceFile(
  path: string,
  editor = process.env.EDITOR,
): void {
  if (!editor?.trim()) throw new Error("$EDITOR is not set");
  const result = spawnSync("sh", ["-lc", 'exec $EDITOR "$1"', "sh", path], {
    env: { ...process.env, EDITOR: editor },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`Editor exited with status ${result.status ?? "unknown"}`);
}
