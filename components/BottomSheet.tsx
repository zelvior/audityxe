"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dragOffset, motionDurationMs, sheetReleaseAction } from "@/lib/motion";

/**
 * Bottom sheet that dismisses by swipe. Dragging down follows the pointer. Dragging up rubber-bands.
 * A release past the distance, or a fast downward flick, closes it. Otherwise it springs back.
 * Closing uses slow-in, slow-out easing. The sheet can be grabbed again mid-animation, and its
 * transitions are disabled while a drag is in progress. Renders into <body> so a parent's
 * backdrop-filter or transform cannot break its fixed positioning.
 */
export default function BottomSheet({
  open,
  onClose,
  label,
  children,
  centerOnDesktop = false,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  /** On sm and up, center the panel as a dialog instead of a bottom sheet. Swipe still works on touch. */
  centerOnDesktop?: boolean;
  /** Wider panel on sm and up. */
  wide?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [dragY, setDragY] = useState<number | null>(null);
  const [exitMs, setExitMs] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; lastY: number; lastT: number; velocity: number } | null>(null);

  const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Mount on open. Unmount after the exit animation so the sheet can leave the screen.
  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(frame);
    }
    setVisible(false);
    const height = panelRef.current?.offsetHeight ?? 320;
    const ms = motionDurationMs(height, reduced());
    setExitMs(ms);
    const timer = window.setTimeout(() => setMounted(false), ms + 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Escape closes, and focus moves into the sheet when it opens.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    drag.current = { startY: e.clientY, lastY: e.clientY, lastT: now, velocity: 0 };
    setDragY(0);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.velocity = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastT = now;
    setDragY(dragOffset(e.clientY - d.startY));
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const dy = e.clientY - d.startY;
    setDragY(null); // back to the CSS transition, which takes over from the pointer position
    if (sheetReleaseAction(dy, d.velocity) === "dismiss") onClose();
  }

  if (!mounted) return null;
  if (typeof document === "undefined") return null;

  const dragging = dragY !== null;
  const fade = dragging ? Math.max(0, 1 - Math.max(0, dragY) / 400) : 1;

  return createPortal(
    <div className={`fixed inset-0 z-50 flex items-end justify-center ${centerOnDesktop ? "sm:items-center sm:p-4" : ""}`}>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-black/40"
        style={{
          opacity: visible ? fade : 0,
          transition: dragging ? "none" : `opacity ${exitMs || 220}ms var(--ease-in-out-slow)`,
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`sheet-panel relative w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[90dvh] overflow-y-auto glass rounded-card rounded-b-none outline-none pb-[max(1rem,env(safe-area-inset-bottom))] ${centerOnDesktop ? "sm:rounded-card sm:pb-4" : ""}`}
        style={{
          transform: visible ? `translateY(${dragY ?? 0}px)` : "translateY(105%)",
          transition: dragging
            ? "none"
            : visible
              ? "transform 380ms var(--ease-follow)" // enter with a small overshoot (follow-through)
              : `transform ${exitMs || 260}ms var(--ease-in-out-slow)`, // leave slow in, slow out
        }}
      >
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="flex justify-center py-3 cursor-grab active:cursor-grabbing touch-none select-none"
          aria-hidden="true"
        >
          <span className="block w-10 h-1.5 rounded-full bg-text-secondary/40" />
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
