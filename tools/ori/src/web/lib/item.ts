import { displayTitle, isSessionTarget, type OriItem, type OriQuery } from "../../client/types";
import { store } from "./api";
import { isCommentPath } from "../../client/comments";
import { remoteLinkName } from "../../shared/remote-file";
import type { TextItemRow, ItemRow } from "../../client/rows";

/** An item's display name; the workspace root is named after its directory. */
export function itemLabel(item: OriItem, workspaceRoot: string | undefined): string {
  if (item.path === "") return workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace";
  return displayTitle(item);
}

/** The editable form of an item's name: its title, or its file name; a link to a Dropbox file goes by the file's name. */
export function renameValue(item: OriItem): string {
  return item.title ?? remoteLinkName(item.name, item.link?.uri);
}

/** Web pages open in a new tab; app links such as `opencode://` go to the app that handles them. */
export function openExternalUri(uri: string): void {
  if (/^https?:\/\//i.test(uri)) {
    window.open(uri, "_blank", "noopener");
    return;
  }
  const link = document.createElement("a");
  link.href = uri;
  link.click();
}

/** Whether opening the item leaves Ori: a session link, or a link entry to a web page. */
export function linksAway(item: OriItem): boolean {
  return isSessionTarget(item.link?.target) || (item.type === "link" && /^https?:\/\//.test(item.link?.uri ?? ""));
}

/** Opens a session in the OpenCode app. */
export function openSession(link: NonNullable<OriItem["link"]>): void {
  openExternalUri(link.uri);
}

/** Opens what a link-away item points at, as Open does. */
export function openAway(item: OriItem): void {
  if (!item.link) return;
  if (isSessionTarget(item.link.target)) openSession(item.link);
  else openExternalUri(item.link.uri);
}

/** Whether Open does anything for a row: every item but an error, and headings. */
export function canOpenRow(row: ItemRow | TextItemRow): boolean {
  return row.kind === "text-item" || row.item.type !== "error";
}

/** Whether Rename is offered for a row, in its menu and by clicking its title on desktop. */
export function canRenameRow(row: ItemRow): boolean {
  return row.item.type !== "error" && row.item.type !== "comment";
}

/** A link entry holding a comment's address, which shows as a comment row (COM-13). */
export function isCommentLink(item: OriItem): boolean {
  const target = item.link?.target;
  return target?.kind === "ori-heading" && isCommentPath(target.entryPath);
}
