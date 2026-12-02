import type { SlashOption } from "../../../client/drafts";
import { indentStyle } from "./list";

export function SlashMenu({ options, active = 0, depth, choose }: {
  options: SlashOption[];
  active?: number;
  depth: number;
  choose: (option: SlashOption) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div className="slash-menu" role="listbox" style={indentStyle(depth)}>
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          role="option"
          aria-selected={option === options[active]}
          className="slash-option"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => choose(option)}
        >
          <span className="slash-label">{option.label}</span>
          <span className="slash-hint">{option.hint}</span>
        </button>
      ))}
    </div>
  );
}
