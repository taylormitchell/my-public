export interface SessionPromptTodo {
  path: string;
  title: string | null;
  next: string | null;
}

function todoName(todo: Pick<SessionPromptTodo, "path" | "title">): string {
  return `\`${todo.path}\`${todo.title ? ` (${todo.title})` : ""}`;
}

/**
 * Start agent's handoff: only which todo the session now holds. Agents learn
 * how to work with Ori from the `ori` skill.
 */
export function buildSessionPrompt(todo: SessionPromptTodo): string {
  return [
    `Sent from Ori. You've been assigned the todo ${todoName(todo)}.`,
    todo.next ? `Next action: ${todo.next}` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");
}
