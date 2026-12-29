import { activeBackend } from "./backend";

/**
 * The Todo app leaves `.todo/moved.json` (`{"<old folder path>": "<todo id>"}`) at
 * the root of a workspace whose todos it took over. A path that no longer opens,
 * at or under one of those folders, goes to its todo there.
 */
export async function openMovedTodo(path: string): Promise<void> {
  const response = await fetch(`${activeBackend.url}/files/.todo/moved.json`);
  if (!response.ok) return;
  const moved = await response.json() as Record<string, string>;
  for (const parts = path.split("/"); parts.length; parts.pop()) {
    const folder = parts.join("/");
    if (Object.hasOwn(moved, folder)) return window.location.replace(`https://todo.taylors.tech/#/todo/${encodeURIComponent(moved[folder]!)}`);
  }
}
