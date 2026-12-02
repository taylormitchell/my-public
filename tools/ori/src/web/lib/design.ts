/**
 * Design work that production web does not show yet: tabs and panes, and the
 * bridge that lets the design workbench drive the page from its frame. Off
 * unless this browser opened a page with `?design=on`; `?design=off` turns it
 * off again. The parameter is removed from the address once read.
 */
const key = "ori:design";

function read(): boolean {
  const url = new URL(window.location.href);
  const param = url.searchParams.get("design");
  try {
    if (param === "off") localStorage.removeItem(key);
    else if (param !== null) localStorage.setItem(key, "1");
  } catch {}
  if (param !== null) {
    url.searchParams.delete("design");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return param !== null && param !== "off";
  }
}

export const designMode = read();
