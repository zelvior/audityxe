import assert from "node:assert/strict";
import { dragOffset, sheetReleaseAction, motionDurationMs, magneticOffset, easeOutCubic, SHEET_DISMISS_DISTANCE_PX } from "../lib/motion";

// Dragging down follows the pointer one to one.
assert.equal(dragOffset(0), 0);
assert.equal(dragOffset(80), 80);

// Dragging up rubber-bands: it moves, but less than the pull, and less the further you pull.
const shallow = dragOffset(-50);
const deep = dragOffset(-400);
assert.ok(shallow < 0 && shallow > -50, "small pull up moves less than the finger");
assert.ok(deep < 0 && deep > -400, "large pull up moves less than the finger");
assert.ok(Math.abs(deep) / 400 < Math.abs(shallow) / 50, "resistance grows with the pull");

// Release: far enough or fast enough dismisses; otherwise it snaps back.
assert.equal(sheetReleaseAction(SHEET_DISMISS_DISTANCE_PX + 1, 0), "dismiss", "dragged past the distance");
assert.equal(sheetReleaseAction(20, 0.9), "dismiss", "a fast flick dismisses even a short drag");
assert.equal(sheetReleaseAction(20, 0.1), "snap-back", "a slow short drag snaps back");
assert.equal(sheetReleaseAction(-200, 2), "snap-back", "an upward drag never dismisses");

// Timing scales with distance and is clamped; reduced motion is instant.
assert.equal(motionDurationMs(10, false), 160, "short moves have a floor");
assert.equal(motionDurationMs(10000, false), 380, "long moves have a ceiling");
const mid = motionDurationMs(300, false);
assert.ok(mid > 160 && mid < 380, "medium moves fall between");
assert.equal(motionDurationMs(300, true), 0, "reduced motion is instant");

console.log("motion tests passed");

// Magnetic buttons: centred pointer does nothing, edges shift by the maximum, and beyond is clamped.
assert.equal(magneticOffset(100, 100, 50, 6), 0, "centred pointer: no shift");
assert.equal(magneticOffset(150, 100, 50, 6), 6, "pointer at the right edge: full shift");
assert.equal(magneticOffset(400, 100, 50, 6), 6, "pointer far outside: clamped");
assert.equal(magneticOffset(50, 100, 50, 6), -6, "left edge shifts the other way");
assert.equal(magneticOffset(120, 100, 0, 6), 0, "zero-size element is ignored");
console.log("magnetic tests passed");

assert.equal(easeOutCubic(0), 0, "count-up starts at zero");
assert.equal(easeOutCubic(1), 1, "count-up ends exactly on the value");
assert.ok(easeOutCubic(0.5) > 0.8, "count-up moves quickly at first");
assert.equal(easeOutCubic(2), 1, "time past the end is clamped");
console.log("count-up tests passed");
