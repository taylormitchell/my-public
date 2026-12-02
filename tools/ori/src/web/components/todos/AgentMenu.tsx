import type { ReactNode, SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import type { CommandSurface } from "../../../client/command-usage";
import type { OriItem } from "../../../client/types";
import { agentSheetActions } from "../../lib/agent-actions";
import { BottomSheet } from "../ui/BottomSheet";

/**
 * The menu of every action on a todo's assigned session, its main action first so it shows what a click does (AGT-13).
 */
export function AgentActionsMenu({ item, anchor, title = "Agent", surface = "web.menu", onClose, children }: { item: OriItem; anchor: HTMLElement; title?: string; surface?: CommandSurface; onClose(): void; children?: ReactNode }) {
  // A portal keeps the menu showing when it opens from a chip that shows only while its row is hovered; React still bubbles its events to the row, so they stop here.
  const stop = (event: SyntheticEvent) => event.stopPropagation();
  return createPortal(
    <div className="agent-menu" onClick={stop} onPointerDown={stop} onMouseDown={stop} onContextMenu={stop} onDoubleClick={stop}>
      <BottomSheet title={title} anchor={anchor} menu onClose={onClose}>
        <div className="sheet-actions">
          {agentSheetActions(item).map((action) => (
            <button key={action.id} type="button" className="sheet-action" onClick={() => { onClose(); void action.run({ surface, submenu: title }); }}>{action.label}</button>
          ))}
          {children}
        </div>
      </BottomSheet>
    </div>,
    document.body,
  );
}
