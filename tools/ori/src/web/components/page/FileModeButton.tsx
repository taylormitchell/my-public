import { useOriStore } from "../../../client/store";
import { commandName } from "../../../client/commands";
import { commandTitle } from "../../lib/commands";
import { useFileMode } from "../../lib/file-mode";
import { Icon } from "../ui/Icon";

/** Edit or Preview for the open file page, where it has both. */
export function FileModeButton() {
  const currentPath = useOriStore((state) => state.currentPath);
  const { path, previewing, toggle } = useFileMode();
  if (path === null || path !== currentPath) return null;
  return (
    <button type="button" className="secondary file-mode" title={commandTitle("file.toggle-preview", !previewing)} onClick={toggle}>
      {previewing ? <Icon name="edit" size={14} /> : null}{commandName("file.toggle-preview", !previewing)}
    </button>
  );
}
