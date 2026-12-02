import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { OriStoreProvider } from "../client/store";
import { loadView } from "../client/view";
import viewWasm from "../client/view-wasm/ori_view_bg.wasm?url";
import { App } from "./App";
import { awaitPendingWebRequests, store } from "./lib/api";
import { commitEditorsBeforeLeave } from "./lib/editor-recovery";
import { resumeWebPolling, stopWebPolling } from "./lib/lifecycle";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");

const reactRoot = createRoot(root);
void loadView(viewWasm).then(() => reactRoot.render(
  <StrictMode>
    <OriStoreProvider store={store}>
      <App />
    </OriStoreProvider>
  </StrictMode>,
));

let disposal: Promise<boolean> | null = null;
let disposed = false;

export function disposeWebShell(): Promise<boolean> {
  if (disposed) return Promise.resolve(true);
  if (disposal) return disposal;
  disposal = (async () => {
    stopWebPolling();
    if (!await commitEditorsBeforeLeave()) {
      resumeWebPolling();
      return false;
    }
    await awaitPendingWebRequests();
    reactRoot.unmount();
    await store.getState().dispose();
    disposed = true;
    return true;
  })().finally(() => {
    disposal = null;
  });
  return disposal;
}
