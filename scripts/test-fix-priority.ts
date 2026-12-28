import assert from "node:assert/strict";
import { prioritizeFixes } from "../lib/fix-priority";
import type { CategoryScore, FixItem } from "../lib/types";

const fix = (id: string, category: string): FixItem => ({
  id, category, target: id, problem: "p", evidence: "e", fix: "f", snippet: "", language: "text",
});
const categories: CategoryScore[] = [
  { key: "seo", label: "SEO", score: 6.2 },
  { key: "security", label: "Security", score: 3.1 },
  { key: "uiux", label: "UI/UX", score: 8.0 },
];

const ranked = prioritizeFixes(
  [fix("a", "seo"), fix("b", "uiux"), fix("c", "Security"), fix("d", "seo"), fix("e", "mystery")],
  categories,
  10
);
assert.deepEqual(ranked.map((r) => r.fix.id), ["c", "a", "d", "b", "e"], "weakest category first, unknown last");
assert.equal(ranked[0].categoryLabel, "Security");
assert.equal(ranked[0].categoryScore, 3.1);
assert.equal(ranked[4].categoryScore, null, "unknown category has no score");

assert.equal(prioritizeFixes([fix("a", "seo"), fix("b", "seo")], categories, 1).length, 1, "limit respected");
assert.deepEqual(prioritizeFixes([], categories), [], "no fixes, no output");
console.log("fix priority tests passed");
