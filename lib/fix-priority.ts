import { CategoryScore, FixItem } from "./types";

export interface PrioritizedFix {
  fix: FixItem;
  categoryLabel: string;
  categoryScore: number | null;
}

/**
 * Orders fixes so the ones in the weakest category come first. A fix's category is matched to
 * a category by key or label, ignoring case. Fixes with no matching category go last. Order within
 * a category keeps the original order. Pure, so it can be tested without rendering.
 */
export function prioritizeFixes(fixes: FixItem[], categories: CategoryScore[], limit = 3): PrioritizedFix[] {
  const byName = new Map<string, CategoryScore>();
  for (const c of categories) {
    byName.set(c.key.toLowerCase(), c);
    byName.set(c.label.toLowerCase(), c);
  }
  const rows = fixes.map((fix, index) => {
    const cat = byName.get(String(fix.category || "").toLowerCase());
    return {
      index,
      prioritized: {
        fix,
        categoryLabel: cat?.label ?? (fix.category || "General"),
        categoryScore: cat ? cat.score : null,
      },
    };
  });
  rows.sort((a, b) => {
    const sa = a.prioritized.categoryScore;
    const sb = b.prioritized.categoryScore;
    if (sa == null && sb != null) return 1;
    if (sb == null && sa != null) return -1;
    if (sa != null && sb != null && sa !== sb) return sa - sb;
    return a.index - b.index;
  });
  return rows.slice(0, Math.max(0, limit)).map((r) => r.prioritized);
}
