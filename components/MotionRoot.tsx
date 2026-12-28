"use client";

import { useEffect } from "react";

/**
 * Press feedback for every button and link on the site, from one listener.
 * On press the element squashes (anticipation). On release it overshoots and settles
 * (follow-through). Each new press interrupts the one before it. Nothing runs when the
 * user prefers reduced motion, or on elements marked data-no-motion.
 */
const TARGET = 'button, a[href], [role="button"]';

export default function MotionRoot() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let pressed: HTMLElement | null = null;
    let settling: HTMLElement | null = null;
    let settleTimer: number | undefined;

    const pick = (target: EventTarget | null): HTMLElement | null => {
      const el = (target as Element | null)?.closest?.(TARGET) as HTMLElement | null;
      if (!el || el.closest("[data-no-motion]")) return null;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return null;
      return el;
    };

    const clearSettle = () => {
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      settling?.removeAttribute("data-motion-settle");
      settling = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const el = pick(e.target);
      if (!el) return;
      if (pressed && pressed !== el) pressed.removeAttribute("data-motion-pressed");
      clearSettle();
      pressed = el;
      el.setAttribute("data-motion-pressed", "");
    };

    const release = (settle: boolean) => {
      if (!pressed) return;
      const el = pressed;
      pressed = null;
      el.removeAttribute("data-motion-pressed");
      if (!settle) return;
      clearSettle();
      settling = el;
      void el.offsetWidth; // restart the settle animation even if it ran just before
      el.setAttribute("data-motion-settle", "");
      settleTimer = window.setTimeout(clearSettle, 380);
    };

    const onUp = () => release(true);
    const onCancel = () => release(false);

    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      clearSettle();
    };
  }, []);

  return null;
}
