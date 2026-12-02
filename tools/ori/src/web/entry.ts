import "./styles.css";
import "./lib/design";
import { beginHydration } from "./lib/location";
import { loadView } from "../client/view";
import viewWasm from "../client/view-wasm/ori_view_bg.wasm?url";

// The workspace requests start before the interface script is evaluated, so they travel while it runs.
void loadView(viewWasm);
void beginHydration();
void import("./main");
