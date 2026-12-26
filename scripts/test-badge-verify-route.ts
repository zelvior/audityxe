import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { signBadge } from "../lib/badge-signing";
import { GET } from "../app/api/badge/verify/route";

const SECRET = "t".repeat(40);
const url = (token?: string) =>
  new NextRequest(`https://audityxe.xyz/api/badge/verify${token === undefined ? "" : `?token=${encodeURIComponent(token)}`}`);

async function run() {
  // Not configured: fail closed with 503, never "valid".
  delete process.env.BADGE_SIGNING_SECRET;
  let res = await GET(url("x.y"));
  assert.equal(res.status, 503);

  process.env.BADGE_SIGNING_SECRET = SECRET;
  res = await GET(url());
  assert.equal(res.status, 400, "missing token is a 400");

  const token = signBadge({ host: "audityxe.xyz", score: 8.4, issuedAt: Date.now() }, SECRET);
  res = await GET(url(token));
  const ok = await res.json();
  assert.equal(res.status, 200);
  assert.equal(ok.valid, true);
  assert.equal(ok.host, "audityxe.xyz");
  assert.equal(ok.score, 8.4);
  assert.equal(res.headers.get("cache-control"), "no-store");

  const forged = token.slice(0, -2) + (token.endsWith("aa") ? "bb" : "aa");
  const bad = await (await GET(url(forged))).json();
  assert.deepEqual(bad, { valid: false, reason: "bad-signature" });

  process.env.BADGE_SIGNING_SECRET = "w".repeat(40);
  const wrongKey = await (await GET(url(token))).json();
  assert.equal(wrongKey.valid, false, "a badge from another secret is rejected");
  process.env.BADGE_SIGNING_SECRET = SECRET;

  const long = await GET(url("a".repeat(2001)));
  assert.equal(long.status, 400);
  console.log("ok  badge verify route: 503 unconfigured, 400 malformed, valid, forged, wrong key");
  console.log("\nBadge verify route tests passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
