import "./styles.css";
import "./lib/design";
import { beginHydration } from "./lib/location";
import { loadView } from "../client/view";
import viewWasm from "../client/view-wasm/ori_view_bg.wasm?url";

// An address that reaches the web client with ?app (the handoff page's fallback, or a client that skipped it) loses it, so the address is the page's own.
const params = new URLSearchParams(location.search);
if (params.has("app")) {
  params.delete("app");
  const query = params.toString();
  history.replaceState(history.state, "", location.pathname + (query ? `?${query}` : "") + location.hash);
}

// The workspace requests start before the interface script is evaluated, so they travel while it runs.
void loadView(viewWasm);
void beginHydration();
void import("./main");
