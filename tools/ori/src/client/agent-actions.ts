import type { ActionId } from "./actions";

/**
 * The commands on an agent, its main action first, so a menu shows what clicking the agent does (AGT-13).
 * A menu lists the ones that are available where it opens.
 */
export function agentActionIds(): ActionId[] {
  return ["link.open", "item.message-assignee", "link.mark-read", "link.details", "session.copy-link"];
}
