let typed = "";
let typedAt = 0;

/**
 * Moves focus through a menu's items for Up/Down/Home/End and type-ahead.
 * Returns whether the key was one of those.
 */
export function navigateMenu(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; preventDefault(): void }, items: HTMLElement[]): boolean {
  if (items.length === 0) return false;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const focus = (index: number) => {
    typed = "";
    event.preventDefault();
    items[(index + items.length) % items.length]!.focus({ preventScroll: false });
    return true;
  };
  switch (event.key) {
    case "ArrowDown":
      return focus(current + 1);
    case "ArrowUp":
      return focus(current < 0 ? items.length - 1 : current - 1);
    case "Home":
      return focus(0);
    case "End":
      return focus(items.length - 1);
  }
  if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key === " " && typed === "") return false;
  const now = Date.now();
  typed = now - typedAt > 700 ? event.key.toLowerCase() : typed + event.key.toLowerCase();
  typedAt = now;
  const labels = items.map((item) => (item.dataset.label ?? item.textContent ?? "").trim().toLowerCase());
  const repeated = typed.length > 1 && [...typed].every((character) => character === typed[0]);
  const from = current + 1;
  const order = Array.from({ length: items.length }, (_, offset) => (from + offset) % items.length);
  const match = order.find((index) => labels[index]!.startsWith(repeated ? typed[0]! : typed));
  event.preventDefault();
  if (match !== undefined) items[match]!.focus();
  return true;
}
