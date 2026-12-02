export type TodoDisplayState =
  | "ready" | "backlog" | "active" | "review" | "blocked" | "scheduled" | "done" | "closed";

export type SessionSignal = "working" | "attention" | "failed";

export type AgentGlyphState = "working" | "watching" | "permission" | "question" | "failed";
