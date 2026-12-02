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

/**
 * A message sent from a todo. The session already holding the todo gets the
 * text alone; a session that just took it, or any other, gets one line naming
 * the todo above it. With no text, a session that just took the todo gets
 * Start agent's handoff.
 */
export function buildTodoMessage(todo: SessionPromptTodo, text: string, session: "assignee" | "newly-assigned" | "other"): string {
  if (session === "assignee") return text;
  if (!text && session === "newly-assigned") return buildSessionPrompt(todo);
  const header = session === "newly-assigned"
    ? `Sent from Ori. You've been assigned the todo ${todoName(todo)}.`
    : `Sent from Ori about the todo ${todoName(todo)}.`;
  return text ? `${header}\n\n${text}` : header;
}

/** A message sent from an item that is no todo: one line saying it came from Ori and naming the item, above the text. */
export function buildItemMessage(item: Pick<SessionPromptTodo, "path" | "title">, text: string): string {
  const header = `Sent from Ori about ${todoName(item)}.`;
  return text ? `${header}\n\n${text}` : header;
}
