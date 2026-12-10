// What every skin shares: escaping, icons and todo boxes drawn on the macOS app's and web's grids, the node walk, and the facts a row reads from the rows beside its node.
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const PATHS = {
  chevron: "M9 6l6 6-6 6", plus: "M12 5v14M5 12h14", grip: "M9 4.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 4.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM9 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM9 16.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 16.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z",
  open: "M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5", folder: "M3 6h6l2 2h10v11H3z", file: "M7 3h7l4 4v14H7zM14 3v4h4", link: "M14 5h5v5M19 5l-8 8M17 14v5H5V7h5",
  chain: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1", query: "M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM14.5 14.5L20 20M7.5 10h5",
  comment: "M3.6 5.4a3 3 0 0 1 3-3h10.8a3 3 0 0 1 3 3v8.4a3 3 0 0 1-3 3h-6.6l-4.8 4.2v-4.2a3 3 0 0 1-2.4-3z", more: "M5 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM12 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM19 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z",
  repeat: "M5 10a5 5 0 0 1 5-5h7l-2-2M19 14a5 5 0 0 1-5 5H7l2 2", blocked: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM6.5 6.5l11 11", later: "M5 12h14M13 6l6 6-6 6", reply: "M10.2 18.6L4.2 12.6l6-6M20.4 19.8v-2.4a4.8 4.8 0 0 0-4.8-4.8H4.2",
  bot: "M12 4v3M8 7h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM9.5 12v1M14.5 12v1M3 12v3M21 12v3", back: "M15 6l-6 6 6 6", info: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 11v6M12 7.5v.1", sidebar: "M4 5h16v14H4zM9.5 5v14", home: "M4 11l8-7 8 7M6 10v10h12V10",
};
export const icon = (name, size = 16, extra = "") => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}><path d="${PATHS[name] ?? PATHS.file}"/></svg>`;

const MARKS = {
  done: '<path d="M5.6 10.4l3 3 5.8-6.6" stroke-width="2" stroke="var(--box-bg,#fff)"/>', closed: '<path d="M6.5 6.5l7 7M13.5 6.5l-7 7" stroke-width="1.8" stroke="var(--box-bg,#fff)"/>',
  active: '<path d="M10 2.6h3.6a3.6 3.6 0 0 1 3.6 3.6v7.6a3.6 3.6 0 0 1-3.6 3.6H10z" fill="currentColor" stroke="none"/>', blocked: '<path d="M5.5 5.5l9 9"/>',
  scheduled: '<circle cx="10" cy="10" r="4.6" stroke-width="1.3"/><path d="M10 7.6v2.6l1.7 1" stroke-width="1.3"/>', review: '<circle cx="10" cy="10" r="3.2" fill="currentColor" stroke="none"/>',
  "agent-working": '<circle cx="10" cy="10" r="4.4" stroke-width="1.8" stroke-dasharray="20 7.7" class="spin" style="color:var(--agent,#4f8a5b)"/>', "agent-watching": '<circle cx="10" cy="10" r="4.4" stroke-width="1.8" stroke-dasharray="20 7.7" style="color:var(--agent,#4f8a5b)"/>',
  "agent-permission": '<path d="M10 5.6v5.2M10 14.2v.1" stroke-width="2.2" style="color:var(--accent,#2e7dd7)"/>', "agent-question": '<path d="M7.9 7.6a2.2 2.2 0 1 1 3.1 2c-.6.3-1 .8-1 1.5v.4M10 14.2v.1" stroke-width="1.8" style="color:var(--accent,#2e7dd7)"/>',
  "agent-failed": '<path d="M7 7l6 6M13 7l-6 6" stroke-width="1.8" style="color:var(--danger,#d1453b)"/>',
};
/** A todo's checkbox on TodoStateShape's 20-unit grid: the shape says the state; an agent's state takes the inside of an empty box. */
export function todoBox(state, size = 20, round = false) {
  const done = state === "done" || state === "closed";
  const frame = round ? '<circle cx="10" cy="10" r="8.2"' : '<rect x="1.8" y="1.8" width="16.4" height="16.4" rx="4.5"';
  const shape = `${frame}${state === "backlog" ? ' stroke-dasharray="3 2.4"' : ""}${done ? ' fill="currentColor"' : ' fill="none"'}/>`;
  return `<svg class="todo-shape" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}${MARKS[state] ?? ""}</svg>`;
}

export const variantsOf = (node) => node.variants ?? {};
export const childrenOf = (node, ...components) => (node.children ?? []).filter((c) => components.length === 0 || components.includes(c.component));
export const firstOf = (node, component) => (node.children ?? []).find((c) => c.component === component);

const shortDate = (date) => new Date(`${date}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export function fieldText(item, name) {
  const fm = item?.frontmatter ?? {};
  if (name === "status") return { done: "Done", closed: "Closed", active: "Active", backlog: "Backlog", blocked: "Blocked" }[fm.status] ?? "Ready";
  if (name === "schedule") return fm.schedule?.by ? shortDate(fm.schedule.by) : fm.schedule?.from ? `from ${shortDate(fm.schedule.from)}` : "";
  const value = fm[name];
  return value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
}
export const label = (name) => name ? name[0].toUpperCase() + name.slice(1).replace(/-/g, " ") : "";
export const pageTitle = (item, path) => path === "" ? "my" : item?.title ?? item?.name?.replace(/\.(md|uri)$/, "") ?? path.split("/").pop();

/** One render pass for one skin: the model, the input kind, and the table of actions the markup's `data-act` indexes into. */
export class Pass {
  constructor(model, input, map) { this.model = model; this.input = input; this.map = map; this.acts = []; this.tree = model.screens[input]; }
  act(action) { return action ? `data-act="${this.acts.push(action) - 1}"` : ""; }
  /** Attributes the overlay and the parity trees read, from the node alone. */
  stamp(node) {
    const variants = Object.entries(node.variants ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(" ");
    return `data-component="${node.component ?? ""}"${variants ? ` data-variant="${esc(variants)}"` : ""}${node.action ? ` data-action="${node.action.verb}"` : ""}${node.reveal ? ` data-reveal="${node.reveal}"` : ""}`;
  }
  row(node) { return this.model.byKey.get(node.key); }
  /** Draws each node through the skin's part map; a component the map does not name draws its children. */
  walk(nodes, owner) { return (nodes ?? []).map((node) => (this.map[node.component] ?? ((n, p, o) => p.walk(n.children, n)))(node, this, owner)).join(""); }
}
