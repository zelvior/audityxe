import assert from "node:assert/strict";
import { withDeadline } from "../lib/deadline";

(async () => {
  // a fast answer passes through
  assert.equal(await withDeadline(Promise.resolve("ok"), 50), "ok");

  // a slow answer is cut off with the given message
  const slow = new Promise<string>((r) => setTimeout(() => r("late"), 200));
  await assert.rejects(withDeadline(slow, 20, "checkout deadline exceeded"), { message: "checkout deadline exceeded" });

  // a rejection from the work itself passes through unchanged
  await assert.rejects(withDeadline(Promise.reject(new Error("boom")), 50), { message: "boom" });

  console.log("deadline tests passed");
})();
