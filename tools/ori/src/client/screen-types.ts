// Generated from core/ori-view/src/screen.rs: `UPDATE_SCREEN_TYPES=1 cargo test -p ori-view screen` in core rewrites it, and the same test fails when it is out of date.
import type { Chip } from "./rows";

export type Component =
  | "page"
  | "identity-line"
  | "glyph"
  | "field"
  | "metadata-drawer"
  | "contents"
  | "item"
  | "gutter"
  | "add-control"
  | "drag-handle"
  | "label"
  | "fold"
  | "chip"
  | "open-control"
  | "disclosure"
  | "group-heading"
  | "filtered-row"
  | "ghost-row"
  | "preview"
  | "comments";

export type Part =
  | "detail"
  | "field-value"
  | "show-more"
  | "comment-add"
  | "comment"
  | "comment-glyph"
  | "comment-title"
  | "comment-tag"
  | "comment-about"
  | "comment-byline"
  | "comment-open"
  | "content"
  | "tile-body"
  | "failure";

export type Action =
  | { kind: "complete-todo"; path: string; verb: "todo.toggle" }
  | { kind: "open-item"; path: string; verb: "item.open" }
  | { kind: "expand"; key: string; verb: "toggle" }
  | { kind: "fold-section"; key: string; verb: "toggle" }
  | { kind: "zoom-section"; key: string; verb: "view.zoom-in" }
  | { kind: "collapse-group"; key: string; verb: "toggle" }
  | { kind: "reveal-filtered"; collection: string; verb: "toggle" }
  | { kind: "toggle-comments"; path: string; verb: "toggle" }
  | { kind: "toggle-metadata"; path: string; place: "page" | "inline"; verb: "toggle" }
  | { kind: "insert-below"; key: string; verb: "create" }
  | { kind: "add-field-beside"; key: string; verb: "create" }
  | { kind: "add-inside"; key: string; verb: "create" }
  | { kind: "add-comment"; path: string; verb: "create" }
  | { kind: "show-more-lines"; key: string; verb: "toggle" }
  | { kind: "row-menu"; key: string; verb: "menu" }
  | { kind: "field-menu"; key: string; verb: "menu" }
  | { kind: "status-menu"; key: string; verb: "menu" }
  | { kind: "edit-text"; key: string; verb: "edit" }
  | { kind: "edit-field"; key: string; name: string; verb: "edit" }
  | { kind: "rename"; key: string; verb: "rename" }
  | { kind: "open-chip"; key: string; index: number; verb: "open" }
  | { kind: "open-location"; path: string; verb: "open" }
  | { kind: "retry-create"; id: string; verb: "retry" };

/** One region or part of a page's screen (`View.screen`): `children` in the order a client draws them. A row a draft became has the draft's `id`, which a client draws it under. An item or text row's node has an `fp`, and arrives as only its `key` and `fp` when the request's `known` listed it. */
export type Node = {
  component?: Component;
  part?: Part;
  variants?: Record<string, string>;
  action?: Action;
  key?: string;
  id?: string;
  fp?: number;
  reveal?: "hover";
  text?: string;
  chip?: Chip;
  level?: number;
  label?: string;
  count?: number;
  collapsed?: true;
  revealed?: true;
  line?: string;
  children?: Node[];
};
