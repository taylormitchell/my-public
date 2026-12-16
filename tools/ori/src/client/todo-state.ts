export type TodoDisplayState =
  | "ready" | "backlog" | "active" | "review" | "blocked" | "scheduled" | "done" | "closed";

export type LinkSignal = "working" | "attention" | "failed";

export type AgentGlyphState = "working" | "watching" | "permission" | "question" | "failed";

export type { LinkMark } from "../shared/link-mark";
