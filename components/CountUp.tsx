"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { easeOutCubic } from "@/lib/motion";

// useLayoutEffect runs before paint, so the count starts at zero without a flash of the end value.
// On the server it is not used, since it would only warn there.
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Counts from 0 to `value` with one decimal place. The server renders the final value, so the
 * number is readable without JavaScript. Reduced motion users get the final value straight away.
 */
export default function CountUp({ value, durationMs = 900 }: { value: number; durationMs?: number }) {
  const [shown, setShown] = useState(value);
  const frame = useRef(0);

  useIsoLayoutEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || value <= 0) {
      setShown(value);
      return;
    }
    setShown(0);
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / durationMs;
      setShown(value * easeOutCubic(t));
      if (t < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [value, durationMs]);

  return <>{shown.toFixed(1)}</>;
}
