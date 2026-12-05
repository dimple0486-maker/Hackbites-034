import { useCallback, useRef, useState } from "react";

/**
 * Tracks an element's rendered width with a ResizeObserver, so a component can
 * adapt to the space it actually has (e.g. when a side panel opens) rather
 * than to the window width.
 */
export function useElementWidth<T extends HTMLElement = HTMLDivElement>() {
  const [width, setWidth] = useState(0);
  const observerRef = useRef<ResizeObserver | null>(null);

  const ref = useCallback((el: T | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      // Round to avoid re-rendering on sub-pixel changes during animations
      setWidth((prev) => (Math.abs(prev - w) >= 4 ? w : prev));
    });
    ro.observe(el);
    observerRef.current = ro;
  }, []);

  // No separate unmount effect: React calls the ref with null on unmount, which
  // disconnects above (an effect cleanup would also fire in StrictMode's
  // simulated remount and leave the element unobserved).
  return { ref, width };
}
