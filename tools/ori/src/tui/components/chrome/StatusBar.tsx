import { COLORS } from "../../lib/theme";
import { textInputStyle } from "../../lib/text-input";

export function StatusBar({
  status,
  selectionCount,
  filter,
  historyNotice,
  historyHint,
  searchQuery,
  onSearchInput,
}: {
  status: string;
  selectionCount: number;
  /** The workspace filter expression when it differs from the default. */
  filter: string;
  historyNotice: string | null;
  historyHint: string | null;
  searchQuery?: string;
  onSearchInput(value: string): void;
}) {
  return (
    <box
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: COLORS.header,
        paddingLeft: 1,
        paddingRight: 1,
      }}
    >
      {searchQuery === undefined ? (
        <>
          <text
            content={`${selectionCount > 1 ? `${selectionCount} selected · ` : ""}${historyNotice ?? status}${historyHint ? ` · ${historyHint}` : ""}`}
            style={{ fg: historyNotice ? COLORS.red : COLORS.dim, flexGrow: 1, wrapMode: "none", truncate: true }}
          />
          {filter ? (
            <text
              content={`filter: ${filter}`}
              style={{
                fg: COLORS.dimmer,
                flexShrink: 1,
                maxWidth: "40%",
                marginLeft: 2,
                wrapMode: "none",
                truncate: true,
              }}
            />
          ) : null}
        </>
      ) : (
        <>
          <text content="/" style={{ fg: COLORS.amber, width: 1 }} />
          <input
            focused
            value={searchQuery}
            onInput={onSearchInput}
            style={textInputStyle(COLORS.header)}
          />
        </>
      )}
    </box>
  );
}
