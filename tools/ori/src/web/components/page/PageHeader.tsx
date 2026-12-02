import { TitleText } from "../entries/InlineText";
import { useState } from "react";
import { openedAway } from "../../../client/fields";
import { useOriStore } from "../../../client/store";
import { isDirectoryItem, type OriItem } from "../../../client/types";
import { useCompose } from "../../lib/compose";
import { useDesktop } from "../../lib/desktop";
import { openIdentityLineActions } from "../../lib/row-actions";
import { rowAttributes, titleRowKey } from "../../lib/field-rows";
import { itemLabel, renameValue } from "../../lib/item";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { TodoBox } from "../entries/ItemRowView";
import { RenameField } from "../entries/RenameField";
import { FieldBlockView } from "../todos/FieldRows";
import { Icon } from "../ui/Icon";
import { DrawerSeam } from "../ui/DrawerSeam";
import { remoteFilePath } from "../../../shared/remote-file";

export function PageHeader({ item }: { item: OriItem }) {
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const metadataExpanded = useOriStore((state) => !state.collapsedMetadata[item.path]);
  const toggleMetadata = useOriStore((state) => state.toggleMetadata);
  const [openQueryPath, setOpenQueryPath] = useState<string | null>(null);
  const lists = item.path !== "" && item.type !== "error" && isDirectoryItem(item);
  const desktop = useDesktop();
  const away = useOriStore((state) => openedAway(state, item));
  const ownDrawer = lists && item.type !== "todo";
  const open = ownDrawer ? openQueryPath === item.path : metadataExpanded;
  const toggle = ownDrawer ? () => setOpenQueryPath(open ? null : item.path) : () => toggleMetadata(item.path);
  const titleKey = titleRowKey(item.path);
  const hasToggle = desktop && lists;
  const caret = useCompose((state) => (state.editing?.key === titleKey ? state.editing.caret : null));
  // A phone's top bar names the opened item and holds a todo's completion control, and its Location sheet holds a todo's fields, so only a rename shows the identity line.
  if (!desktop && caret === null) return null;
  return (
    <header className="page-header">
      <div
        className="page-title-row"
        data-component="identity-line"
        {...rowAttributes(titleKey)}
        data-title=""
        data-field-open={hasToggle ? open : undefined}
        onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("textarea, input")) return;
          event.preventDefault();
          openIdentityLineActions(item);
        }}
      >
        <HeaderGlyph item={item} />
        {caret !== null ? (
          <RenameField item={item} path={item.path} editKey={titleKey} caret={caret} className="page-title-field" />
        ) : (
          <h1
            className="page-title"
            onClick={
              item.path
                ? () => {
                    keepKeyboardOpen();
                    useCompose.getState().edit(titleKey, renameValue(item).length);
                  }
                : undefined
            }
          >
            {item.type === "todo" && item.title ? <TitleText title={item.title} /> : itemLabel(item, workspaceRoot)}
          </h1>
        )}
      </div>
      {item.type === "todo" && desktop ? <FieldBlockView item={item} away={away} /> : null}
      {ownDrawer && desktop && open ? <FieldBlockView item={item} open className="properties query-properties" /> : null}
      {hasToggle ? <DrawerSeam open={open} place="page" onToggle={toggle} /> : null}
    </header>
  );
}

/** The opened item's own glyph beside its title; folders show only their title. */
function HeaderGlyph({ item }: { item: OriItem }) {
  if (item.type === "todo") return <TodoBox item={item} />;
  if (item.entryKind === "directory") return null;
  return <span className="glyph type-icon" data-component="glyph" data-variant={item.link ? "type:link" : "type:file"} aria-hidden="true"><Icon name={remoteFilePath(item.link?.uri ?? "") ? "cloud" : item.link ? "link" : "file"} size={20} /></span>;
}
