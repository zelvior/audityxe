"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { magneticOffset } from "@/lib/motion";

/**
 * Site-wide motion, from one mounted component:
 * - Press feedback: buttons and links squash on press and settle on release. Each press
 *   interrupts the one before it.
 * - Reveal on scroll: sections fade up as they enter the viewport. Content is only hidden once
 *   this script runs, so pages without JavaScript still show everything.
 * - Scroll progress: a thin bar at the top shows how far down the page you are.
 * - Magnetic primary buttons and a cursor spotlight on glass cards. Mouse and trackpad only.
 * Motion is skipped for users who prefer reduced motion. The progress bar is not motion, so it stays.
 */
const PRESS_TARGET = 'button, a[href], [role="button"]';
const MAGNET_TARGET = "a.bg-primary, button.bg-primary";
const REVEAL_TARGET = "main section";

export default function MotionRoot() {
  const pathname = usePathname();

  // Re-run the reveal scan on every route change. The root layout stays mounted across pages.
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const cleanups: (() => void)[] = [];

    if (!reduced) {
      cleanups.push(setupPress());
      cleanups.push(setupReveal());
    }
    cleanups.push(setupProgress());
    if (fine && !reduced) {
      cleanups.push(setupMagnet());
    }
    if (fine) {
      cleanups.push(setupSpotlight());
    }
    return () => cleanups.forEach((fn) => fn());
  }, [pathname]);

  return <div aria-hidden="true" className="scroll-progress" />;
}

function closestTarget(target: EventTarget | null, selector: string): HTMLElement | null {
  return ((target as Element | null)?.closest?.(selector) as HTMLElement | null) ?? null;
}

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";
}

function setupPress(): () => void {
  let pressed: HTMLElement | null = null;
  let settling: HTMLElement | null = null;
  let settleTimer: number | undefined;

  const clearSettle = () => {
    if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    settling?.removeAttribute("data-motion-settle");
    settling = null;
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = closestTarget(e.target, PRESS_TARGET);
    if (!el || el.closest("[data-no-motion]") || isDisabled(el)) return;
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
    void el.offsetWidth; // restart the settle animation even if it just ran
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
}

function setupReveal(): () => void {
  const root = document.documentElement;
  root.classList.add("motion-ready");

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute("data-revealed", "");
        observer.unobserve(entry.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.06 }
  );

  let frame = 0;
  const scan = () => {
    frame = 0;
    document.querySelectorAll<HTMLElement>(REVEAL_TARGET).forEach((el) => {
      if (el.hasAttribute("data-reveal") || el.closest("[data-no-reveal]")) return;
      el.setAttribute("data-reveal", "");
      observer.observe(el);
    });
  };
  // New sections appear as the page renders or changes. Scan after each batch of DOM changes.
  const mutations = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(scan);
  });
  mutations.observe(document.body, { childList: true, subtree: true });
  scan();

  return () => {
    mutations.disconnect();
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
    root.classList.remove("motion-ready");
  };
}

function setupProgress(): () => void {
  const root = document.documentElement;
  let frame = 0;
  const update = () => {
    frame = 0;
    const max = root.scrollHeight - window.innerHeight;
    const value = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    root.style.setProperty("--scroll", value.toFixed(4));
  };
  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  update();
  return () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
    if (frame) cancelAnimationFrame(frame);
    root.style.removeProperty("--scroll");
  };
}

function setupMagnet(): () => void {
  let current: HTMLElement | null = null;

  const reset = (el: HTMLElement) => {
    el.style.translate = "0px 0px";
  };
  const reducedNow = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const onMove = (e: PointerEvent) => {
    const el = closestTarget(e.target, MAGNET_TARGET);
    if (current && current !== el) {
      reset(current);
      current = null;
    }
    if (!el || isDisabled(el) || el.closest("[data-no-motion]")) return;
    current = el;
    if (reducedNow()) return;
    const r = el.getBoundingClientRect();
    const dx = magneticOffset(e.clientX, r.left + r.width / 2, r.width / 2, 4);
    const dy = magneticOffset(e.clientY, r.top + r.height / 2, r.height / 2, 3);
    // Add to the element's own transitions rather than replacing them, so hover and press still animate.
    if (!el.hasAttribute("data-magnet")) {
      el.setAttribute("data-magnet", "");
      el.style.transition = `${getComputedStyle(el).transition}, translate 200ms var(--ease-out)`;
    }
    el.style.translate = `${dx.toFixed(2)}px ${dy.toFixed(2)}px`;
  };

  document.addEventListener("pointermove", onMove, { passive: true });
  return () => {
    document.removeEventListener("pointermove", onMove);
    if (current) reset(current);
  };
}

function setupSpotlight(): () => void {
  let current: HTMLElement | null = null;

  const fade = (el: HTMLElement) => el.style.setProperty("--spot-a", "0");

  const onMove = (e: PointerEvent) => {
    const el = closestTarget(e.target, ".glass");
    if (current && current !== el) {
      fade(current);
      current = null;
    }
    if (!el) return;
    current = el;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--spot-x", `${(e.clientX - r.left).toFixed(0)}px`);
    el.style.setProperty("--spot-y", `${(e.clientY - r.top).toFixed(0)}px`);
    el.style.setProperty("--spot-a", "0.12");
  };

  document.addEventListener("pointermove", onMove, { passive: true });
  return () => {
    document.removeEventListener("pointermove", onMove);
    if (current) fade(current);
  };
}
