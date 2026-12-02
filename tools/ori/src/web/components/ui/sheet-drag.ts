import { useRef, type PointerEvent, type RefObject } from "react";

const CLOSE_PX = 72;
const OPEN_PX = 48;
const FLICK_PX_PER_MS = 0.6;
const SETTLE_MS = 140;

/**
 * Dragging a sheet by its handle: down follows the finger and closes past a
 * threshold or on a flick, up runs `onDragUp`. A drag that falls short settles
 * back. Buttons in the handle keep their taps.
 */
export function useSheetDrag(panel: RefObject<HTMLElement | null>, onClose: () => void, onDragUp?: () => void) {
  const drag = useRef<{ pointer: number; y: number; time: number } | null>(null);
  const settle = (transform: string) => {
    if (!panel.current) return;
    panel.current.style.transition = `transform ${SETTLE_MS}ms ease-out`;
    panel.current.style.transform = transform;
  };
  const distance = (event: PointerEvent) => drag.current ? event.clientY - drag.current.y : 0;
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || (event.target instanceof Element && event.target.closest("button"))) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, y: event.clientY, time: event.timeStamp };
      if (panel.current) panel.current.style.transition = "none";
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (drag.current?.pointer !== event.pointerId || !panel.current) return;
      panel.current.style.transform = `translateY(${Math.max(0, distance(event))}px)`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (drag.current?.pointer !== event.pointerId) return;
      const moved = distance(event);
      const speed = moved / Math.max(1, event.timeStamp - drag.current.time);
      drag.current = null;
      if (moved > CLOSE_PX || speed > FLICK_PX_PER_MS) {
        settle("translateY(100%)");
        window.setTimeout(onClose, SETTLE_MS);
      } else {
        settle("");
        if (moved < -OPEN_PX) onDragUp?.();
      }
    },
    onPointerCancel: () => {
      drag.current = null;
      settle("");
    },
  };
}
