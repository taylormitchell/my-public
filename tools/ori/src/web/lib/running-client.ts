import { clientId, store } from "./api";
import { openPath } from "./location";
import { runClientCommands } from "../../client/running-client";

/** How the owner would name this browser when asking an agent to open something on it, such as "iPhone Safari". */
function deviceLabel(): string {
  const agent = navigator.userAgent;
  const device = /iPhone/.test(agent) ? "iPhone"
    : /iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1) ? "iPad"
    : /Android/.test(agent) ? "Android"
    : /Mac/.test(agent) ? "Mac"
    : /Windows/.test(agent) ? "Windows"
    : /Linux/.test(agent) ? "Linux"
    : "Unknown device";
  const browser = /Edg\//.test(agent) ? "Edge"
    : /Firefox\/|FxiOS/.test(agent) ? "Firefox"
    : /Chrome\/|CriOS/.test(agent) ? "Chrome"
    : /Safari\//.test(agent) ? "Safari"
    : "browser";
  return `${device} ${browser}${window.matchMedia("(display-mode: standalone)").matches ? " app" : ""}`;
}

const device = deviceLabel();
let reporting: Promise<void> | null = null;

/** Tells the service which view this tab shows, and carries out what agents asked of it (NAV-16). */
export function reportRunningClient(): Promise<void> {
  reporting ??= (async () => {
    const report = () => {
      const inView = document.visibilityState === "visible";
      return store.getState().reportRunningClient({ id: clientId, kind: "web", device, inView, inUse: inView && document.hasFocus() }).catch(() => []);
    };
    const commands = await report();
    if (!commands.length) return;
    await runClientCommands(commands, { open: ({ path }) => openPath(path, { physical: true }) });
    await report();
  })().finally(() => {
    reporting = null;
  });
  return reporting;
}
