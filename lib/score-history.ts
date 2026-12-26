// Score history: turns stored audit scores into a clean time series and an SVG sparkline.
// Pure functions. Storage (Firestore) is handled by the caller.

export interface ScorePoint {
  /** ISO 8601 timestamp of the audit. */
  at: string;
  score: number;
}

export interface HistorySummary {
  points: ScorePoint[];
  latest: number | null;
  first: number | null;
  delta: number;
  trend: "up" | "down" | "flat" | "none";
}

const DAY_KEY = (iso: string) => iso.slice(0, 10);

/** Sorts by time, validates, and keeps the last audit of each day (so retries don't skew the graph). */
export function buildHistory(input: ScorePoint[], maxPoints = 365): HistorySummary {
  const valid = input
    .filter((p) => Number.isFinite(p.score) && !Number.isNaN(Date.parse(p.at)))
    .map((p) => ({ at: new Date(p.at).toISOString(), score: p.score }))
    .sort((a, b) => a.at.localeCompare(b.at));

  const byDay = new Map<string, ScorePoint>();
  for (const p of valid) byDay.set(DAY_KEY(p.at), p);
  const points = [...byDay.values()].slice(-maxPoints);

  if (points.length === 0) return { points, latest: null, first: null, delta: 0, trend: "none" };
  const first = points[0].score;
  const latest = points[points.length - 1].score;
  const delta = Math.round((latest - first) * 100) / 100;
  const trend = Math.abs(delta) < 0.05 ? "flat" : delta > 0 ? "up" : "down";
  return { points, latest, first, delta, trend };
}

/** SVG path data for a sparkline. Values outside [min, max] are clamped. */
export function sparklinePath(values: number[], width = 240, height = 60, min = 0, max = 10): string {
  if (values.length === 0 || max <= min || width <= 0 || height <= 0) return "";
  const span = max - min;
  const x = (i: number) => (values.length === 1 ? width / 2 : (i / (values.length - 1)) * width);
  const y = (v: number) => {
    const clamped = Math.min(max, Math.max(min, v));
    return height - ((clamped - min) / span) * height;
  };
  return values
    .map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(v).toFixed(2)}`)
    .join(" ");
}
