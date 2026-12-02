import { createContext } from "react";

/** True inside a pane that is not focused: its page is shown, but only the focused pane takes input. */
export const PaneMirror = createContext(false);
