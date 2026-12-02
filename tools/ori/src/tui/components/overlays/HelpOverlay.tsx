import { TextAttributes } from "@opentui/core";
import { commandHelp, tuiKeyLabel } from "../../../client/commands";
import { COLORS } from "../../lib/theme";

const ROWS = commandHelp("tui").flatMap(({ group, keys, label }, index, entries) => [
  ...(entries[index - 1]?.group === group ? [] : [{ group }]),
  { keys: keys.map(tuiKeyLabel).join(" / "), label },
]);

/** How far the help can scroll in an overlay this tall. */
export function maxHelpOffset(height: number): number {
  return Math.max(0, ROWS.length - helpRows(height));
}

function helpRows(height: number): number {
  return Math.max(10, height - 4) - 4;
}

export function HelpOverlay({
  width,
  height,
  offset,
}: {
  width: number;
  height: number;
  offset: number;
}) {
  const overlayWidth = Math.min(92, Math.max(44, width - 8));
  const overlayHeight = Math.max(10, height - 4);
  return (
    <box
      style={{
        position: "absolute",
        top: 2,
        left: Math.max(2, Math.floor((width - overlayWidth) / 2)),
        width: overlayWidth,
        height: overlayHeight,
        zIndex: 50,
        border: true,
        borderStyle: "single",
        borderColor: COLORS.border,
        backgroundColor: COLORS.overlay,
        padding: 1,
        flexDirection: "column",
      }}
    >
      <text
        content="Ori keyspace"
        style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD }}
      />
      <text
        content="j/k scroll · ? or esc close"
        style={{ fg: COLORS.dim }}
      />
      {ROWS.slice(offset, offset + helpRows(height)).map((row) => "group" in row
        ? <text key={row.group} content={row.group} style={{ fg: COLORS.dim, height: 1 }} />
        : (
          <box key={row.keys} style={{ height: 1, width: "100%", flexDirection: "row" }}>
            <text content={row.keys.padEnd(28)} style={{ fg: COLORS.amber, flexShrink: 0 }} />
            <text content={row.label} style={{ fg: COLORS.text, height: 1, truncate: true, wrapMode: "none" }} />
          </box>
        ))}
    </box>
  );
}
