import { syncLog } from "../../client/sync-log";

const ENDPOINT = "https://ori.taylors.tech/api/telemetry/events";

/** Sends the web client's `sync.*` events to central telemetry (app `ori`, runtime `browser`), and the sheet's context. An unreachable store keeps them buffered until the next try or the browser's `online` event. */
export function installSyncTelemetry() {
  const release = import.meta.env.MODE;
  syncLog.configure({
    server: new URL("/api", window.location.origin).toString(),
    build: release,
    userAgent: navigator.userAgent,
    send: async (events) => {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: { app: "ori", env: "production", runtime: "browser", release }, events }),
        keepalive: true,
      });
      return response.ok || (response.status >= 400 && response.status < 500);
    },
  });
  const timer = window.setInterval(() => syncLog.tick(), 1000);
  const leaving = () => syncLog.leaving();
  const online = () => void syncLog.flush();
  window.addEventListener("pagehide", leaving);
  window.addEventListener("online", online);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("pagehide", leaving);
    window.removeEventListener("online", online);
  };
}
