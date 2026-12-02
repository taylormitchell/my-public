import type { ActionId } from "./actions";
import type { SessionLink } from "./types";

/** What Copy link copies: the session's link. */
export function agentLink(link: Pick<SessionLink, "uri">): string {
  return link.uri;
}

/**
 * The commands on an agent, its main action first, so a menu shows what clicking the agent does (AGT-13).
 * A menu lists the ones that are available where it opens.
 */
export function agentActionIds(): ActionId[] {
  return ["session.open-opencode", "opencode.open-web", "item.message-agent", "opencode.mark-read", "session.copy-link"];
}
