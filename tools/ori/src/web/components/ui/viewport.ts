import { useLayoutEffect, type RefObject } from "react";

/**
 * Keeps a fixed element over the visible part of the screen. iOS Safari lays
 * its keyboard over the page without resizing it, shrinking only the visual
 * viewport, so a full-height overlay would put its lower part, and anything
 * pinned to the bottom, behind the keyboard.
 */
export function useVisualViewportFrame(ref: RefObject<HTMLElement | null>, enabled = true): void {
  useLayoutEffect(() => {
    const element = ref.current;
    const viewport = window.visualViewport;
    if (!enabled || !element || !viewport) return;
    const place = () => {
      element.style.top = `${viewport.offsetTop}px`;
      element.style.height = `${viewport.height}px`;
    };
    place();
    viewport.addEventListener("resize", place);
    viewport.addEventListener("scroll", place);
    return () => {
      viewport.removeEventListener("resize", place);
      viewport.removeEventListener("scroll", place);
      element.style.top = "";
      element.style.height = "";
    };
  }, [ref, enabled]);
}
