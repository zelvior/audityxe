// Pure motion decisions, kept out of React so they can be tested without a browser.
// Used by components/BottomSheet.tsx and the global motion root.

/** Drag distance (px) past which a released sheet dismisses. */
export const SHEET_DISMISS_DISTANCE_PX = 120;
/** Downward release speed (px/ms) that dismisses a sheet even when it moved less than the distance. */
export const SHEET_DISMISS_VELOCITY = 0.6;

/**
 * Where the sheet sits while it is being dragged. Dragging down follows the pointer exactly.
 * Dragging up past the open position rubber-bands: the further the pull, the less it moves.
 */
export function dragOffset(dy: number): number {
  if (dy >= 0) return dy;
  return -Math.pow(-dy, 0.7) * 2;
}

/** What happens when a drag is released. `velocity` is px/ms, positive = downward. */
export function sheetReleaseAction(dy: number, velocity: number): "dismiss" | "snap-back" {
  if (dy > 0 && (dy > SHEET_DISMISS_DISTANCE_PX || velocity > SHEET_DISMISS_VELOCITY)) return "dismiss";
  return "snap-back";
}

/**
 * Duration for a movement of `distancePx`. Longer travel takes longer, but within bounds, so small
 * moves stay snappy and large ones never feel slow. Zero when the user prefers reduced motion.
 */
export function motionDurationMs(distancePx: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return Math.round(Math.min(380, Math.max(160, distancePx * 0.6)));
}

/**
 * How far a magnetic button shifts toward the pointer along one axis. `pointer` and `center` are in
 * the same units, `half` is half the element's size on that axis, and `max` is the furthest shift
 * in px. The shift is clamped, so the element never follows the pointer beyond `max`.
 */
export function magneticOffset(pointer: number, center: number, half: number, max: number): number {
  if (half <= 0) return 0;
  const n = Math.max(-1, Math.min(1, (pointer - center) / half));
  return n * max;
}

/** Ease-out cubic for `t` in [0, 1]: fast start, soft landing. Used for count-up numbers. */
export function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}
