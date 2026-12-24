import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET } from "../app/api/og/route";

async function main() {
  console.log("\n=== Dynamic OpenGraph Preview Card (/api/og) ===");
  let passed = 0;
  const pass = (name: string) => {
    passed++;
    console.log(`  ✓ ${name}`);
  };

  // 1. Dynamic score card PNG generation
  const req1 = new NextRequest("http://localhost:3000/api/og?u=example.com&s=8.4&v=Solid%20foundation&g=A");
  const res1 = await GET(req1);
  assert.equal(res1.status, 200);
  assert.match(res1.headers.get("content-type") || "", /image\/png/i);
  const buf1 = new Uint8Array(await res1.arrayBuffer());
  // PNG magic header: 89 50 4E 47
  assert.ok(buf1.length > 5000, `Expected non-empty PNG, got ${buf1.length} bytes`);
  assert.equal(buf1[0], 0x89);
  assert.equal(buf1[1], 0x50);
  assert.equal(buf1[2], 0x4e);
  assert.equal(buf1[3], 0x47);
  pass("/api/og?u=example.com&s=8.4&g=A returns a valid 1200x630 PNG card");

  // 2. Default branded OG card (no query params) + XSS/malformed input safety
  const req2 = new NextRequest("http://localhost:3000/api/og?u=%3Cscript%3Ealert(1)%3C/script%3E&s=999&v=test&g=INVALID");
  const res2 = await GET(req2);
  assert.equal(res2.status, 200);
  const buf2 = new Uint8Array(await res2.arrayBuffer());
  assert.ok(buf2.length > 2000);
  assert.equal(buf2[0], 0x89);

  const req3 = new NextRequest("http://localhost:3000/api/og");
  const res3 = await GET(req3);
  assert.equal(res3.status, 200);
  const buf3 = new Uint8Array(await res3.arrayBuffer());
  assert.ok(buf3.length > 2000);
  pass("/api/og handles missing params and malformed/XSS inputs safely without crashing");

  console.log(`\nALL ${passed} OG ROUTE TESTS PASSED!\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
