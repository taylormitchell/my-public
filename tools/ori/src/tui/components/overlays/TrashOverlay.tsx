import { TextAttributes } from "@opentui/core";
import type { OriStoreState } from "../../../client/store";
import { permanentDeleteConfirmation, trashCommandLabel } from "../../../client/trash";
import { COLORS } from "../../lib/theme";

type TrashData = NonNullable<OriStoreState["trash"]>;
type TrashEntry = TrashData["entries"][number];
type TrashUnavailable = TrashData["unavailable"][number];
type TrashPreview = NonNullable<Awaited<ReturnType<OriStoreState["previewTrash"]>>>;

export function TrashOverlay({
  entries,
  unavailable,
  selectedIndex,
  selectedIds,
  preview,
  confirmingDelete,
  confirmationIndex,
  width,
  height,
}: {
  entries: TrashEntry[];
  unavailable: TrashUnavailable[];
  selectedIndex: number;
  selectedIds: string[];
  preview: { id: string; content: TrashPreview } | null;
  confirmingDelete: boolean;
  confirmationIndex: 0 | 1;
  width: number;
  height: number;
}) {
  const overlayWidth = Math.max(1, Math.min(90, width - 4));
  const overlayHeight = Math.min(24, Math.max(10, height - 4));
  const visibleCount = Math.max(1, overlayHeight - (preview ? 9 : 7));
  const startIndex = Math.max(
    0,
    Math.min(selectedIndex - visibleCount + 1, entries.length - visibleCount),
  );
  const visibleEntries = entries.slice(startIndex, startIndex + visibleCount);
  const previewText = preview
    ? preview.content.kind === "text"
      ? preview.content.text ?? ""
      : `${preview.content.kind} · ${preview.content.size} bytes`
    : "";
  const confirmations = ["Cancel", "Delete permanently"] as const;
  const confirmation = permanentDeleteConfirmation(selectedIds.length ? entries.filter((entry) => selectedIds.includes(entry.id)) : entries.slice(selectedIndex, selectedIndex + 1));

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
        content={`Trash · ${entries.length} entries`}
        style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD, height: 1 }}
      />
      {confirmingDelete ? (
        <>
          <text content={confirmation.scope} style={{ fg: COLORS.text, height: 1, wrapMode: "none", truncate: true }} />
          <text content={confirmation.warning} style={{ fg: COLORS.text, height: 1, wrapMode: "none", truncate: true }} />
          {confirmations.map((label, index) => (
            <text
              key={label}
              content={`${confirmationIndex === index ? "›" : " "} ${label}`}
              style={{
                fg: confirmationIndex === index ? COLORS.selectedText : COLORS.text,
                attributes: confirmationIndex === index ? TextAttributes.BOLD : undefined,
                height: 1,
              }}
            />
          ))}
          <text
            content="j/k choose · enter confirm · esc cancel"
            style={{ fg: COLORS.dim, height: 1 }}
          />
        </>
      ) : (
        <>
          {visibleEntries.map((entry, index) => {
            const absoluteIndex = startIndex + index;
            const focused = absoluteIndex === selectedIndex;
            const checked = selectedIds.includes(entry.id);
            return (
              <text
                key={entry.id}
                content={`${focused ? "›" : " "} ${checked ? "[x]" : "[ ]"} ${entry.originalPath} · ${trashCommandLabel(entry.command)} · ${entry.removedAt}`}
                style={{
                  fg: focused ? COLORS.selectedText : COLORS.text,
                  attributes: focused ? TextAttributes.BOLD : undefined,
                  height: 1,
                  wrapMode: "none",
                  truncate: true,
                }}
              />
            );
          })}
          {unavailable.slice(0, 2).map((entry, index) => (
            <text
              key={`${entry.trashPath}:${index}`}
              content={`! ${entry.originalPath ?? entry.trashPath} · ${entry.error}`}
              style={{ fg: COLORS.red, height: 1, wrapMode: "none", truncate: true }}
            />
          ))}
          {preview ? (
            <text
              content={`Preview · ${previewText}`}
              style={{
                fg: COLORS.dim,
                height: Math.min(4, Math.max(1, overlayHeight - visibleEntries.length - 6)),
                wrapMode: "word",
                truncate: true,
              }}
            />
          ) : null}
          <text
            content="j/k move · space select · J/K extend · enter preview · r restore · d delete · v original · esc close"
            style={{ fg: COLORS.dim, height: 1, wrapMode: "none", truncate: true }}
          />
        </>
      )}
    </box>
  );
}
