// Competitor comparison and regression detection. Pure: takes snapshots (the caller loads them
// from storage and runs the audits). Snapshots of the same host are compared by time.

export interface Snapshot {
  host: string;
  score: number;
  at: string;
}

export interface Ranking {
  host: string;
  score: number;
  rank: number;
}

/** The latest snapshot per host, by time. */
export function latestPerHost(snapshots: Snapshot[]): Snapshot[] {
  const latest = new Map<string, Snapshot>();
  for (const s of snapshots) {
    if (!Number.isFinite(s.score) || Number.isNaN(Date.parse(s.at))) continue;
    const prev = latest.get(s.host);
    if (!prev || Date.parse(s.at) > Date.parse(prev.at)) latest.set(s.host, s);
  }
  return [...latest.values()];
}

/** Ranks all hosts by score (highest first). Ties share a rank. */
export function rankHosts(snapshots: Snapshot[]): Ranking[] {
  const latest = latestPerHost(snapshots).sort((a, b) => b.score - a.score || a.host.localeCompare(b.host));
  let rank = 0;
  let prevScore: number | null = null;
  return latest.map((s, i) => {
    if (s.score !== prevScore) rank = i + 1;
    prevScore = s.score;
    return { host: s.host, score: s.score, rank };
  });
}

/** Where our site sits relative to competitors. */
export function compareToCompetitors(ourHost: string, snapshots: Snapshot[]) {
  const ranked = rankHosts(snapshots);
  const us = ranked.find((r) => r.host === ourHost);
  if (!us) return null;
  const competitors = ranked.filter((r) => r.host !== ourHost);
  const best = competitors[0] ?? null;
  return {
    ours: us,
    total: ranked.length,
    aheadOf: competitors.filter((c) => c.score < us.score).map((c) => c.host),
    behind: competitors.filter((c) => c.score > us.score).map((c) => c.host),
    gapToBest: best ? Math.round((best.score - us.score) * 100) / 100 : 0,
  };
}

/** Hosts whose score fell by at least `threshold` between two runs. */
export function regressions(previous: Snapshot[], current: Snapshot[], threshold = 0.5) {
  const before = new Map(latestPerHost(previous).map((s) => [s.host, s.score]));
  const out: { host: string; from: number; to: number; drop: number }[] = [];
  for (const s of latestPerHost(current)) {
    const from = before.get(s.host);
    if (from === undefined) continue;
    const drop = Math.round((from - s.score) * 100) / 100;
    if (drop >= threshold) out.push({ host: s.host, from, to: s.score, drop });
  }
  return out.sort((a, b) => b.drop - a.drop);
}
