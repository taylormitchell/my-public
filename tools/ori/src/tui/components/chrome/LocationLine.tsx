import { TextAttributes, type InputRenderable } from "@opentui/core";
import type { Ref } from "react";
import type { DirectoryZoom, RouteLevel } from "../../../client/types";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import { textInputStyle } from "../../lib/text-input";

export function LocationLine({
  selected,
  focused,
  editValue,
  onEditInput,
  inputRef,
  onSelect,
  basePath,
  routeLevels = [],
  zoomScopes = [],
  width,
}: {
  selected: boolean;
  focused: boolean;
  editValue?: string;
  onEditInput: (value: string) => void;
  inputRef: Ref<InputRenderable>;
  onSelect?: () => void;
  basePath?: string;
  routeLevels?: readonly RouteLevel[];
  zoomScopes?: readonly DirectoryZoom[];
  width: number;
}) {
  const path = fitRoute(
    basePath ?? "",
    routeLevels,
    zoomScopes,
    Math.max(1, width - 2),
  );
  const background = selected ? COLORS.selected : COLORS.itemHeader;
  return (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: background,
        paddingLeft: 1,
        paddingRight: 1,
      }}
    >
      {editValue === undefined ? (
        <text
          content={path}
          style={{
            fg: selected
              ? COLORS.selectedText
              : COLORS.dim,
            flexShrink: 1,
            minWidth: 0,
            truncate: true,
            wrapMode: "none",
            attributes: focused ? TextAttributes.BOLD : undefined,
          }}
        />
      ) : (
        <input
          ref={inputRef}
          focused
          value={editValue}
          onInput={onEditInput}
          style={textInputStyle(
            background,
            selected ? COLORS.selectedText : COLORS.text,
          )}
        />
      )}
    </box>
  );
}

export function fitRoute(
  basePath: string,
  levels: readonly RouteLevel[],
  zoomScopes: readonly DirectoryZoom[],
  width: number,
): string {
  const labels = levels.map((level) => level.label);
  const headingsAt = (path: string) => zoomScopes
    .filter((scope) => scope.directoryPath === path)
    .map((scope) => ` # ${scope.text}`)
    .join("");
  const render = () =>
    basePath + headingsAt("") + levels.map((level, index) =>
      `${level.crossedSymlink ? " > " : "/"}${labels[index]}${headingsAt(level.path)}`,
    ).join("");
  while (render().length > width) {
    const ordinary = levels.findIndex((level, index) =>
      !level.crossedSymlink &&
      !levels[index + 1]?.crossedSymlink &&
      labels[index] !== "…" &&
      index < labels.length - 1,
    );
    const branch = levels.findIndex((level, index) =>
      level.crossedSymlink && labels[index] !== "…" && index < labels.length - 1,
    );
    const index = ordinary >= 0 ? ordinary : branch;
    if (index < 0) break;
    labels[index] = "…";
  }
  if (render().length > width && labels.length) {
    const last = labels.length - 1;
    const leaf = labels[last]!;
    const lastCrossing = levels.findLastIndex((level) => level.crossedSymlink);
    const crossingCount = levels.filter((level) => level.crossedSymlink).length;
    const finalBranch = lastCrossing >= 0
      ? levels.slice(lastCrossing).map((level) => level.label).join("/")
      : `…/${leaf}`;
    const branches = lastCrossing >= 0 && lastCrossing < last
      ? [finalBranch, `…/${leaf}`]
      : [finalBranch];
    for (const branch of branches) {
      for (let count = crossingCount; count >= 0; count--) {
        const prefix = count > 0
          ? `${Array.from({ length: count }, () => "…").join(" > ")} > `
          : "";
        const candidate = `${prefix}${branch}`;
        if (candidate.length <= width) return candidate;
      }
    }
    if (leaf.length <= width) return leaf;
    return width <= 1 ? "…" : `…${leaf.slice(-(width - 1))}`;
  }
  return render();
}
