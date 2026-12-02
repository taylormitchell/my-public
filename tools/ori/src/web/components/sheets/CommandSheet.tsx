import { useState } from "react";
import { useOriStore } from "../../../client/store";
import { parentItemPath } from "../../../client/types";
import { actionKeys, globalCommands, createAndOpenQuery } from "../../lib/commands";
import { useDesktop } from "../../lib/desktop";
import { itemLabel } from "../../lib/item";
import { runRowAction } from "../../lib/actions";
import { recordCommandUse } from "../../../client/command-usage";
import type { LayerCount } from "../../../client/disclosure";
import { pageRow } from "../../lib/row-actions";
import { flattenActions, lastInputWasKeyboard, menuCommands, useSheet, type Menu, type PaletteTargets } from "../../lib/sheet";
import { openPath, useLocation } from "../../lib/location";
import { readRecent, recordRecent } from "../../lib/recent";
import { Icon } from "../ui/Icon";
import { SearchPanel } from "../ui/SearchPanel";
import { ItemShape } from "../ui/ItemShape";
import { CommandRow, CommandSection, type Command } from "./CommandRows";
import { rankItems, useItemSearch } from "./search";

type TargetSection = { id: string; title: string; commands: Command[] };

function targetCommands(menu: Menu): Command[] {
  return menuCommands(menu).map((action) => ({
    ...action,
    keys: action.keys ?? (menu.rowKeys ? actionKeys(action.id) : undefined),
  }));
}

function ellipsize(text: string): string {
  return text.length > 36 ? `${text.slice(0, 35)}…` : text;
}

export function CommandSheet({ targets }: { targets?: PaletteTargets }) {
  const close = useSheet((state) => state.close);
  const desktop = useDesktop();
  const [query, setQuery] = useState("");
  const trash = useLocation((state) => state.view === "trash");
  const found = useItemSearch(query);
  const config = useOriStore((state) => state.config);
  const currentPath = useOriStore((state) => state.currentPath);
  const items = rankItems(trash ? [] : found, query, currentPath, config?.workspaceRoot);
  useOriStore((state) => state.showHidden);
  const commands: Command[] = flattenActions(globalCommands(targets?.insertion));
  const normalized = query.trim().toLowerCase();
  const typed = trash ? null : typedCommand(query);
  const matchingCommands = commands.filter((command) => `${command.label} ${command.aliases ?? ""}`.toLowerCase().includes(normalized));
  const leading = matchingCommands.filter((command) => normalized && commandRank(command.label, normalized) < 3)
    .sort((a, b) => commandRank(a.label, normalized) - commandRank(b.label, normalized));
  const trailing = matchingCommands.filter((command) => !leading.includes(command));
  const recent = normalized || trash ? [] : readRecent().filter((entry) => entry.path !== currentPath);
  const favouritePaths = useOriStore((state) => state.config?.favourites);
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const favourites = (favouritePaths ?? []).flatMap((path) => itemsByPath[path] ?? []).filter((item) => item.type !== "error");
  const [sections] = useState<TargetSection[]>(() => {
    const row = targets?.row;
    const rowSection = row ? [{
      id: "row",
      title: row.source === "selection" ? row.menu.title : `Actions on "${ellipsize(row.menu.title)}"`,
      commands: targetCommands(row.menu),
    }] : [];
    const pageSection = targets?.page?.own ? [{ id: "page", title: `Page: ${ellipsize(targets.page.title)}`, commands: targetCommands({ ...targets.page, actions: targets.page.own }) }] : [];
    return [...rowSection, ...pageSection];
  });
  const matchingSections = sections.filter((section) => normalized || section.id === "row" || !targets?.row).map((section) => ({
    ...section,
    commands: section.commands
      .filter((command) => !normalized || `${command.label} ${command.aliases ?? ""}`.toLowerCase().includes(normalized) || command.leaf?.toLowerCase().includes(normalized))
      .sort((a, b) => (normalized ? targetRank(a, normalized) - targetRank(b, normalized) : 0)),
  })).filter((section) => section.commands.length > 0);
  const rowFirst = Boolean(normalized) || targets?.row?.source !== "cursor" && targets?.row?.source !== "identity-line";
  // A touch has no row cursor, even with focus back on a row, so an empty search opens on where you have been.
  const [typedOpen] = useState(lastInputWasKeyboard);
  const listsCommands = desktop || typedOpen || Boolean(normalized);
  const run = (command: Command) => {
    close();
    void command.run({ surface: "web.command-search", submenu: submenuOf(command) });
  };
  const sectionRows = (list: typeof matchingSections) => list.map((section) => (
    <CommandSection key={section.id} title={section.title} commands={section.commands} rowKey={(_, index) => `${section.id}:${index}`} onRun={run} />
  ));
  const commandRow = (command: Command) => <CommandRow key={command.label} command={command} onRun={run} />;

  const leadingCommands = leading.length > 0 ? (
    <>
      <p className="search-panel-section">Commands</p>
      {leading.map((command) => commandRow(command))}
    </>
  ) : null;
  const exact = (label: string) => label.toLowerCase().replace(/…$/, "") === normalized;
  const commandsFirst = leading.some((command) => exact(command.label))
    && !matchingSections.some((section) => section.commands.some((command) => exact(command.leaf ?? command.label)));

  const openRecent = (path: string) => {
    close();
    recordRecent(currentPath);
    void openPath(path);
    recordCommandUse({ command: "item.open", surface: "web.command-search", target: "recent" });
  };

  // A phone opened by touch starts, nearest the thumb last, on the favourites, this page's first commands and a strip of recent pages (ORI-177).
  if (!desktop && !typedOpen && !normalized && !trash) {
    const pageSection = matchingSections.find((section) => section.id === "page");
    return (
      <SearchPanel component="command-bar more-commands" label="Search" placeholder="Search items and commands" query={query} onQuery={setQuery} onClose={close} bottom>
        {favourites.length > 0 ? <p className="search-panel-section">Favourites</p> : null}
        {favourites.map((item) => (
          <button key={item.path} type="button" className="result" onClick={() => openRecent(item.path)}>
            <ItemShape item={item} />
            <span className="result-title">{itemLabel(item, config?.workspaceRoot)}</span>
            <span className="result-path">/{parentItemPath(item.path)}</span>
          </button>
        ))}
        {pageSection ? sectionRows([{ ...pageSection, commands: pageSection.commands.slice(0, 3) }]) : null}
        {recent.length > 0 ? <p className="search-panel-section">Recent</p> : null}
        {recent.length > 0 ? (
          <div className="recent-strip">
            {recent.map((entry) => (
              <button key={entry.path} type="button" className="result recent-chip" onClick={() => openRecent(entry.path)}>
                <Icon name={entry.icon} size={15} />
                <span className="result-title">{entry.label}</span>
              </button>
            ))}
          </div>
        ) : null}
        {favourites.length === 0 && !pageSection && recent.length === 0 ? <p className="search-panel-empty">Type to find items and commands</p> : null}
      </SearchPanel>
    );
  }

  return (
    <SearchPanel component="command-bar more-commands" label="Search" placeholder="Search items and commands" query={query} onQuery={setQuery} onClose={close} bottom>
      {typed ? commandRow(typed) : null}
      {commandsFirst ? leadingCommands : null}
      {rowFirst ? sectionRows(matchingSections.filter((section) => section.id === "row")) : null}
      {normalized ? sectionRows(matchingSections.filter((section) => section.id === "page")) : null}
      {commandsFirst ? null : leadingCommands}
      {recent.length > 0 ? <p className="search-panel-section">Recent</p> : null}
      {recent.map((entry) => (
        <button
          key={entry.path}
          type="button"
          className="result"
          onClick={() => openRecent(entry.path)}
        >
          <Icon name={entry.icon} size={16} />
          <span className="result-title">{entry.label}</span>
          <span className="result-path">/{parentItemPath(entry.path)}</span>
        </button>
      ))}
      {normalized && items.length > 0 ? <p className="search-panel-section">Items</p> : null}
      {normalized
        ? items.map((item) => (
            <button
              key={item.path}
              type="button"
              className="result"
              onClick={() => {
                close();
                recordRecent(currentPath);
                void runRowAction("item.open", [pageRow(item)], {}, { surface: "web.command-search", target: "search-result" });
              }}
            >
              <ItemShape item={item} />
              <span className="result-title">{itemLabel(item, config?.workspaceRoot)}</span>
              <span className="result-path">/{parentItemPath(item.path)}</span>
            </button>
          ))
        : null}
      {!normalized && !rowFirst && listsCommands ? sectionRows(matchingSections.filter((section) => section.id === "row")) : null}
      {!normalized && listsCommands ? sectionRows(matchingSections.filter((section) => section.id === "page")) : null}
      {trailing.length > 0 && listsCommands ? <p className="search-panel-section">{leading.length > 0 ? "More commands" : "Commands"}</p> : null}
      {listsCommands ? trailing.map((command) => commandRow(command)) : null}
      {!listsCommands && recent.length === 0 ? <p className="search-panel-empty">Type to find items and commands</p> : null}
      {normalized && items.length === 0 && matchingCommands.length === 0 && matchingSections.length === 0 && !typed ? (
        <p className="search-panel-empty">No matches</p>
      ) : null}
    </SearchPanel>
  );
}

/** 0 for an exact label match, 1 for a prefix, 2 for a word prefix, 3 otherwise. */
function commandRank(label: string, query: string): number {
  const text = label.toLowerCase();
  if (text === query) return 0;
  if (text.startsWith(query)) return 1;
  return text.includes(` ${query}`) ? 2 : 3;
}

function targetRank(command: Command, query: string): number {
  return Math.min(commandRank(command.label, query), command.leaf ? commandRank(command.leaf, query) : 3);
}

/** The path of submenus a flattened command sat in, such as "Copy as" for "Copy as: Markdown". */
function submenuOf(command: Command): string | undefined {
  if (!command.leaf || command.label === command.leaf || !command.label.endsWith(command.leaf)) return undefined;
  return command.label.slice(0, -command.leaf.length).replace(/:\s*$/, "").replace(/: /g, " › ") || undefined;
}

/** Typed commands are counted by kind, never by what was typed. */
function typedCommand(text: string): Command | null {
  const input = text.trim();
  const counted = (kind: string) => recordCommandUse({ command: `typed: ${kind}`, surface: "web.command-search" });
  const query = /^query\s+(.+)$/i.exec(input);
  if (query) return { label: "Create untitled query", run: async () => {
    counted("query");
    await createAndOpenQuery("Untitled query", query[1]!);
  } };
  const create = /^create query\s+(.+?)\s*\|\s*(.+)$/i.exec(input);
  if (create) return { label: `Create query ${create[1]} | ${create[2]}`, run: async () => {
    counted("create query");
    await createAndOpenQuery(create[1]!.trim(), create[2]!.trim());
  } };
  const save = /^save query\s+(.+)$/i.exec(input);
  if (save) return { label: `Save query ${save[1]}`, run: () => {
    counted("save query");
    useSheet.getState().open({ kind: "save-query", title: save[1]!.trim() });
  } };
  const layers = /^expand\s+([1-9])$/i.exec(input);
  if (layers) return { label: `Show ${layers[1]} layers`, run: (origin) => runRowAction(`view.expand-to-layers.${Number(layers[1]) as LayerCount}`, [], {}, origin) };
  return null;
}
