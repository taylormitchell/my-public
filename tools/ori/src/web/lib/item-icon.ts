import { isDirectoryItem, type OriItem } from "../../client/types";
import type { IconName } from "../components/ui/Icon";

export function itemIcon(item: OriItem): IconName {
  if (item.type === "todo") return "todo";
  if (item.type === "comment") return "comment";
  if (item.entryKind === "symlink" || item.type === "link" || item.type === "symlink") return "link";
  if (isDirectoryItem(item)) return "folder";
  return "file";
}
