import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  CAPTCHA_ALPHABET,
  CAPTCHA_LENGTH,
  answerDigest,
  digestsMatch,
  generateCode,
  normalizeAnswer,
  renderCaptchaSvg,
} from "../lib/captcha";
import { ChallengeState, decideAttempt } from "../lib/captcha-store";
import {
  headBranchFor,
  parseAllowedRepos,
  parseAutoFixRequest,
  parseInstallationId,
  repoAllowed,
} from "../lib/auto-pr-policy";
import { POST as autoPrPost } from "../app/api/github/auto-pr/route";

const SECRET = "s".repeat(40);
const NOW = 1_800_000_000_000;

// Deterministic byte source. Cycles through `bytes` and returns `n` bytes per call.
function seq(bytes: number[]) {
  let i = 0;
  return (n: number) => Buffer.from(Array.from({ length: n }, () => bytes[i++ % bytes.length]));
}

function state(digest: string, overrides: Partial<ChallengeState> = {}): ChallengeState {
  return { digest, attempts: 0, used: false, expiresAtMs: NOW + 60_000, ...overrides };
}

async function run() {
  // ---- code generation ----
  const code = generateCode(seq([0, 1, 2, 3, 4, 5]));
  assert.equal(code.length, CAPTCHA_LENGTH);
  assert.equal(code, CAPTCHA_ALPHABET.slice(0, CAPTCHA_LENGTH), "bytes 0..5 map to the first six alphabet characters");
  for (const ch of generateCode(seq([9, 200, 17, 88, 143, 250, 3, 77]))) {
    assert.ok(CAPTCHA_ALPHABET.includes(ch), `generated char ${ch} must be in the alphabet`);
  }
  // Bytes at or above the rejection limit are skipped, not folded in with a modulo.
  assert.equal(generateCode(seq([255, 250, 0, 1, 2, 3, 4, 5])), CAPTCHA_ALPHABET.slice(0, CAPTCHA_LENGTH));
  assert.ok(!/[01IOL]/.test(CAPTCHA_ALPHABET), "look-alike characters are excluded");

  // ---- answer normalization ----
  assert.equal(normalizeAnswer(" ab c-2 3k "), "ABC23K");
  assert.equal(normalizeAnswer("ABC23"), null, "too short");
  assert.equal(normalizeAnswer("ABC23O"), null, "letter O is not in the alphabet");
  assert.equal(normalizeAnswer(123), null);
  assert.equal(normalizeAnswer(null), null);

  // ---- digests ----
  const d1 = answerDigest("ABC23K", "challenge-one-xyz", SECRET);
  assert.ok(digestsMatch(d1, answerDigest("ABC23K", "challenge-one-xyz", SECRET)));
  assert.ok(!digestsMatch(d1, answerDigest("ABC23K", "challenge-two-xyz", SECRET)), "digest is bound to the challenge id");
  assert.ok(!digestsMatch(d1, answerDigest("ABC23K", "challenge-one-xyz", "x".repeat(40))), "digest depends on the secret");
  assert.ok(!digestsMatch(d1, answerDigest("ABC23Z", "challenge-one-xyz", SECRET)));
  assert.throws(() => answerDigest("ABC23K", "challenge-one-xyz", "short"), /CAPTCHA_SECRET/);

  // ---- SVG rendering ----
  const svg = renderCaptchaSvg("ABC23K", seq([3, 9, 27, 81, 200, 17]));
  assert.ok(svg.startsWith("<svg"));
  assert.equal((svg.match(/<text /g) || []).length, CAPTCHA_LENGTH, "one glyph element per character");
  assert.equal(renderCaptchaSvg("<s>", seq([1])).includes("<s>"), false, "markup in the code is escaped");

  // ---- attempt state machine ----
  const digest = d1;
  // A right answer without a valid proof-of-work is a failed attempt, and it uses up the limit.
  const noPow = decideAttempt(state(digest), digest, true, NOW, false);
  assert.equal(noPow.verdict.ok, false, "missing proof-of-work fails even with the right answer");
  assert.equal(noPow.next.attempts, 1, "the failed proof counts as an attempt");
  assert.equal(noPow.next.used, false, "the challenge stays open until the limit");
  const withPow = decideAttempt(state(digest), digest, true, NOW, true);
  assert.equal(withPow.verdict.ok, true, "right answer with a valid proof passes");
  const wrong = answerDigest("WRONGX", "challenge-one-xyz", SECRET);

  let r = decideAttempt(state(digest), digest, true, NOW);
  assert.deepEqual(r.verdict, { ok: true }, "correct answer passes");
  assert.equal(r.next.used, true, "a passed challenge is consumed");
  r = decideAttempt(r.next, digest, true, NOW);
  assert.deepEqual(r.verdict, { ok: false, reason: "used" }, "a passed challenge can't be replayed");

  r = decideAttempt(state(digest), wrong, true, NOW);
  assert.deepEqual(r.verdict, { ok: false, reason: "wrong", attemptsLeft: 2 });
  r = decideAttempt(r.next, wrong, true, NOW);
  assert.deepEqual(r.verdict, { ok: false, reason: "wrong", attemptsLeft: 1 });
  r = decideAttempt(r.next, wrong, true, NOW);
  assert.deepEqual(r.verdict, { ok: false, reason: "locked" }, "third wrong answer burns the challenge");
  assert.equal(r.next.used, true);
  r = decideAttempt(r.next, digest, true, NOW);
  assert.deepEqual(r.verdict, { ok: false, reason: "used" }, "the right answer fails after the lock");

  // Two wrong answers and then the right one still passes (3 attempts allowed).
  let s = state(digest);
  s = decideAttempt(s, wrong, true, NOW).next;
  s = decideAttempt(s, wrong, true, NOW).next;
  assert.deepEqual(decideAttempt(s, digest, true, NOW).verdict, { ok: true });

  // No answer is a wrong attempt that consumes one of the 3 tries, and never passes.
  r = decideAttempt(state(digest), digest, false, NOW);
  assert.equal(r.verdict.ok, false, "no answer never passes");
  assert.equal(r.next.attempts, 1, "a missing answer uses up an attempt");

  // Expiry wins even for the right answer, and consumes the challenge.
  r = decideAttempt(state(digest, { expiresAtMs: NOW - 1 }), digest, true, NOW);
  assert.deepEqual(r.verdict, { ok: false, reason: "expired" });
  assert.equal(r.next.used, true);

  // ---- auto-PR policy ----
  const allowed = parseAllowedRepos(" zelvior/audityxe , Zelvior/Other, bad, a/b/c, ../x ,, ");
  assert.deepEqual([...allowed].sort(), ["zelvior/audityxe", "zelvior/other"]);
  assert.ok(repoAllowed(allowed, "zelvior", "audityxe"));
  assert.ok(!repoAllowed(allowed, "zelvior", "secret-repo"));
  assert.ok(!repoAllowed(allowed, "attacker", "audityxe"));
  assert.equal(parseAllowedRepos(undefined).size, 0, "no env means nothing is allowed");

  assert.equal(parseInstallationId("123456"), "123456");
  assert.equal(parseInstallationId("12a"), null);
  assert.equal(parseInstallationId(""), null);
  assert.equal(parseInstallationId(undefined), null);

  const valid = {
    captchaId: "challenge-one-xyz",
    captchaAnswer: "ABC23K",
    owner: "zelvior",
    repo: "audityxe",
    auditJobId: "Ab3dEf7hIj9kLm2nOp4q",
    auditToken: "0123456789abcdef".repeat(3),
  };
  const ok = parseAutoFixRequest(valid);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.baseBranch, "main", "base branch defaults to main");
    assert.equal(ok.value.auditJobId, valid.auditJobId);
  }
  assert.equal(parseAutoFixRequest(null).ok, false);
  assert.equal(parseAutoFixRequest([]).ok, false);
  assert.equal(parseAutoFixRequest({ ...valid, owner: "../etc" }).ok, false, "owner is validated");
  assert.equal(parseAutoFixRequest({ ...valid, captchaId: undefined }).ok, false, "captcha is required");
  assert.equal(parseAutoFixRequest({ ...valid, baseBranch: "main..evil" }).ok, false, "branch traversal rejected");
  assert.equal(parseAutoFixRequest({ ...valid, auditJobId: undefined }).ok, false, "audit reference is required");
  assert.equal(parseAutoFixRequest({ ...valid, auditToken: "short" }).ok, false, "malformed audit token rejected");
  // The client can no longer supply PR text or files; they are ignored, never trusted.
  const withFiles = parseAutoFixRequest({ ...valid, title: "x", files: [{ path: "../secrets", content: "x" }] });
  assert.ok(withFiles.ok, "extra fields are ignored");
  if (withFiles.ok) assert.equal("files" in withFiles.value, false);

  const branch = headBranchFor(new Date("2026-12-24T10:20:30.456Z"), "AB-12cd_ef99");
  assert.equal(branch, "audityxe/auto-fix-20261224-102030-ab12cdef");
  assert.match(branch, /^[a-z0-9\/_-]+$/);

  // ---- route fails closed when not configured (no Firestore is touched) ----
  for (const k of ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "AUTO_PR_ALLOWED_REPOS", "AUTO_PR_INSTALLATION_ID", "CAPTCHA_SECRET"]) {
    delete process.env[k];
  }
  const req = new NextRequest("https://audityxe.xyz/api/github/auto-pr", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(valid),
  });
  let res = await autoPrPost(req);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "UNCONFIGURED");

  process.env.GITHUB_APP_ID = "6406466";
  process.env.GITHUB_APP_PRIVATE_KEY = "not-a-real-key";
  process.env.AUTO_PR_ALLOWED_REPOS = "zelvior/audityxe";
  process.env.AUTO_PR_INSTALLATION_ID = "99";
  res = await autoPrPost(req);
  assert.equal(res.status, 503, "still fails closed without CAPTCHA_SECRET");
  assert.equal((await res.json()).code, "UNCONFIGURED");
  process.env.CAPTCHA_SECRET = SECRET;
  for (const k of ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "AUTO_PR_ALLOWED_REPOS", "AUTO_PR_INSTALLATION_ID", "CAPTCHA_SECRET"]) {
    delete process.env[k];
  }

  console.log("captcha + auto-PR policy tests passed");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
