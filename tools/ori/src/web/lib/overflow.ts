import { useLayoutEffect, useState, type RefObject } from "react";

/** Whether `element` or a child of it is cut off, measured when `measuring` and a dependency changes: what shows a field's chevron (DIS-12). */
export function useCutOff(element: RefObject<HTMLElement | null>, measuring: boolean, deps: unknown[]): boolean {
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const current = element.current;
    if (current && measuring) setCut([current, ...Array.from(current.children)].some((part) => part.scrollWidth > part.clientWidth));
  }, deps);
  return cut;
}
