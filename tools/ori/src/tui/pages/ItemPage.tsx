import { ContentRow } from "../components/rows/ContentRow";
import { FileLineRow } from "../components/rows/FileLineRow";
import { FileLinesMoreRow } from "../components/rows/FileLinesMoreRow";
import { DraftRow } from "../components/rows/DraftRow";
import { PendingRow } from "../components/rows/PendingRow";
import { DetailFieldRow } from "../components/rows/DetailFieldRow";
import { TodoMetadataRow } from "../components/rows/TodoMetadataRow";
import { HiddenRow } from "../components/rows/HiddenRow";
import { IndexWarningRow } from "../components/rows/IndexWarningRow";
import { AddEntryRow } from "../components/rows/AddEntryRow";
import { isCommentRow, isNoticeRow, noticeText } from "../lib/types";
import { ItemRow } from "../components/rows/ItemRow";
import { DirectoryTextItemRow } from "../components/rows/DirectoryTextItemRow";
import { QueryGroupRow } from "../components/rows/QueryGroupRow";
import { TitleRow } from "../components/rows/TitleRow";
import { CommentSectionRow } from "../components/rows/CommentRows";
import type { IconTheme } from "../lib/icons";
import { rightClick } from "../lib/mouse";
import { COLORS } from "../lib/theme";
import type { OriRow } from "../lib/types";
import { useMemo, type Ref } from "react";
import type { InputRenderable } from "@opentui/core";

export function ItemPage({
  rows,
  focusedRowKey,
  selectedRowKeys,
  height,
  loading,
  error,
  iconTheme,
  onDraftInput,
  draftInputRef,
  draftFocused,
  onRowSelect,
  onRowMenu,
  emptyMessage = "Empty item",
}: {
  rows: OriRow[];
  focusedRowKey: string | null;
  selectedRowKeys: ReadonlySet<string>;
  height: number;
  loading: boolean;
  error: string | null;
  iconTheme: IconTheme;
  onDraftInput: (value: string) => void;
  draftInputRef: Ref<InputRenderable>;
  draftFocused: boolean;
  onRowSelect?: (rowKey: string) => void;
  onRowMenu?: (rowKey: string) => void;
  emptyMessage?: string | null;
}) {
  const highlighted = (key: string) => key === focusedRowKey || selectedRowKeys.has(key);
  const layout = useMemo(() => {
    const firstContentIndex = rows.findIndex((row) => !isItemHeaderRow(row));
    const headerLength = firstContentIndex === -1
      ? rows.length
      : firstContentIndex;
    const fixedRows = rows.slice(0, headerLength);
    const scrollingRows = rows.slice(headerLength);
    return {
      fixedRows,
      scrollingRows,
      scrollingIndexByKey: new Map(
        scrollingRows.map((row, index) => [row.key, index]),
      ),
    };
  }, [rows]);

  if (error && rows.length === 0) {
    return (
      <box
        style={{
          flexGrow: 1,
          padding: 0,
          paddingLeft: 2,
          backgroundColor: COLORS.background,
        }}
      >
        <text content={error} style={{ fg: COLORS.red }} />
      </box>
    );
  }
  if (loading && rows.length === 0) {
    return (
      <box
        style={{
          flexGrow: 1,
          padding: 0,
          paddingLeft: 2,
          backgroundColor: COLORS.background,
        }}
      >
        <text content="Reading filesystem…" style={{ fg: COLORS.dim }} />
      </box>
    );
  }
  if (rows.length === 0 && emptyMessage !== null) {
    return (
      <box
        style={{
          flexGrow: 1,
          padding: 0,
          paddingLeft: 2,
          backgroundColor: COLORS.background,
        }}
      >
        <text content={emptyMessage} style={{ fg: COLORS.dimmer }} />
      </box>
    );
  }

  const selectedIndex = Math.max(
    0,
    focusedRowKey === null
      ? -1
      : layout.scrollingIndexByKey.get(focusedRowKey) ?? -1,
  );
  const windowHeight = Math.max(0, height - layout.fixedRows.length);
  const maxStart = Math.max(0, layout.scrollingRows.length - windowHeight);
  const start = Math.max(
    0,
    Math.min(maxStart, selectedIndex - Math.floor(windowHeight / 3)),
  );
  const visibleRows = layout.scrollingRows.slice(start, start + windowHeight);
  const sections = [
    { key: "header", rows: layout.fixedRows, padded: false },
    { key: "content", rows: visibleRows, padded: true },
  ];
  const renderRow = (row: OriRow) => {
        if (row.kind === "opened-item") return null;
        if (row.kind === "title") {
          return (
            <TitleRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              iconTheme={iconTheme}
              onSelect={onRowSelect ? () => onRowSelect(row.key) : undefined}
            />
          );
        }
        if (row.kind === "todo-metadata") {
          return (
            <TodoMetadataRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              onSelect={
                onRowSelect ? () => onRowSelect(row.key) : undefined
              }
            />
          );
        }
        if (row.kind === "item" && row.commentsOf === undefined) {
          return (
            <ItemRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              iconTheme={iconTheme}
              onSelect={onRowSelect}
            />
          );
        }
        if (row.kind === "draft") {
          return (
            <DraftRow
              key={row.key}
              row={row}
              onInput={onDraftInput}
              inputRef={draftInputRef}
              focused={draftFocused}
              iconTheme={iconTheme}
            />
          );
        }
        if (row.kind === "pending") {
          return (
            <PendingRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              iconTheme={iconTheme}
              onSelect={onRowSelect ? () => onRowSelect(row.key) : undefined}
            />
          );
        }
        if (row.kind === "file-line") {
          return (
            <FileLineRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              onSelect={
                onRowSelect ? () => onRowSelect(row.key) : undefined
              }
            />
          );
        }
        if (row.kind === "file-lines-more") {
          return (
            <FileLinesMoreRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              onSelect={
                onRowSelect ? () => onRowSelect(row.key) : undefined
              }
            />
          );
        }
        if (row.kind === "detail-field") {
          return (
            <DetailFieldRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              onSelect={
                onRowSelect ? () => onRowSelect(row.key) : undefined
              }
            />
          );
        }
        if (row.kind === "filtered") {
          return (
            <HiddenRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              onSelect={
                onRowSelect ? () => onRowSelect(row.key) : undefined
              }
            />
          );
        }
        if (row.kind === "index-warning") {
          return (
            <IndexWarningRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              onSelect={onRowSelect ? () => onRowSelect(row.key) : undefined}
            />
          );
        }
        if (row.kind === "comments-heading" || row.kind === "comment-add" || row.kind === "comments-older" || isCommentRow(row) || row.kind === "comment-field") {
          return (
            <CommentSectionRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              onSelect={onRowSelect ? () => onRowSelect(row.key) : undefined}
            />
          );
        }
        if (row.kind === "ghost") {
          return (
            <AddEntryRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              onSelect={onRowSelect ? () => onRowSelect(row.key) : undefined}
            />
          );
        }
        if (row.kind === "group") {
          return <QueryGroupRow key={row.key} row={row} focused={row.key === focusedRowKey} />;
        }
        if (row.kind === "text-item") {
          return (
            <DirectoryTextItemRow
              key={row.key}
              row={row}
              selected={highlighted(row.key)}
              focused={row.key === focusedRowKey}
              iconTheme={iconTheme}
              onSelect={
                onRowSelect ? () => onRowSelect(row.key) : undefined
              }
            />
          );
        }
        if (row.kind !== "content" && !isNoticeRow(row)) return null;
        return (
          <ContentRow
            key={row.key}
            row={row.kind === "content" ? row : { kind: "content", key: row.key, depth: row.depth, rails: row.rails, ...noticeText(row) }}
            iconTheme={iconTheme}
            focused={row.key === focusedRowKey}
          />
        );
  };
  return (
    <box
      style={{
        flexGrow: 1,
        padding: 0,
        paddingLeft: 0,
        paddingRight: 0,
        width: "100%",
        flexDirection: "column",
        backgroundColor: COLORS.background,
      }}
    >
      {sections.map((section) => (
        <box
          key={section.key}
          style={{
            width: "100%",
            flexDirection: "column",
            flexGrow: section.padded ? 1 : 0,
            paddingLeft: section.padded ? 1 : 0,
            backgroundColor: COLORS.background,
          }}
        >
          {section.rows.map((row) => row.kind === "opened-item" ? null : (
            <box
              key={row.key}
              onMouseUp={onRowMenu ? rightClick(() => onRowMenu(row.key)) : undefined}
              style={{ width: "100%", flexDirection: "column", flexShrink: 0 }}
            >
              {renderRow(row)}
            </box>
          ))}
        </box>
      ))}
    </box>
  );
}

function isItemHeaderRow(row: OriRow): boolean {
  return (
    row.kind === "title" ||
    row.kind === "index-warning" ||
    row.kind === "todo-metadata" ||
    row.kind === "detail-field" ||
    (row.kind === "draft" &&
      (row.identityRow?.kind === "title" || row.fieldLabel !== undefined))
  );
}
