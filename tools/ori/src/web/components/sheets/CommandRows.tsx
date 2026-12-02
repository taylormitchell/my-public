import type { CommandOrigin } from "../../../client/command-usage";
import { shortcutHint } from "../../lib/commands";
import { Icon, type IconName } from "../ui/Icon";

export type Command = { label: string; aliases?: string; leaf?: string; icon?: IconName; hint?: string; keys?: string; destructive?: boolean; shortcut?: { key: string; shift: boolean }; run(origin?: CommandOrigin): void | Promise<void> };

/** One command in a searchable list; `onRun` runs inside the tap, so it can raise the keyboard. */
export function CommandRow({ command, showKeys = true, onRun }: { command: Command; showKeys?: boolean; onRun(command: Command): void }) {
  return (
    <button type="button" className={command.destructive ? "result command destructive" : "result command"} onClick={() => onRun(command)}>
      {command.icon ? <Icon name={command.icon} size={16} /> : <span className="result-icon-space" />}
      <span className="result-title">{command.label}</span>
      {command.hint ? <span className="result-hint">{command.hint}</span> : null}
      {showKeys && command.keys ? <kbd className="result-hint">{command.keys}</kbd> : null}
      {showKeys && command.shortcut ? <kbd className="result-hint">{shortcutHint(command.shortcut)}</kbd> : null}
    </button>
  );
}

/** A titled run of commands, as a search panel or a phone's More sheet lists them. */
export function CommandSection({ title, commands, showKeys, rowKey, onRun }: { title?: string; commands: Command[]; showKeys?: boolean; rowKey(command: Command, index: number): string; onRun(command: Command): void }) {
  return (
    <>
      {title ? <p className="search-panel-section">{title}</p> : null}
      {commands.map((command, index) => <CommandRow key={rowKey(command, index)} command={command} showKeys={showKeys} onRun={onRun} />)}
    </>
  );
}
