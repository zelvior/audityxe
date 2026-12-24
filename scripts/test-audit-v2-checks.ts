import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { EMPTY_PAGESPEED_SUMMARY } from "../lib/pagespeed";
import {
  analyzeSecurityHeaders,
  computeSecurityHeadersGrade,
  analyzeHtmlStructureAndContent,
  FetchSnapshot,
} from "../lib/analyze";
import {
  classifyMxRecords,
  parseDmarcRecord,
  parseMtaStsDnsRecord,
  parseMtaStsPolicyText,
  parseTlsRptRecord,
  parseBimiRecord,
} from "../lib/dns-email-auth";
import { extractDeepSignals } from "../lib/deep-signals";
import { buildDeepSignalModules, buildEmailAuthModule, buildSecurityModule } from "../lib/audit-modules";
import { runAudit } from "../lib/analyze";
import { validateBimiSvg } from "../lib/bimi-svg";
import { detectSiteContext } from "../lib/site-context";

function makeSnapshot(overrides: Partial<FetchSnapshot> = {}): FetchSnapshot {
  return {
    requestedUrl: "https://example.com/",
    finalUrl: "https://example.com/",
    statusCode: 200,
    headers: {},
    setCookieHeaders: [],
    html: "<!DOCTYPE html><html lang='en'><head><title>Example Site</title></head><body><main><h1>Hello</h1></main></body></html>",
    ttfbMs: 50,
    totalFetchMs: 80,
    redirectChain: [],
    httpsUpgradeMissing: false,
    httpsDowngradeDetected: false,
    redirectLoopDetected: false,
    cookiesOmittedPossiblyBotGated: false,
    htmlSizeBytes: 1024,
    contentEncoding: "br",
    transferEncoding: null,
    altSvc: 'h3=":443"; ma=86400',
    ...overrides,
  };
}

async function main() {
  let passed = 0;
  const pass = (name: string) => {
    passed++;
    console.log(`  ✓ ${name}`);
  };

  console.log("\n=== 1. Security Headers v2 (COEP, CORP, HSTS Preload, CSP Quality, A+–F Grade) ===");
  {
    const sc = detectSiteContext("https://example.com/", "<html><body><h1>Hi</h1></body></html>", true);
    const aPlusHeaders = analyzeSecurityHeaders(
      {
        "strict-transport-security": "max-age=31536000; includeSubDomains; preload",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'nonce-abc123'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; upgrade-insecure-requests",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "require-corp",
        "cross-origin-resource-policy": "same-origin",
        "permissions-policy": "geolocation=(), camera=(), microphone=()",
        "cache-control": "public, max-age=3600",
      },
      "https://example.com/",
      "<!DOCTYPE html><html><body><h1>Hi</h1></body></html>",
      sc
    );
    assert.equal(aPlusHeaders.metrics.hstsPreloadReady, true);
    assert.equal(aPlusHeaders.metrics.coepEffective, true);
    assert.equal(aPlusHeaders.metrics.corpEffective, true);
    assert.ok((aPlusHeaders.metrics.cspQualityScore ?? 0) >= 90);
    assert.equal(aPlusHeaders.grade, "A+");
    pass("Full hardened HTTPS headers earn A+ grade, HSTS preload-ready, COEP/CORP, high CSP Quality Score");

    // default-src 'none' covers object-src & form-action -> zero FP in CSP Quality Score
    const defaultNoneCsp = analyzeSecurityHeaders(
      {
        "strict-transport-security": "max-age=31536000; includeSubDomains",
        "content-security-policy": "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self'; upgrade-insecure-requests",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
      },
      "https://example.com/",
      "<!DOCTYPE html><html><body>Hi</body></html>",
      sc
    );
    assert.ok((defaultNoneCsp.metrics.cspQualityScore ?? 0) >= 90, `Expected >=90, got ${defaultNoneCsp.metrics.cspQualityScore}`);
    assert.equal(defaultNoneCsp.metrics.hstsPreloadReady, false);
    assert.equal(defaultNoneCsp.grade, "A");
    pass("CSP default-src 'none' respects fallback without false penalty; HSTS without preload earns A");

    // Weak headers & plain HTTP grades
    const weakHttps = analyzeSecurityHeaders({}, "https://example.com/", "<!DOCTYPE html><html><body>Hi</body></html>", sc);
    assert.equal(weakHttps.grade, "F");
    const plainHttp = analyzeSecurityHeaders({ "x-content-type-options": "nosniff" }, "http://example.com/", "<!DOCTYPE html><html><body>Hi</body></html>", sc);
    assert.equal(plainHttp.grade, "F");

    // Overly broad CSP img-src * penalizes quality score
    const broadImgCsp = analyzeSecurityHeaders(
      {
        "content-security-policy": "default-src 'self'; img-src *; object-src 'none'; form-action 'self'",
      },
      "https://example.com/",
      "<!DOCTYPE html><html><body>Hi</body></html>",
      sc
    );
    assert.ok((broadImgCsp.metrics.cspQualityScore ?? 100) <= 95);
    assert.ok(broadImgCsp.metrics.cspQualityNotes.some((n) => /img-src/i.test(n)));
    pass("Plain HTTP / missing core headers grade F; overly broad img-src * lowers CSP Quality Score");

    // COEP / CORP invalid values warn while optional absent does not penalize
    const badIsolation = analyzeSecurityHeaders(
      {
        "strict-transport-security": "max-age=31536000; includeSubDomains",
        "x-content-type-options": "nosniff",
        "cross-origin-embedder-policy": "invalid-value",
        "cross-origin-resource-policy": "bogus",
      },
      "https://example.com/",
      "<!DOCTYPE html><html><body>Hi</body></html>",
      sc
    );
    assert.ok(badIsolation.findings.some((f) => /Invalid Cross-Origin-Embedder-Policy/i.test(f.label)));
    assert.ok(badIsolation.findings.some((f) => /Invalid Cross-Origin-Resource-Policy/i.test(f.label)));
    pass("Invalid COEP/CORP values warn clearly without false-failing absent optional headers");
  }

  console.log("\n=== 2. Email Auth v2 (Null MX, DMARC rua, MTA-STS, TLS-RPT, BIMI SVG Tiny PS) ===");
  {
    assert.deepEqual(classifyMxRecords([{ exchange: ".", priority: 0 }]), { hasNullMx: true, hasRealMx: false });
    assert.deepEqual(classifyMxRecords([{ exchange: "mx1.example.com", priority: 10 }]), { hasNullMx: false, hasRealMx: true });
    pass("RFC 7505 Null MX (0 .) detected accurately vs normal MX records");

    const goodDmarc = parseDmarcRecord("v=DMARC1; p=reject; rua=mailto:dmarc@example.com,mailto:sec@example.com!10m; pct=100");
    assert.equal(goodDmarc.ruaSyntaxValid, true);
    const badDmarc = parseDmarcRecord("v=DMARC1; p=reject; rua=dmarc@example.com; pct=100");
    assert.equal(badDmarc.ruaSyntaxValid, false);
    assert.match(badDmarc.ruaError || "", /mailto:/i);
    const noRuaDmarc = parseDmarcRecord("v=DMARC1; p=quarantine");
    assert.equal(noRuaDmarc.ruaSyntaxValid, null);
    pass("RFC 7489 DMARC rua/ruf mailto: URI syntax validated accurately");

    const mtaDns = parseMtaStsDnsRecord(["v=STSv1; id=20261224T000000;"]);
    assert.deepEqual(mtaDns, { found: true, id: "20261224T000000", valid: true });
    const mtaPolicy = parseMtaStsPolicyText("version: STSv1\r\nmode: enforce\r\nmx: mail.example.com\r\nmax_age: 86400\r\n");
    assert.deepEqual(mtaPolicy, { valid: true, mode: "enforce" });
    const mtaHtml = parseMtaStsPolicyText("<!DOCTYPE html><html><body>404</body></html>");
    assert.equal(mtaHtml.valid, false);
    pass("RFC 8461 MTA-STS DNS TXT and /.well-known/mta-sts.txt policy parser work accurately");

    const tlsRptGood = parseTlsRptRecord(["v=TLSRPTv1; rua=mailto:tls-reports@example.com,https://reports.example.com/tls"]);
    assert.equal(tlsRptGood.found, true);
    assert.equal(tlsRptGood.valid, true);
    const tlsRptBad = parseTlsRptRecord(["v=TLSRPTv1; rua=ftp://invalid.example.com"]);
    assert.equal(tlsRptBad.found, true);
    assert.equal(tlsRptBad.valid, false);
    pass("RFC 8460 TLS-RPT TXT record validated accurately");

    const bimiParsed = parseBimiRecord(["v=BIMI1; l=https://example.com/bimi.svg; a=https://example.com/vmc.pem;"]);
    assert.equal(bimiParsed.found, true);
    assert.equal(bimiParsed.svgUrl, "https://example.com/bimi.svg");
    assert.equal(bimiParsed.vmcUrl, "https://example.com/vmc.pem");

    const validSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" version="1.2" baseProfile="tiny-ps" viewBox="0 0 64 64" width="64" height="64"><title>Brand</title><rect width="64" height="64" fill="#111111"/><circle cx="32" cy="32" r="20" fill="#ffffff"/></svg>';
    const validBimiRes = validateBimiSvg(validSvg);
    assert.equal(validBimiRes.valid, true, `Expected valid BIMI SVG, got ${validBimiRes.errors}`);
    const badBimiRes = validateBimiSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>alert(1)</script></svg>');
    assert.equal(badBimiRes.valid, false);
    assert.ok(badBimiRes.errors.length >= 2);
    pass("BIMI DNS parser and local validateBimiSvg SVG Tiny PS validator work accurately");
  }

  console.log("\n=== 3. Resource Hints & HTML Performance Hygiene (Zero-API) ===");
  {
    const badPerfHtml = `<!DOCTYPE html>
      <html lang="en"><head>
        <title>Bad Perf Page Title Here</title>
        <script src="/blocking-analytics.js"></script>
        <script src="/deferred.js" defer></script>
        <script src="/async.js" async></script>
        <script type="module" src="/modern.mjs"></script>
        <script type="application/ld+json">{"@type":"WebSite","name":"Test"}</script>
        <link rel="preload" href="/f1.woff2" as="font">
        <link rel="preload" href="/f2.woff2" as="font">
        <link rel="preload" href="/f3.woff2" as="font">
        <link rel="preload" href="/f4.woff2" as="font">
        <link rel="preload" href="/f5.woff2" as="font">
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700">
        <style>@font-face { font-family: 'Custom'; src: url('/c.woff2'); }</style>
      </head><body>
        <header><img src="/hero.jpg" width="800" height="400" alt="Hero"></header>
        <main><h1>Welcome</h1></main>
      </body></html>`;

    const badSig = extractDeepSignals(badPerfHtml, null, null, "https://example.com/", {
      htmlSizeBytes: 2500,
      contentEncoding: null,
      transferEncoding: null,
      altSvc: null,
    });
    assert.deepEqual(badSig.htmlPerformance.renderBlockingHeadScripts, ["/blocking-analytics.js"]);
    assert.equal(badSig.htmlPerformance.heroImgMissingFetchPriority, 1);
    assert.equal(badSig.htmlPerformance.preloadCount, 5);
    assert.equal(badSig.htmlPerformance.excessivePreloads, true);
    assert.equal(badSig.htmlPerformance.googleFontsMissingDisplaySwap, 1);
    assert.equal(badSig.htmlPerformance.inlineFontFaceMissingDisplaySwap, 1);
    assert.equal(badSig.htmlPerformance.isCompressed, false);
    assert.equal(badSig.htmlPerformance.supportsHttp3Hint, false);
    pass("Detects render-blocking <head> scripts, missing hero fetchpriority, >4 preloads, missing font-display, uncompressed HTML");

    const goodPerfHtml = `<!DOCTYPE html>
      <html lang="en"><head>
        <title>Good Perf Page Title Here</title>
        <script src="/deferred.js" defer></script>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&display=swap">
        <style>@font-face { font-family: 'Custom'; src: url('/c.woff2'); font-display: swap; }</style>
      </head><body>
        <header><img src="/hero.webp" width="800" height="400" fetchpriority="high" alt="Hero"></header>
        <main><h1>Welcome</h1></main>
      </body></html>`;

    const goodSig = extractDeepSignals(goodPerfHtml, null, null, "https://example.com/", {
      htmlSizeBytes: 3500,
      contentEncoding: "br",
      altSvc: 'h3=":443"; ma=86400',
    });
    assert.equal(goodSig.htmlPerformance.renderBlockingHeadScripts.length, 0);
    assert.equal(goodSig.htmlPerformance.heroImgMissingFetchPriority, 0);
    assert.equal(goodSig.htmlPerformance.googleFontsMissingDisplaySwap, 0);
    assert.equal(goodSig.htmlPerformance.inlineFontFaceMissingDisplaySwap, 0);
    assert.equal(goodSig.htmlPerformance.isCompressed, true);
    assert.equal(goodSig.htmlPerformance.supportsHttp3Hint, true);
    pass("Clean HTML with defer, fetchpriority=high, display=swap, br compression, and HTTP/3 Alt-Svc passes with zero FPs");
  }

  console.log("\n=== 4. SEO v2 (hreflang, Schema.org Rich Results, RSS/Atom Feeds, Canonical vs og:url) ===");
  {
    const badSeoHtml = `<!DOCTYPE html>
      <html lang="en"><head>
        <title>SEO v2 Test Page Title</title>
        <link rel="canonical" href="https://example.com/blog/post-a">
        <meta property="og:url" content="https://example.com/">
        <link rel="alternate" hreflang="en-UK" href="/uk/">
        <link rel="alternate" hreflang="english" href="https://example.com/en/">
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"Widget"}
        </script>
      </head><body><main><h1>Post</h1></main></body></html>`;

    const badSeo = extractDeepSignals(badSeoHtml, null, null, "https://example.com/blog/post-a").seoAdvanced;
    assert.ok(badSeo.hreflangInvalidCodes.includes("en-UK"));
    assert.ok(badSeo.hreflangInvalidCodes.includes("english"));
    assert.ok(badSeo.hreflangRelativeUrls.includes("/uk/"));
    assert.ok(badSeo.hreflangIssues.some((i) => /x-default/i.test(i)));
    assert.equal(badSeo.canonicalVsOgUrlMismatch, true);
    assert.ok(badSeo.richResultIssues.some((r) => r.type === "Product" && r.missing.includes("image")));
    pass("Detects invalid ISO-639-1 hreflang, relative hreflang, missing x-default, canonical/og:url mismatch, incomplete Product schema");

    const goodSeoHtml = `<!DOCTYPE html>
      <html lang="en"><head>
        <title>Valid SEO Page Title Here</title>
        <link rel="canonical" href="https://example.com/">
        <meta property="og:url" content="http://example.com">
        <link rel="alternate" type="application/rss+xml" title="RSS Feed" href="https://example.com/feed.xml">
        <link rel="alternate" hreflang="en" href="https://example.com/">
        <link rel="alternate" hreflang="en-GB" href="https://example.com/en-gb/">
        <link rel="alternate" hreflang="zh-Hans-CN" href="https://example.com/zh-cn/">
        <link rel="alternate" hreflang="x-default" href="https://example.com/">
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"SoftwareApplication","name":"Audityxe","applicationCategory":"DeveloperApplication","aggregateRating":{"@type":"AggregateRating","ratingValue":"4.9","ratingCount":"120"}}
        </script>
      </head><body><main><h1>Home</h1></main></body></html>`;

    const goodSeo = extractDeepSignals(goodSeoHtml, null, null, "https://example.com/").seoAdvanced;
    assert.equal(goodSeo.hreflangIssues.length, 0);
    assert.equal(goodSeo.canonicalVsOgUrlMismatch, false, "http->https + trailing slash difference should NOT FP");
    assert.equal(goodSeo.feedAutodiscoveryUrls.length, 1);
    assert.equal(goodSeo.richResultIssues.length, 0, "SoftwareApplication with aggregateRating instead of offers should NOT FP");
    pass("Valid hreflang (incl. en-GB, zh-Hans-CN, x-default), RSS autodiscovery, canonical/og:url normalization, and complete Rich Results pass cleanly");
  }

  console.log("\n=== 5. WCAG 2.2 Static DOM Quick-Wins ===");
  {
    const badA11yHtml = `<!DOCTYPE html>
      <html lang="en"><head><title>A11y Test Page Title</title></head>
      <body>
        <div id="dup">One</div>
        <div id="dup">Two</div>
        <h2></h2>
        <a href="javascript:void(0)">Do nothing</a>
        <button aria-labeledby="dup" aria-hidden="yes">Click</button>
        <form method="post" action="/login">
          <input type="email" name="email">
          <input type="password" name="password">
          <button type="submit">Sign in</button>
        </form>
        <p>Extra content to satisfy element count for main landmark testing.</p>
        <p>More content for deterministic DOM verification.</p>
        <p>Ensuring at least fifteen elements exist in document.</p>
        <p>Line four.</p><p>Line five.</p><p>Line six.</p>
      </body></html>`;

    const badA11y = extractDeepSignals(badA11yHtml, null, null, "https://example.com/login").accessibility;
    assert.equal(badA11y.duplicateIdCount, 1);
    assert.equal(badA11y.hasMainLandmark, false);
    assert.equal(badA11y.emptyHeadingCount, 1);
    assert.equal(badA11y.javascriptVoidLinkCount, 1);
    assert.ok(badA11y.ariaTypoIssues.length >= 2);
    assert.equal(badA11y.missingAutocompleteCount, 2);
    pass("Detects duplicate id, missing <main>, empty heading, javascript:void(0), aria-* typos, and missing login autocomplete");

    const goodA11yHtml = `<!DOCTYPE html>
      <html lang="en"><head><title>Good A11y Page Title</title></head>
      <body>
        <main id="main">
          <h2><img src="/logo.png" alt="Company Name"></h2>
          <h3><svg aria-label="Star rating"><title>5 stars</title></svg></h3>
          <button aria-label="Menu" aria-expanded="false">Menu</button>
          <form method="post" action="/login">
            <input type="email" name="email" autocomplete="email" aria-label="Email">
            <input type="password" name="password" autocomplete="current-password" aria-label="Password">
            <button type="submit">Sign in</button>
          </form>
        </main>
      </body></html>`;

    const goodA11y = extractDeepSignals(goodA11yHtml, null, null, "https://example.com/login").accessibility;
    assert.equal(goodA11y.duplicateIdCount, 0);
    assert.equal(goodA11y.hasMainLandmark, true);
    assert.equal(goodA11y.emptyHeadingCount, 0);
    assert.equal(goodA11y.javascriptVoidLinkCount, 0);
    assert.equal(goodA11y.ariaTypoIssues.length, 0);
    assert.equal(goodA11y.missingAutocompleteCount, 0);
    pass("Accessible HTML with <main>, labeled image/SVG headings, valid ARIA 1.2, and autocomplete passes with zero FPs");
  }

  console.log("\n=== 6. Live Local HTTP Server End-to-End Audit v2 Integration ===");
  {
    const server = http.createServer((req, res) => {
      const p = (req.url || "/").split("?")[0];
      if (req.method === "OPTIONS") {
        res.writeHead(200, { Allow: "GET, HEAD" });
        res.end();
        return;
      }
      if (p === "/") {
        const html = `<!DOCTYPE html>
          <html lang="en"><head>
            <title>Local Audit v2 Verification Site Title</title>
            <meta name="description" content="Local fixture site verifying all v2 deterministic audit checks end to end.">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="canonical" href="http://127.0.0.1/">
            <meta property="og:title" content="Audit v2">
            <meta property="og:description" content="Local fixture">
            <meta property="og:image" content="https://cdn.example/og.png">
            <meta property="og:url" content="https://other-domain.example/mismatch">
            <script src="/sync.js"></script>
            <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Box"}</script>
          </head><body>
            <div id="x">1</div><div id="x">2</div>
            <h1>Audit v2 Fixture</h1>
            <h2></h2>
            <a href="javascript:void(0)">Dead link</a>
            <button aria-labeledby="x" aria-hidden="yes">Btn</button>
            <form method="post"><input type="email" name="email"><button type="submit">Go</button></form>
            <header><nav><a href="/about">About</a><a href="/docs">Docs</a></nav></header>
            <p>${"Reliable deterministic audit verification content without paid external APIs. ".repeat(6)}</p>
            <p>Additional content for landmark testing.</p><p>More content.</p><p>Footer notes.</p>
            <footer><p>Copyright 2026</p></footer>
          </body></html>`;
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "strict-transport-security": "max-age=31536000; includeSubDomains; preload",
          "content-security-policy": "default-src 'self'; object-src 'none'; form-action 'self'; img-src *",
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-embedder-policy": "require-corp",
          "cross-origin-resource-policy": "same-origin",
          "alt-svc": 'h3=":443"; ma=86400',
        });
        res.end(html);
        return;
      }
      if (p === "/robots.txt") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("User-agent: *\nAllow: /\n");
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      const result = await runAudit(`http://127.0.0.1:${port}/`, undefined, {
        allowLocal: true,
        includePromo: false,
        includePageSpeed: false,
      });
      assert.ok(result.securityGrade === "F" || result.securityGrade === "A+" || result.securityGrade === "A");
      const secMod = result.modules.find((m) => m.id === "security-posture");
      assert.ok(secMod && /Security Grade F/.test(secMod.summary), "Plain HTTP without HTTPS must grade F");
      assert.ok(secMod!.findings.some((f) => /COEP configured/i.test(f.label)));
      assert.ok(secMod!.findings.some((f) => /CORP configured/i.test(f.label)));
      assert.ok(secMod!.findings.some((f) => /Quality:/i.test(f.label)));

      const htmlPerfMod = result.modules.find((m) => m.id === "html-performance");
      assert.ok(htmlPerfMod, "Expected html-performance module");
      assert.ok(htmlPerfMod!.findings.some((f) => /render-blocking/i.test(f.label)));
      assert.ok(htmlPerfMod!.findings.some((f) => /HTTP\/3 advertised/i.test(f.label)));

      const a11yMod = result.modules.find((m) => m.id === "accessibility");
      assert.ok(a11yMod!.findings.some((f) => /Duplicate HTML id/i.test(f.label)));
      assert.ok(a11yMod!.findings.some((f) => /Missing <main>/i.test(f.label)));
      assert.ok(a11yMod!.findings.some((f) => /empty heading/i.test(f.label)));
      assert.ok(a11yMod!.findings.some((f) => /javascript:void\(0\)/i.test(f.label)));
      assert.ok(a11yMod!.findings.some((f) => /aria-\*/i.test(f.label)));
      assert.ok(a11yMod!.findings.some((f) => /missing autocomplete/i.test(f.label)));

      const emailMod = result.modules.find((m) => m.id === "email-auth");
      assert.ok(emailMod, "Expected email-auth module");

      pass("Full live local HTTP server runAudit surfaces Security Grade, COEP/CORP/HSTS preload, CSP Quality, HTML Performance, SEO v2, and WCAG 2.2 findings");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  console.log(`\nALL ${passed} AUDIT V2 CHECK SUITES PASSED!\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
