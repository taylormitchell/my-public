import { useDesktop } from "../../lib/desktop";
import { Icon, type IconName } from "./Icon";

export type ToolbarAction = { label: string; icon: IconName; destructive?: boolean; disabled?: boolean; compact?: boolean; run(): void };

/** Rises from the bottom while rows are selected; on desktop a floating pill. */
export function SelectionToolbar({ count, label, onDone, actions }: { count: number; label: string; onDone(): void; actions: ToolbarAction[] }) {
  const desktop = useDesktop();
  if (desktop) {
    return (
      <div className="selection-pill" data-component="selection-pill" role="toolbar" aria-label={label}>
        <span className="selection-pill-count" aria-live="polite">{count} selected</span>
        <span className="selection-pill-divider" aria-hidden="true" />
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={action.destructive ? "destructive" : undefined}
            disabled={action.disabled}
            aria-label={action.compact ? action.label : undefined}
            title={action.compact ? action.label : undefined}
            onClick={action.run}
          >
            <Icon name={action.icon} size={16} />
            {action.compact ? null : <span>{action.label}</span>}
          </button>
        ))}
        <span className="selection-pill-divider" aria-hidden="true" />
        <button type="button" aria-label="Done" title="Clear selection (Escape)" onClick={onDone}>
          <Icon name="close" size={16} />
        </button>
      </div>
    );
  }
  return (
    <div className="selection-toolbar" role="toolbar" aria-label={label}>
      <div className="selection-toolbar-head">
        <span aria-live="polite">{count} selected</span>
        <button type="button" onClick={onDone}>Done</button>
      </div>
      <div className="selection-toolbar-actions">
        {actions.map((action) => (
          <button key={action.label} type="button" className={action.destructive ? "destructive" : undefined} disabled={action.disabled} onClick={action.run}>
            <Icon name={action.icon} size={22} />
            <span>{action.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
