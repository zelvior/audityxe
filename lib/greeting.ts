// Time-of-day greeting for the homepage H1 (Claude-style).
// Pure functions only, so they can be unit-tested without a browser.
// The caller passes the visitor's LOCAL hour (Date#getHours()), so the
// greeting follows the visitor's timezone, not the server's.

export type DayPart = "morning" | "afternoon" | "evening" | "night";

/** Maps a local hour (0–23) to a part of the day. */
export function dayPartForHour(hour: number): DayPart {
  const h = Number.isFinite(hour) ? Math.floor(hour) : 0;
  const normalized = ((h % 24) + 24) % 24;
  if (normalized >= 5 && normalized < 12) return "morning";
  if (normalized >= 12 && normalized < 17) return "afternoon";
  if (normalized >= 17 && normalized < 21) return "evening";
  return "night";
}

const GREETINGS: Record<DayPart, string[]> = {
  morning: ["Good morning. What site should we audit?", "Good morning. Ready to make a site better?"],
  afternoon: ["Good afternoon. What site should we audit?", "Good afternoon. Which site shall we check?"],
  evening: ["Good evening. What site should we audit?", "Good evening. Ready to find what to fix?"],
  night: ["Still at it? What site should we audit?", "Up late? Let's audit a site."],
};

/**
 * Returns the greeting for a local hour. `variantSeed` picks between the
 * wording variants of that day part (use e.g. the day-of-year so the copy
 * varies across days but stays stable within one day).
 */
export function greetingForHour(hour: number, variantSeed = 0): string {
  const options = GREETINGS[dayPartForHour(hour)];
  const seed = Number.isFinite(variantSeed) ? Math.floor(Math.abs(variantSeed)) : 0;
  return options[seed % options.length];
}

/** Day-of-year (1–366) for a date, used as the variant seed. */
export function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime() + (start.getTimezoneOffset() - date.getTimezoneOffset()) * 60000;
  return Math.floor(diff / 86400000);
}
