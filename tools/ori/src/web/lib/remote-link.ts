import { create } from "zustand";
import type { SheetAction } from "./sheet";

/** The open link to a remote file, shown as that file; Edit link… in the page menu opens its text. */
export const useRemoteLink = create<{ path: string | null; edit: () => void }>(() => ({ path: null, edit: () => {} }));

/** The menu row that edits the link text of `item`'s page. */
export function remoteLinkActions(item: { path: string }): SheetAction[] {
  const { path, edit } = useRemoteLink.getState();
  return path === item.path ? [{ label: "Edit link…", icon: "edit", revalidate: false, run: edit }] : [];
}
