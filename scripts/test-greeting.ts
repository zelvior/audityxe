import assert from "node:assert/strict";
import { dayPartForHour, greetingForHour, dayOfYear } from "../lib/greeting";

// Boundaries: morning 05–11, afternoon 12–16, evening 17–20, night 21–04
for (const [h, part] of [
  [0, "night"], [4, "night"], [5, "morning"], [11, "morning"], [12, "afternoon"],
  [16, "afternoon"], [17, "evening"], [20, "evening"], [21, "night"], [23, "night"],
] as const) {
  assert.equal(dayPartForHour(h), part, `hour ${h}`);
}

// Every hour of the day maps to exactly one part, and every greeting is non-empty
for (let h = 0; h < 24; h++) {
  assert.ok(["morning", "afternoon", "evening", "night"].includes(dayPartForHour(h)));
  for (let seed = 0; seed < 5; seed++) assert.ok(greetingForHour(h, seed).length > 0);
}

// Greeting wording matches the day part
assert.match(greetingForHour(8), /^Good morning/);
assert.match(greetingForHour(14), /^Good afternoon/);
assert.match(greetingForHour(19), /^Good evening/);
assert.match(greetingForHour(2), /^(Still at it|Up late)/);

// Stable within a day, varies across days
assert.equal(greetingForHour(9, 100), greetingForHour(9, 100));
assert.notEqual(greetingForHour(9, 0), greetingForHour(9, 1));

// Defensive: bad input does not throw or produce NaN
assert.equal(dayPartForHour(NaN), "night");
assert.equal(dayPartForHour(-1), "night");
assert.equal(dayPartForHour(25), "night"); // wraps to 1am
assert.equal(greetingForHour(9, NaN), greetingForHour(9, 0));
assert.equal(greetingForHour(9, -3), greetingForHour(9, 3));

// dayOfYear: Jan 1 = 1, Dec 31 of a non-leap year = 365
assert.equal(dayOfYear(new Date(2026, 0, 1, 12)), 1);
assert.equal(dayOfYear(new Date(2026, 11, 31, 12)), 365);
assert.equal(dayOfYear(new Date(2024, 11, 31, 12)), 366);

console.log("greeting tests passed");
