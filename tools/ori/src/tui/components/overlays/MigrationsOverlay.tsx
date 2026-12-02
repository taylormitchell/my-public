import type { OriStoreState } from "../../../client/store";
import { COLORS } from "../../lib/theme";
import { leftClick } from "../../lib/mouse";

export function MigrationsOverlay({ state, width }: { state: Pick<OriStoreState, "migrations" | "migrationRunning" | "runMigrations">; width: number }) {
  return <box style={{ position: "absolute", top: 2, left: 2, width: Math.max(1, width - 4), zIndex: 90, border: true, backgroundColor: COLORS.overlay, padding: 1, flexDirection: "column" }}>
    <text content="Workspace migrations" style={{ fg: COLORS.bright }} />
    {state.migrations?.pending.map((step) => <text key={step.version} content={`${step.name}: ${step.description}${step.affected === null ? "" : ` (${step.affected} affected)`}`} style={{ fg: COLORS.text }} />)}
    {!state.migrations?.pending.length ? <text content="Workspace is up to date." /> : null}
    <text content={state.migrationRunning ? "Running migrations…" : "[r] Run     [esc] Not now"} onMouseUp={leftClick(() => void state.runMigrations())} style={{ fg: COLORS.amber }} />
  </box>;
}
