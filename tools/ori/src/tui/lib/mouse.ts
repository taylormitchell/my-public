import { MouseButton, type MouseEvent } from "@opentui/core";

export function leftClick(handler: () => void): (event: MouseEvent) => void {
  return (event) => {
    if (event.button !== MouseButton.LEFT) return;
    event.preventDefault();
    event.stopPropagation();
    handler();
  };
}

export function rightClick(handler: () => void): (event: MouseEvent) => void {
  return (event) => {
    if (event.button !== MouseButton.RIGHT) return;
    event.preventDefault();
    event.stopPropagation();
    handler();
  };
}
