import assert from "node:assert/strict";
import {
  AutoPrDraft,
  captchaImageSrc,
  defaultPrBody,
  parseRepoInput,
  validateDraft,
} from "../lib/auto-pr-client";

const good: AutoPrDraft = {
  owner: "zelvior",
  repo: "audityxe",
  baseBranch: "main",
  title: "Fix headers",
  body: "",
  files: [{ path: "public/_headers", content: "/*\n  X-Frame-Options: DENY\n" }],
};

assert.deepEqual(validateDraft(good, "ABC23K"), [], "a complete draft has no problems");
assert.deepEqual(validateDraft(good, " abc-23k "), [], "captcha input is normalized");

assert.deepEqual(parseRepoInput("zelvior/audityxe"), { owner: "zelvior", repo: "audityxe" });
assert.deepEqual(parseRepoInput("https://github.com/zelvior/audityxe.git/"), { owner: "zelvior", repo: "audityxe" });
assert.equal(parseRepoInput("zelvior"), null);
assert.equal(parseRepoInput("a/b/c"), null);
assert.equal(parseRepoInput("-bad/repo"), null, "owner can't start with a dash");
assert.equal(parseRepoInput("zelvior/.."), null);

assert.ok(validateDraft({ ...good, owner: "", repo: "" }, "ABC23K").some((e) => /repository/.test(e)));
assert.ok(validateDraft({ ...good, title: "   " }, "ABC23K").some((e) => /title/.test(e)));
assert.ok(validateDraft({ ...good, files: [] }, "ABC23K").some((e) => /at least one file/.test(e)));
assert.ok(validateDraft({ ...good, files: Array.from({ length: 21 }, (_, i) => ({ path: `f${i}.txt`, content: "x" })) }, "ABC23K").some((e) => /at most 20/.test(e)));
assert.ok(validateDraft({ ...good, files: [{ path: "../etc/passwd", content: "x" }] }, "ABC23K").some((e) => /path/.test(e)));
assert.ok(validateDraft({ ...good, files: [{ path: "/abs", content: "x" }] }, "ABC23K").some((e) => /path/.test(e)));
assert.ok(validateDraft({ ...good, files: [{ path: "a.txt", content: "   " }] }, "ABC23K").some((e) => /empty/.test(e)));
assert.ok(validateDraft({ ...good, files: [{ path: "a.txt", content: "x".repeat(200_001) }] }, "ABC23K").some((e) => /too large/.test(e)));
assert.ok(validateDraft(good, "").some((e) => /captcha/.test(e)), "no captcha answer is an error");
assert.ok(validateDraft(good, "ABC23").some((e) => /captcha/.test(e)), "short captcha answer is an error");
assert.ok(validateDraft(good, "ABC23O").some((e) => /captcha/.test(e)), "letter O isn't a valid captcha character");

const src = captchaImageSrc('<svg onload="alert(1)"><text>A</text></svg>');
assert.ok(src.startsWith("data:image/svg+xml;charset=utf-8,"));
assert.ok(!src.includes("<svg"), "markup is percent-encoded, never raw");

const body = defaultPrBody("example.com", ["Missing HSTS", "Missing CSP"]);
assert.ok(body.includes("- Missing HSTS"));
assert.ok(body.includes("The bot does not merge."));
assert.ok(defaultPrBody("x.com", []).includes("See the audit report"));

console.log("auto-PR client helper tests passed");
