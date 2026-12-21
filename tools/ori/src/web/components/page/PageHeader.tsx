import { TitleText } from "../entries/InlineText";
import { useMemo } from "react";
import { openedAway } from "../../../client/fields";
import type { Node } from "../../../client/screen-types";
import { useOriStore } from "../../../client/store";
import type { OriItem } from "../../../client/types";
import { useCompose } from "../../lib/compose";
import { useDesktop } from "../../lib/desktop";
import { openIdentityLineActions, pageRow } from "../../lib/row-actions";
import { rowAttributes, titleRowKey } from "../../lib/field-rows";
import { itemLabel, renameValue } from "../../lib/item";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { stamp } from "../entries/ScreenRow";
import { useAction } from "../entries/useAction";
import { TodoBox } from "../entries/ItemParts";
import { RenameField } from "../entries/RenameField";
import { FieldBlockView } from "../todos/FieldRows";
import { Icon } from "../ui/Icon";
import { DrawerSeam } from "../ui/DrawerSeam";
import { remoteFilePath } from "../../../shared/remote-file";

/** The opened item's header as its page node (`screen.rs`) gives it: the glyph, the identity line, the header field rows with their gutters and the drawer seam, in the tree's order. */
export function PageHeader({ item, page }: { item: OriItem; page: Node }) {
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const desktop = useDesktop();
  const away = useOriStore((state) => openedAway(state, item));
  const press = useAction(useMemo(() => pageRow(item), [item]));
  const parts = page.children ?? [];
  const identity = parts.find((part) => part.component === "identity-line");
  const glyph = parts.find((part) => part.component === "glyph");
  const drawer = parts.find((part) => part.component === "metadata-drawer");
  const fields = parts.filter((part) => part.key?.startsWith("field:"));
  const titleKey = titleRowKey(item.path);
  const caret = useCompose((state) => (state.editing?.key === titleKey ? state.editing.caret : null));
  // PA-28: web phone shows no identity line: its top bar names the opened item and holds a todo's completion control, and its Location sheet holds a todo's drawer, so only a rename shows the line; web desktop shows a page title and the location in the top bar. Why: ORI-95, ORI-99. Reason: a phone's top bar already names the item.
  if (!identity || (!desktop && caret === null)) return null;
  const open = drawer?.variants?.state === "open";
  return (
    <header className="page-header">
      <div
        className="page-title-row"
        {...rowAttributes(titleKey)}
        data-title=""
        data-field-open={desktop && drawer ? open : undefined}
        onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("textarea, input")) return;
          event.preventDefault();
          openIdentityLineActions(item);
        }}
      >
        {glyph && item.type === "todo" ? <TodoBox item={item} glyph={glyph} stamp={stamp(glyph)} press={() => press(glyph.action!)} /> : <FileGlyph item={item} />}
        <div className="page-title-line" {...stamp(identity)}>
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
      </div>
      {/* PA-45: web phone shows only the label of a page with a query and puts its expression, sort, group and filters in the header menu, with no filter icon (ORI-67, ORI-84). Reason: a phone's first screen is the day. */}
      {desktop && open ? <FieldBlockView item={item} away={away} nodes={fields} className={item.type === "todo" ? "properties" : "properties query-properties"} /> : null}
      {desktop && drawer ? <DrawerSeam open={open} node={drawer} onToggle={() => press(drawer.action!)} /> : null}
    </header>
  );
}

/** A file's or link's own icon beside its title, which the tree gives no glyph node. */
function FileGlyph({ item }: { item: OriItem }) {
  if (item.entryKind === "directory") return null;
  return <span className="glyph type-icon" aria-hidden="true"><Icon name={remoteFilePath(item.link?.uri ?? "") ? "cloud" : item.link ? "link" : "file"} size={20} /></span>;
}
