import type { CliRenderer, KeyEvent, PasteEvent } from "@opentui/core";

/**
 * Holds the keys and pastes that arrive while `isHolding()` is true, ahead of
 * the keymap and every other handler. `flush` replays them in order through the
 * normal pipeline; a replayed key that starts another hold is held again, still
 * in order. Ctrl+C is never held, so a stuck hold can still be quit.
 */
export function holdKeys(renderer: CliRenderer, isHolding: () => boolean): { flush(): void; dispose(): void } {
  const held: Array<KeyEvent | PasteEvent> = [];
  const holdKey = (event: KeyEvent) => {
    if (event.ctrl && event.name === "c") return;
    if (!isHolding() && held.length === 0) return;
    event.stopPropagation();
    held.push(event);
  };
  const holdPaste = (event: PasteEvent) => {
    if (!isHolding() && held.length === 0) return;
    event.stopPropagation();
    held.push(event);
  };
  renderer.keyInput.prependListener("keypress", holdKey);
  renderer.keyInput.prependListener("paste", holdPaste);
  return {
    flush() {
      const events = held.splice(0);
      for (const [index, event] of events.entries()) {
        if (isHolding()) {
          held.unshift(...events.slice(index));
          return;
        }
        if ("bytes" in event) renderer.keyInput.processPaste(event.bytes, event.metadata);
        else renderer.keyInput.processParsedKey(event);
      }
    },
    dispose() {
      renderer.keyInput.off("keypress", holdKey);
      renderer.keyInput.off("paste", holdPaste);
    },
  };
}

/** Holds the keys typed before the first view is ready, then replays them. */
export function holdStartupKeys(renderer: CliRenderer): { release(): void } {
  let holding = true;
  const gate = holdKeys(renderer, () => holding);
  return {
    release() {
      holding = false;
      gate.flush();
      gate.dispose();
    },
  };
}
