import assert from "node:assert/strict";
import { captchaImageSrc, leadingZeroBits, parseRepoInput, solvePow, validateAutoFixForm } from "../lib/auto-pr-client";
import { powValid } from "../lib/captcha";
import { buildAutoFixPlan, FIX_PLAN_PATH } from "../lib/auto-pr-plan";
import type { AuditResult } from "../lib/types";

assert.deepEqual(validateAutoFixForm("zelvior/audityxe", "main", "ABC23K"), [], "a complete form has no problems");
assert.deepEqual(validateAutoFixForm("zelvior/audityxe", "main", " abc-23k "), [], "captcha input is normalized");

assert.deepEqual(parseRepoInput("zelvior/audityxe"), { owner: "zelvior", repo: "audityxe" });
assert.deepEqual(parseRepoInput("https://github.com/zelvior/audityxe.git/"), { owner: "zelvior", repo: "audityxe" });
assert.equal(parseRepoInput("zelvior"), null);
assert.equal(parseRepoInput("a/b/c"), null);
assert.equal(parseRepoInput("-bad/repo"), null, "owner can't start with a dash");
assert.equal(parseRepoInput("zelvior/.."), null);

assert.ok(validateAutoFixForm("", "main", "ABC23K").some((e) => /repository/.test(e)));
assert.ok(validateAutoFixForm("zelvior/audityxe", "main..x", "ABC23K").some((e) => /branch/.test(e)));
assert.ok(validateAutoFixForm("zelvior/audityxe", "main", "").some((e) => /captcha/.test(e)), "no captcha answer is an error");
assert.ok(validateAutoFixForm("zelvior/audityxe", "main", "ABC23").some((e) => /captcha/.test(e)), "short answer is an error");
assert.ok(validateAutoFixForm("zelvior/audityxe", "main", "ABC23O").some((e) => /captcha/.test(e)), "letter O isn't a valid captcha character");

const src = captchaImageSrc('<svg onload="alert(1)"><text>A</text></svg>');
assert.ok(src.startsWith("data:image/svg+xml;charset=utf-8,"));
assert.ok(!src.includes("<svg"), "markup is percent-encoded, never raw");

// Plan builder: files come only from the audit's own fixes.
const base = {
  url: "example.com",
  overall: 4,
  fixes: [
    {
      id: "fix-1",
      category: "Security",
      target: "Web Server",
      problem: "Missing HSTS header.",
      evidence: "No Strict-Transport-Security",
      fix: "Send HSTS on every response.",
      snippet: "add_header Strict-Transport-Security \"max-age=31536000\" always;",
      language: "nginx",
    },
    { id: "fix-2", category: "SEO", target: "Head", problem: "No meta description.", evidence: "", fix: "Add one.", snippet: "", language: "html" },
  ],
} as unknown as AuditResult;

const plan = buildAutoFixPlan(base);
assert.ok(plan);
assert.equal(plan!.files.length, 1, "one generated file");
assert.equal(plan!.files[0].path, FIX_PLAN_PATH);
assert.ok(plan!.files[0].content.includes("## 1. Missing HSTS header."));
assert.ok(plan!.files[0].content.includes("add_header Strict-Transport-Security"));
assert.ok(plan!.body.includes("The bot does not merge."));
assert.equal(buildAutoFixPlan({ ...base, fixes: [] } as unknown as AuditResult), null, "no fixes, no PR");

// A snippet containing backticks can't close the generated fence early.
const tricky = buildAutoFixPlan({ ...base, fixes: [{ ...base.fixes[0], snippet: "a ``` b" }] } as unknown as AuditResult);
assert.ok(tricky!.files[0].content.includes("````nginx"), "fence is longer than the snippet's backticks");

// Proof-of-work: the client solver's output must pass the server check, and nothing else.
assert.equal(leadingZeroBits(new Uint8Array([0x00, 0x0f])), 12);
assert.equal(leadingZeroBits(new Uint8Array([0x80])), 0);
const nonce = "0123456789abcdef0123456789abcdef";
solvePow(nonce, 12).then((solution) => {
  assert.ok(powValid(nonce, solution, 12), "solver output verifies on the server");
  assert.equal(powValid(nonce, "zz-bad", 12), false, "non-alphanumeric solutions are rejected");
  assert.equal(powValid(nonce, "0", 40), false, "an answer that misses the difficulty is rejected");
  assert.equal(powValid("short", solution, 12), false, "malformed nonce rejected");
  assert.equal(powValid(nonce, "a b", 12), false, "solution charset is checked");
  console.log("auto-PR client and plan tests passed");
});
