import { TextAttributes, type InputRenderable } from "@opentui/core";
import type { Ref } from "react";
import { statusIcon } from "../../../shared/todo";
import { itemGlyph, type IconTheme } from "../../lib/icons";
import { itemIconPrefix } from "./ItemRow";
import { COLORS } from "../../lib/theme";
import {
  fileLineIndentWidth,
  fileLinePrefix,
  rowPrefix,
} from "../../lib/row-prefix";
import { textInputStyle } from "../../lib/text-input";
import type { DraftRow as DraftRowModel } from "../../lib/types";

export function DraftRow({
  row,
  onInput,
  inputRef,
  focused,
  iconTheme,
}: {
  row: DraftRowModel;
  onInput: (value: string) => void;
  inputRef: Ref<InputRenderable>;
  focused: boolean;
  iconTheme: IconTheme;
}) {
  if (row.identityRow?.kind === "title") {
    return (
      <box
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: COLORS.selected,
          paddingLeft: 1,
          paddingRight: 1,
        }}
      >
        <text
          content={`${itemGlyph(row.identityRow.item, iconTheme)} `}
          style={{ fg: COLORS.selectedText, width: 2, flexShrink: 0 }}
        />
        <input
          ref={inputRef}
          focused={focused}
          value={row.value}
          onInput={onInput}
          placeholder="rename"
          placeholderColor={COLORS.dim}
          style={textInputStyle(COLORS.selected, COLORS.selectedText)}
        />
      </box>
    );
  }
  if (row.identityRow?.kind === "item") {
    const iconPrefix = itemIconPrefix(row.identityRow, iconTheme);
    return (
      <box
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: COLORS.selected,
          paddingLeft: 0,
          paddingRight: 1,
        }}
      >
        <text
          content={rowPrefix(row.identityRow.depth, row.identityRow.rails)}
          style={{
            fg: COLORS.border,
            width: 1 + row.identityRow.depth * 2,
            flexShrink: 0,
          }}
        />
        <text
          content={iconPrefix}
          style={{
            fg: COLORS.selectedText,
            width: iconPrefix.length,
            flexShrink: 0,
          }}
        />
        <input
          ref={inputRef}
          focused={focused}
          value={row.value}
          onInput={onInput}
          placeholder="rename"
          placeholderColor={COLORS.dim}
          style={textInputStyle(COLORS.selected, COLORS.selectedText)}
        />
      </box>
    );
  }
  if (row.mode === "file-line") {
    const lineNumberWidth = row.lineNumberWidth ?? 1;
    return (
      <box
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: COLORS.background,
          paddingLeft: 0,
          paddingRight: 0,
        }}
      >
        <text
          content={fileLinePrefix(row.depth, row.rails)}
          style={{
            fg: COLORS.border,
            width: fileLineIndentWidth(row.depth),
            flexShrink: 0,
          }}
        />
        <box
          style={{
            width: lineNumberWidth + 2,
            backgroundColor: COLORS.fileGutter,
            flexShrink: 0,
          }}
        >
          <text
            content={` ${String((row.lineIndex ?? 0) + 1).padStart(lineNumberWidth, " ")} `}
            style={{ fg: COLORS.selectedText, width: lineNumberWidth + 2 }}
          />
        </box>
        <box
          style={{
            flexGrow: 1,
            flexDirection: "row",
            backgroundColor: COLORS.selected,
            paddingRight: 1,
          }}
        >
          <input
            ref={inputRef}
            focused={focused}
            value={row.value}
            onInput={onInput}
            style={textInputStyle(COLORS.selected, COLORS.selectedText)}
          />
        </box>
      </box>
    );
  }
  if (row.itemType === "text") {
    return (
      <box
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: COLORS.selected,
          paddingLeft: 0,
          paddingRight: 1,
        }}
      >
        <text
          content={rowPrefix(row.depth, row.rails)}
          style={{
            fg: COLORS.selectedText,
            width: 1 + row.depth * 2,
            flexShrink: 0,
          }}
        />
        {row.fieldLabel ? (
          <text
            content={`${row.fieldLabel} `}
            style={{
              fg: COLORS.selectedText,
              attributes: TextAttributes.BOLD,
            }}
          />
        ) : null}
        <input
          ref={inputRef}
          focused={focused}
          value={row.value}
          onInput={onInput}
          style={textInputStyle(COLORS.selected, COLORS.selectedText)}
        />
      </box>
    );
  }
  const placeholder = draftPlaceholder(row.mode, row.fieldLabel);
  return (
    <box
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: COLORS.selected,
        paddingLeft: 0,
        paddingRight: 1,
      }}
    >
      <text
        content={rowPrefix(row.depth, row.rails)}
        style={{
          fg: COLORS.selectedText,
          width: 1 + row.depth * 2,
          flexShrink: 0,
        }}
      />
      <text
        content={draftItemPrefix(row.itemType)}
        style={{
          fg: COLORS.selectedText,
          width: 4,
          flexShrink: 0,
        }}
      />
      <input
        ref={inputRef}
        focused={focused}
        value={row.value}
        onInput={onInput}
        placeholder={placeholder}
        placeholderColor={COLORS.dim}
        style={textInputStyle(COLORS.selected, COLORS.selectedText)}
      />
    </box>
  );
}

export function draftItemPrefix(itemType: DraftRowModel["itemType"]): string {
  return itemType === "todo" ? `${statusIcon("ready")} ` : "+ ";
}

export function draftPlaceholder(
  mode: DraftRowModel["mode"],
  fieldLabel?: string,
): string {
  return fieldLabel ?? (mode === "rename" ? "rename" : "");
}
