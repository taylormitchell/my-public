import { agentActionIds } from "../../client/agent-actions";
import type { OriItem } from "../../client/types";
import { sheetActions } from "./actions";
import { pageRow } from "./row-actions";
import type { SheetAction } from "./sheet";

/** The actions on a todo's assigned session that apply now, its main action first (AGT-13). */
export function agentSheetActions(item: OriItem): SheetAction[] {
  return sheetActions(agentActionIds(), [pageRow(item)]);
}

/** What clicking an assigned session does: its first action. */
export function runMainAgentAction(item: OriItem): void {
  void agentSheetActions(item)[0]?.run();
}
