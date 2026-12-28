<div align="center">

# Audityxe

**Build better. Launch faster.**
Instant, evidence-based website audits — every score backed by a real, live check.

[![CI](https://github.com/zelvior/audityxe/actions/workflows/ci.yml/badge.svg)](https://github.com/zelvior/audityxe/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/audityxe-cli.svg)](https://www.npmjs.com/package/audityxe-cli)
[![npm downloads](https://img.shields.io/npm/dm/audityxe-cli.svg)](https://www.npmjs.com/package/audityxe-cli)
[![License](https://img.shields.io/badge/ACOL-1.0-blue.svg)](./LICENSE.md)

[Live app](https://audityxe.xyz) · [Methodology](https://audityxe.xyz/methodology) · [Sample report](https://audityxe.xyz/sample-report) · [Changelog](https://audityxe.xyz/changelog)

<p>
<a href="https://viberank.dev/apps/Audityxe" target="_blank" rel="noopener noreferrer"><img src="https://viberank.dev/badge?app=Audityxe&theme=dark" alt="Audityxe on VibeRank" /></a>
<a href="https://programmerneeds.com/tools/audityxe-a2486b?utm_source=maker-site&utm_medium=badge&utm_campaign=audityxe-a2486b" target="_blank" rel="noopener"><img src="https://programmerneeds.com/api/badge/audityxe-a2486b?v=9" alt="Find Audityxe on ProgrammerNeeds" width="220" height="54" /></a>
<a href="https://www.producthunt.com/products/audityxe?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-audityxe" target="_blank" rel="noopener noreferrer"><img alt="Audityxe - Build better. Launch faster. | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1256500&theme=neutral&t=1789932465351" /></a>
<a href="https://websitelaunches.com/site/audityxe.xyz" target="_blank" rel="noopener"><img src="https://websitelaunches.com/badge/audityxe.xyz.svg?theme=dark" alt="Established online - Public launch record" width="255" height="55" /></a>
<a href="https://kittylaunch.com/p/audityxe?utm_source=badge" target="_blank" rel="noopener">
  <img src="https://kittylaunch.com/api/public/badges/launch_badge.svg?style=pill&theme=dark" width="296" alt="Audityxe — Verified by KittyLaunch" data-kittylaunch-badge="1" />
</a>
</p>

[Discord](https://discord.gg/UQfzQzymc) · [Dev.to write-up](https://dev.to/zelvior/why-i-built-audityxe-a-deterministic-website-audit-engine-5011) · [npm](https://npmjs.com/~zelnpm) · [ORCID](https://orcid.org/0009-0009-2376-367X) · [Linktree](https://linktr.ee/zelvior)

</div>

---

> **This is the original work of [Zelvior](mailto:zelvior@proton.me), open-sourced at
> [github.com/zelvior/audityxe](https://github.com/zelvior/audityxe).**
> Licensed under the custom [Audityxe Custom Open-Source License](./LICENSE.md) — free to use,
> modify, and self-host for personal use, provided Zelvior is always credited as the original
> author with a link back to the canonical repository. **Redistributing to others or the public
> requires paying Zelvior a fixed, non-negotiable 35% revenue share** (Section 1B) — the software
> is provided **as-is**, with no warranty, and Zelvior is **not responsible for anything** arising
> from its use. Read `LICENSE.md` in full before forking, deploying, or redistributing.

---

## Table of contents

- [What Audityxe is](#what-audityxe-is)
- [What makes it different](#what-makes-it-different)
- [Audit engine: what actually gets checked](#audit-engine-what-actually-gets-checked)
- [Scoring model](#scoring-model)
- [Exports](#exports)
- [Background audit jobs & notifications](#background-audit-jobs--notifications)
- [Audit insights, competitors & auto-PR](#audit-insights-competitors--auto-pr)
- [CLI, GitHub Action & API](#cli-github-action--api)
- [Tech stack](#tech-stack)
- [SEO & discoverability](#seo--discoverability)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [PageSpeed Insights (Lighthouse) setup](#pagespeed-insights-lighthouse-setup)
- [Payments (NOWPayments)](#payments-nowpayments)
- [Redeem codes](#redeem-codes)
- [Showcase](#showcase)
- [Site Crawl module](#site-crawl-module)
- [Project structure](#project-structure)
- [Plans and limits](#plans-and-limits)
- [Design system](#design-system)
- [Scripts](#scripts)
- [Deploying](#deploying)
- [Contributing](#contributing)
- [Roadmap](#roadmap)
- [Security](#security)
- [Credits](#credits)
- [License](#license)

---

## What Audityxe is

Paste in a URL. Audityxe fetches the live page, scores it across six categories plus a large
multi-area deep audit, attaches **real evidence** to every finding, hands back exact code fixes for
the weakest spots, and packages the result into shareable social copy, a downloadable banner, an
embeddable badge, and PDF/JSON/Markdown exports.

No crawl queue, no "results in 24 hours", no account required for your first audit.

## What makes it different

| | Typical audit tool | Audityxe |
|---|---|---|
| **Data source** | Cached scans, screenshots, or an LLM guessing from a page description | Real HTTP requests made the moment you click Analyze |
| **Reproducibility** | Score drifts between runs | Deterministic — same page, same score |
| **Evidence** | "Improve your SEO" | The exact header, tag, DNS record, or selector that triggered the finding |
| **Limits** | Silently omits what it can't measure | States explicitly what it couldn't check, and excludes it from scoring |
| **Storage** | Full reports retained server-side | Nothing stored beyond a domain + score + date for the badge |

## Audit engine: what actually gets checked

Every check below runs for free, with no paid third-party API, on every audit.

<details>
<summary><strong>SEO &amp; crawlability</strong></summary>

- Title tag presence, length, and **duplicate `<title>` detection**
- Meta description presence and truncation risk
- Canonical tag presence and **duplicate/conflicting canonical detection**
- Heading hierarchy (single H1, logical H2/H3 order, duplicate heading text)
- `robots.txt` — fetched live: existence, rules, blanket-disallow detection, sitemap cross-reference
- `sitemap.xml` — validity, URL count, freshness
- Open Graph + Twitter Card completeness (`og:image` verified live, `twitter:creator`, `twitter:image`, `fb:app_id`)
- JSON-LD structured data — parsed, validated, and typed (Organization, Product, Article, FAQPage, BreadcrumbList, LocalBusiness, WebSite)
- Broken internal links (live-sampled, not assumed)
</details>

<details>
<summary><strong>AI Search &amp; Agent Optimization (AIO / AEO / GEO / LLMO / AI SEO / LLM SEO / AAO / ACO)</strong></summary>

Six industry buzzwords (AIO, AEO, GEO, LLMO, "AI SEO", "LLM SEO") for the same underlying question —
is this site discoverable and citable by AI systems — checked together in one module instead of
split into duplicate cards, plus AAO/ACO (AI Agent/Automation Optimization): can an *autonomous
agent*, not just a chat answer-engine, actually navigate and act on the page. Three distinct
questions in total:

**Crawl access (GEO):**
- Named AI crawler blocking in `robots.txt` (GPTBot, ChatGPT-User, ClaudeBot, Claude-Web, anthropic-ai, PerplexityBot, Google-Extended, CCBot, Bytespider, Applebot-Extended)
- `llms.txt` presence and whether it has real content
- **`X-Robots-Tag` HTTP header** indexing blocks — invisible to any checker that only reads HTML
- Conflicts between the header-level and meta-tag-level robots directives
- `noai` / `noimageai` AI-training opt-out signals

**Content shape (AEO/AIO/LLMO):**
- `FAQPage`, `HowTo`, and `Speakable` structured data — the most directly citable schema types
- `Organization` entity/author schema — AI systems weigh a named, attributable source when citing
- Headings phrased as a direct question ("How does X work?") vs. a label ("How It Works") — the
  question form is what answer engines actually pull from
- A concise, self-contained paragraph immediately after the page's first heading — the
  definition-first pattern that's easy to extract without synthesis

**Agent-readiness (AAO/ACO):**
- ARIA landmark roles (`navigation`/`main`/`banner`/etc.) — gives an automation agent a structural
  map instead of forcing it to parse visual layout
- Programmatic form-input labeling — whether an autonomous agent can reliably fill this site's forms
</details>

<details>
<summary><strong>Conversion Rate Optimization (CRO)</strong></summary>

- CTA element count and above-the-fold CTA presence
- Lead-capture form presence and length (long forms measurably hurt completion)
- Direct `tel:`/`mailto:` contact links
- Mobile viewport correctness (a large share of conversions happen on mobile)
- Trust signals: `Organization` schema, `Review`/`AggregateRating` schema
</details>

<details>
<summary><strong>TTFB (Time to First Byte)</strong></summary>

- Graded against Google's official Core Web Vitals thresholds (good &lt;800ms, needs improvement
  &lt;1800ms, poor &ge;1800ms) rather than the looser bands used elsewhere in the Performance module
- Redirect-hop overhead called out separately, since a single-request measurement doesn't fully
  capture the extra round-trips a redirect chain adds to real-world TTFB
</details>

<details>
<summary><strong>Security &amp; headers</strong></summary>

- Full security header audit: CSP (including `unsafe-inline`/`unsafe-eval`/wildcard strength analysis), HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, COOP/COEP/CORP, Clear-Site-Data
- Per-cookie `Secure` / `HttpOnly` / `SameSite` flags, session vs persistent, tracking-cookie heuristics
- CORS misconfiguration (wildcard origin, wildcard + credentials)
- Mixed content detection
- Server/`X-Powered-By` version disclosure
- Dangerous HTTP methods (safe, read-only probing)
- Exposed `.env`, `.git`, and config-file scanning
- Directory listing detection
- Subresource Integrity coverage on cross-origin scripts and stylesheets
- Publicly exposed JavaScript source maps
- `target="_blank"` tabnabbing risk (missing `rel="noopener"`)
- Forms posting to insecure (`http://`) endpoints
- **CAA DNS records** — which Certificate Authorities are permitted to issue certs for the domain
</details>


<details>
<summary><strong>TLS &amp; DNS</strong></summary>

- Live TLS handshake: protocol version, cipher, issuer, validity window, days-to-expiry, self-signed detection, hostname match, SAN count, key type/size, weak-protocol flagging
- **SPF, DKIM, DMARC** email authentication records
- **DNSSEC** validation
- **CAA** certificate-issuance restriction records
- **Subdomain takeover** detection against 20+ known vulnerable service fingerprints
- Nameserver redundancy / zone health
- `security.txt` vulnerability disclosure policy
</details>

<details>
<summary><strong>Accessibility</strong></summary>

- Image `alt` coverage, plus generic/placeholder alt-text detection
- Form input label association
- Button and link accessible names
- **Generic link text** detection ("click here", "read more")
- **Keyboard focus visibility** — flags CSS suppressing the focus outline with no visible replacement
- Skip-to-content link presence
- `<html lang>` declaration
- Landmark regions (`header` / `nav` / `main` / `footer`) and content sectioning
- Positive `tabindex` misuse, `aria-hidden` on root elements
- `<iframe>` titles
- Color-contrast heuristics
</details>

<details>
<summary><strong>Performance &amp; mobile</strong></summary>

- Real browser-rendered Lighthouse pass via Google PageSpeed Insights (Core Web Vitals: LCP, CLS, TBT, FCP, Speed Index) — Pro plan, weekly-capped on the shared key, unlimited with your own PSI key
- **Real-User Experience (CrUX)** — aggregated Core Web Vitals from real Chrome users over the past 28 days, straight from Google's Chrome UX Report dataset. Unlike the Lighthouse pass above, this runs for **every plan**, not just Pro — it's a separate, much lighter API call (a dataset lookup, not a full simulated browser run), so it isn't gated behind the same weekly cap. Needs `CRUX_API_KEY` (or reuses `PAGESPEED_API_KEY`/a user's own PSI key) — see [Environment variables](#environment-variables). Degrades cleanly (and invisibly, not as an error) when no key is configured, or when a given site simply doesn't have enough real Chrome traffic for Google to publish data on
- **Render Proof** — the actual Chrome screenshot(s) Lighthouse captures, embedded in the report. Two independent captures (mobile viewport from the primary pass, desktop viewport from a small parallel best-effort call) are fetched, and the viewer's own device picks which renders via CSS — a phone gets the sharp native mobile capture, a desktop visitor gets the larger, higher-resolution desktop one, instead of one fixed low-res image stretched to fit everyone
- Compression, cache headers, image format/sizing/lazy-loading, inline-base64 bloat
- Render-blocking resources, web-font weight
- Viewport configuration, tap-target sizing, responsive-class signals
- Apple touch icons, web app manifest, Safari mask-icon
</details>

<details>
<summary><strong>Content, UX &amp; intelligence</strong></summary>

- Flesch-Kincaid readability grade, reading time, duplicate heading detection
- Legal &amp; trust page detection (privacy, terms, contact, refund, etc.) scored against detected site type
- Monetization signals (ad networks, affiliate links, payment processors, donation platforms, cart/checkout, pricing)
- Technical stack fingerprinting (framework, CMS, hosting, analytics, tag managers, chat widgets)
- **AI-generated / "vibe-coded" pattern detection** — emoji-heavy headings, buzzword density, em-dash frequency, stock gradient/blur/grain patterns, default font pairings, lorem ipsum
- Multi-page same-origin crawl: internal link graph, orphan pages, extended broken-link coverage
- HTML validity: doctype, duplicate IDs, deprecated tags, div-ratio, comment volume
</details>

## Scoring model

Scores are **deterministic**, not model-generated.

- Each finding is `pass` / `warn` / `fail`, with a severity (`critical` / `high` / `medium` / `low`).
- A module's 0–10 score is `10 − (weighted severity loss / scored findings) × 10`.
- **Unverifiable findings never affect the score.** If a DNS lookup times out or PageSpeed Insights
  fails, that's recorded as "we couldn't check this" and excluded from the math — it is *not*
  scored as a failure.
- If **every** finding in a module is unverifiable, the module reports **`—` (not scored)** rather
  than inventing a number from zero data.
- `critical` findings force a module to `critical` status regardless of the arithmetic.

**Strict by design, not just by accident.** Both the module-level engine above and the 6
top-level category scores (`lib/analyze.ts`'s `scoreFromSignals`) are deliberately weighted so a
mediocre site can't coast to a high number just because no single check was catastrophic:

- Severity weights (`critical`/`high`/`medium`/`low`) cost more per finding than they used to — a
  module doesn't need two independently severe problems before its status escalates to
  `critical`; one `high` finding alongside any other failed/warned check is now enough.
- `critical`/`warning` status caps the displayed score lower (2.9/10 and 6.9/10 respectively) so
  a flagged module can never render as a number that could pass for "mostly fine."
- The 6 category scores (Messaging, UI/UX, CRO, SEO, Brand, Security) all start from a lower base
  and apply **hard score ceilings** for the failures that make the rest of the checklist moot —
  no HTTPS at all, `robots.txt` disallowing every crawler, a missing responsive viewport, an
  HTTPS→HTTP downgrade mid-redirect, or zero CTAs anywhere on the page. Each of those caps the
  relevant category's score outright, regardless of how well everything else scores.

Every result also has an optional **vector view** — the same 6 category scores plotted as a radar
chart (`components/VectorMetricsVisualizer.tsx`), toggleable right under the score bars. It reads
directly from the same `categories` array the bars render, so it's never a separate/approximate
number — nudge a category's score and the shape moves with it.

## Exports

| Format | Contents |
|---|---|
| **PDF** | Full branded report — score donut, category radar/vector-metrics chart, module-status donut, fail-severity pie chart, findings-by-outcome stacked bar, category breakdown, every module and finding with evidence, Lighthouse lab + field data, embedded render screenshot |
| **JSON** | Complete machine-readable payload (`schemaVersion` field for forward compatibility) — every module, finding, severity, confidence, and evidence string, plus a `summary` block (module/finding/severity counts) and the banner design (always included, with an `aiGenerated` flag, not hidden behind the promo lock the way it briefly was) |
| **Markdown** | Copy-to-clipboard / download, for pasting into GitHub Issues, Notion, or a PR |
| **Badge** | Embeddable "Audited by Audityxe" SVG badge with live verification |
| **Social** | Auto-generated X/LinkedIn post copy and a downloadable share banner |

## Abuse protection

Layered, server-enforced protection in `lib/abuse/` (all state in server-only Firestore
collections `abuse_*`; raw IPs/fingerprints are never stored — only HMACs):

- **Device identity** — `lib/device-client.ts` keeps a redundant id in cookie + localStorage +
  IndexedDB (self-healing, majority vote) and the server issues a signed **HttpOnly** cookie
  (`ax_dtk`) as a tamper-proof fourth copy. Ids are server-minted; a client-supplied id is only
  honoured if the signed cookie agrees or its stored hardware parts match.
- **Browser fingerprint** — hashed canvas (with anti-fingerprint-noise detection), WebGL
  vendor/renderer/params, audio, fonts, screen, math, locale/timezone/hardware, plus automation
  signals (webdriver, headless UA, automation globals, software renderer, patched native APIs).
  Server cross-checks the declared UA/language against the real request headers.
- **Account / device / IP graph** — every registration links account <-> device <-> network
  (`/api/device/register`, called by `components/DeviceGuard.tsx`); the admin page
  (`/admin?section=abuse`) renders it and finds rings, ban evasion and account farming.
- **Risk scoring** (`lib/abuse/risk.ts`, pure + unit-tested) -> low / medium / high / critical.
  Higher risk shrinks rate limits; critical blocks.
- **Rate limits & quotas** — per-IP (IPv6 collapsed to /64), per-device and per-account
  fixed-window counters on audit, bulk, redeem and payment routes, scaled by risk.
- **Device-bound trial** — free-plan audits are shared across every account on a device, a
  fingerprint+IP pair, and (looser) a network, so extra accounts or cleared storage don't multiply
  free audits. Paid plans are unaffected.
- **Auto ban / auto unban** — strike points (rate-limit hammering, SSRF probing of internal
  addresses, ban evasion, account farming, critical risk) trip an escalating **temporary** ban
  (1h -> 24h -> 7d -> 30d) on the account, its device, fingerprint and (if unshared) IP, and on
  accounts farmed on the same device. Auto-bans expire by themselves; admins can unban in one
  click (also lifts linked auto-bans). Permanent bans are admin-only.
- **Admin safety** — verified `ADMIN_EMAILS` accounts bypass every control, can't be banned or
  suspended by any code path (including by UID), and any device/IP an admin has used is never
  auto-banned.
- **Fail-open** — an internal error in the abuse engine never blocks a real user. Roll out with
  `ABUSE_MODE=monitor` first (see `.env.example`).

## Background audit jobs & notifications

A real-browser Lighthouse pass or a deep multi-hop crawl can take long enough that staying on the
page for it is a real cost — the **"Run in the background — let me leave this page or close the
tab"** checkbox (shown whenever one of those is requested) exists for that.

- `POST /api/audit/start` creates a Firestore-backed job document (`lib/audit-jobs.ts`) and hands
  the actual analysis to [`@vercel/functions`'s `waitUntil()`](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil),
  which keeps the underlying serverless function alive past the point the HTTP response is sent —
  independent of whether the requesting browser tab is still open. (Next.js's own `after()` isn't
  used here: this project is pinned to Next 14.2, where `after()` hadn't been stabilized yet and
  there's no `unstable_after` to fall back to either — `waitUntil` is the framework-independent
  primitive Vercel's runtime provides for exactly this case.)
- `GET /api/audit/status/[jobId]` (token-protected — a job ID alone isn't enough to read someone
  else's result) is polled every few seconds for live progress and the final result.
- The audit engine itself (`lib/analyze.ts`) reports real checkpoints as it actually reaches them
  via an `onProgress` callback — not a simulated step list — which the live-preview iframe overlays
  directly on top of the site being audited.
- **Audit-complete notifications are required, not opt-in.** Onboarding includes a mandatory
  notification step (`/onboarding/notifications`, also the last step of the home-page onboarding
  modal), and `components/PushGate.tsx` sends any signed-in, verified account without notification
  permission to that step. Each account's browser subscriptions are stored per user
  (`pushSubscriptions/{uid}`, re-synced on every session), and `lib/push.ts` sends a real Web Push
  message to all of them every time an audit completes — quick, background, or bulk — so it works
  even with every tab closed. Tapping a background-audit notification reopens that result
  (`/?job=…&token=…`). Requires the `WEB_PUSH_VAPID_*` env vars below; if unset (or the browser can't
  do push, e.g. iOS Safari outside an installed PWA) the requirement is skipped rather than locking
  anyone out.
- Job documents are short-lived working data, not the permanent audit-history feature
  (`lib/audit-log.ts` already covers that) — `/api/cron/cleanup-jobs` prunes anything past its 24h
  TTL every few hours.

## Audit insights, competitors & auto-PR

Every audit result now comes with more than a score:

- **Score history** records each audit in your browser (localStorage) and shows the trend as a sparkline. Nothing is sent to or stored on our servers, so the zero-retention policy for audit results still holds.
- **Agent readiness** (`GET /api/readiness?url=`) checks robots.txt, llms.txt, sitemap, JSON-LD, OpenAPI, and MCP discovery, then scores them 0–100 with per-crawler access. It runs only when you click the button, and it is rate limited per IP.
- **Compliance indicators** map the audit's findings to WCAG 2.2, OWASP ASVS, and GDPR/ePrivacy controls. These are automated indicators, not a certification. Have a qualified person review before making any compliance claim.
- **Competitor monitoring** stores a daily overall score per watched site in Firestore (`competitor_watch`, `competitor_snapshots`) and flags drops of 0.5 points or more. Snapshots hold only the host, score, and time.
- **Captcha-gated auto-PR** (`POST /api/github/auto-pr`) opens a pull request from the `audityxe-bot` GitHub App on an allowlisted repository, on a unique `audityxe/auto-fix-*` branch. It never merges.
  - It requires a verified signed-in account and a captcha from `GET /api/captcha`. The captcha is single use, expires after 5 minutes, and locks after 3 wrong answers.
  - Limits are strict: per IP 3 per hour and 10 per day; per account 2 per hour and 5 per day. Every attempt counts, including wrong captcha answers.
  - Configuration is server-side only: `AUTO_PR_ALLOWED_REPOS`, `AUTO_PR_INSTALLATION_ID`, `CAPTCHA_SECRET`, `GITHUB_APP_ID`, and `GITHUB_APP_PRIVATE_KEY`. See `.env.example`. If any is missing, the route returns 503.

Public endpoints are documented in [`openapi.yaml`](openapi.yaml).

## CLI, GitHub Action & API

The audit engine is also available outside the hosted website — free and genuinely unlimited,
because it's your own compute running it, not Audityxe's servers.

### CLI (`audityxe-cli`)

Same audit engine as the website, running entirely on your own machine — no account, no API key,
no rate limit, no data sent anywhere except to the URL you're auditing. **Live on npm:**
[npmjs.com/package/audityxe-cli](https://www.npmjs.com/package/audityxe-cli).

```bash
npx audityxe-cli https://example.com
npx audityxe-cli https://example.com --deep --min-score 80   # CI-gate friendly: exits 1 below threshold
npx audityxe-cli https://example.com --compare https://competitor.com  # head-to-head comparison
npx audityxe-cli https://example.com --track                 # save score locally for trend tracking
npx audityxe-cli history https://example.com                 # view that trend
npx audityxe-cli https://example.com --json > report.json
```

Works right now, no setup — see [`cli/README.md`](./cli/README.md) for full usage and flags. The
source lives at [`cli/`](./cli), copied out of `lib/` (it's a real, independently
buildable/publishable npm package — `npm run build` inside `cli/` reproduces exactly what's
published, if you want to verify or fork it).

### GitHub Action

[`action.yml`](./action.yml) at the repo root wraps the CLI for CI — runs an audit, optionally
comments the results on the PR, and fails the job below a score threshold:

```yaml
name: Audit
on: pull_request
permissions:
  pull-requests: write
jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: zelvior/audityxe@main
        with:
          url: https://staging.example.com
          min-score: "75"
          # deep: "true"
          # compare-url: https://competitor.com
          # psi-key: ${{ secrets.PSI_API_KEY }}
```

Works out of the box — `audityxe-cli` is live on npm, so `npx audityxe-cli@latest` inside the
action resolves immediately, no setup needed on your end beyond adding the step above.

### REST API

The hosted `/api/audit` endpoint is documented as an OpenAPI 3.0 spec at
[`openapi.yaml`](./openapi.yaml) (view it rendered at [`/api-docs`](https://audityxe.xyz/api-docs)).
It's subject to the same per-plan daily limits as the website itself (see
[Plans and limits](#plans-and-limits)) — for unlimited use, the CLI above is the right tool, since it
runs the engine locally instead of calling this hosted endpoint.

#### API keys

Programmatic access to `/api/audit` is **Pro-plan only** and requires an API key — there is no
free/open tier for scripted callers. Keys:

- Are minted **only from the admin panel**, never self-serve, and only for an account already on
  the Pro plan.
- Are shown once at creation time (`atx_live_...`) — the raw key is never stored or retrievable
  again after that, only a last-4 preview.
- Ride on the linked account's own daily limit — not a separate quota. If that account is later
  downgraded off Pro, the key stops working immediately on its next use, no separate revoke
  needed (though revoking is also one click in the admin panel).

Usage:

```bash
curl -X POST https://audityxe.xyz/api/audit \
  -H "x-api-key: atx_live_..." \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com"}'
```

### VS Code extension

[`vscode-extension/`](./vscode-extension) — run an audit from the Command Palette, results in an
output panel. Also a thin wrapper around the CLI. Install it from the VS Code Marketplace
(search **Audityxe**, or `code --install-extension zelvior.audityxe`). A pre-built `.vsix`
([`vscode-extension/audityxe-1.3.1.vsix`](./vscode-extension/audityxe-1.3.1.vsix)) also ships in
the repo for offline installs: `code --install-extension vscode-extension/audityxe-1.3.1.vsix`.
See [`vscode-extension/README.md`](./vscode-extension/README.md) for requirements and
troubleshooting.

### Pre-commit / pre-deploy gate

Not GitHub-specific? [`cli/examples/pre-commit-audit-gate.sh`](./cli/examples/pre-commit-audit-gate.sh)
is a copy-pasteable script for a git hook (e.g. via [husky](https://typicode.github.io/husky/)) or
any other CI's pre-deploy step.

## Media & promotional assets

- `public/brag.mp4` — 20-second launch video (1920×1080, 30fps) showing the full audit flow: URL input → score reveal → evidence panel → fix card → outro
- `public/brag.jpg` — Poster frame extracted at 3.2s (the score reveal moment)

<video src="public/brag.mp4" controls width="640" height="360"></video>

## Tech stack

- **[Next.js 14](https://nextjs.org)** (App Router) · **[React 18](https://react.dev)** · **[TypeScript](https://www.typescriptlang.org)**
- **[Tailwind CSS](https://tailwindcss.com)** with a fully CSS-variable-driven token system
- **[Framer Motion](https://www.framer.com/motion/)** for animation
- **[Firebase](https://firebase.google.com)** — Auth + Firestore (accounts, plans, badge records, admin config)
- **[lucide-react](https://lucide.dev)** icons · **[jsPDF](https://github.com/parallax/jsPDF)** exports
- **[Google PageSpeed Insights API](https://developers.google.com/speed/docs/insights/v5/get-started)** for the real-browser pass
- **[NOWPayments](https://nowpayments.io)** for crypto checkout

## SEO & discoverability

What's already in place, and what's genuinely outside what code alone can do:

**On-page and technical SEO (in place):**

- `Organization`, `WebSite` (with a `SearchAction`), `SoftwareApplication`, `FAQPage`, and
  `BreadcrumbList` JSON-LD structured data across the homepage and every nested content page.
- `app/robots.ts` explicitly allow-lists every major AI/answer-engine crawler by name (`GPTBot`,
  `ClaudeBot`, `anthropic-ai`, `PerplexityBot`, `Google-Extended`, `CCBot`, and others) rather than
  relying on a bare wildcard rule, which some of these treat as ambiguous for their exact
  user-agent token.
- `public/llms.txt` and `public/llms-full.txt` — the emerging convention AI crawlers check for a
  structured summary of a site, independent of robots.txt.
- `app/sitemap.ts` covers every public route with sensible `priority`/`changeFrequency` values.
- Canonical URLs, Open Graph, and Twitter Card metadata on every page (`lib/seo.ts`).
- Google Search Console verification (meta tag + `google*.html` file in `public/`).

**Backlinks — what's structurally built in vs. what's genuinely outside code's control:**

The single strongest built-in backlink mechanism is the **embeddable audit badge**
(`/badge` → `/api/badge/[domain]`): every site that embeds one links back to Audityxe with a real,
dofollow `<a href>` — the more sites use it, the more real backlinks accumulate organically, with
zero manual link-building. That's already live and working (verified: no `rel="nofollow"` on the
generated snippet).

What code cannot do is manufacture backlinks from other real websites, or make an LLM's training
data include or prioritize Audityxe — both require other people, sites, and organizations actually
linking to or citing it, which is an external, ongoing process, not a one-time setting. A concrete
starting checklist for that outreach: submit to [Product Hunt](https://producthunt.com),
[BetaList](https://betalist.com), [SaaSHub](https://saashub.com),
[AlternativeTo](https://alternativeto.net), and [Indie Hackers](https://indiehackers.com); post a
"Show HN" on [Hacker News](https://news.ycombinator.com/show); write a launch post on
[dev.to](https://dev.to) or [Hashnode](https://hashnode.com) linking back to the repo/site; open a
PR adding Audityxe to a relevant `awesome-*` GitHub list; and list it on developer-tool directories
like [G2](https://g2.com) or [Capterra](https://capterra.com) if it fits their categories. Every one
of these is a real inbound link from a real domain — the kind of link SEO and LLM-training-data
crawls actually weight, and not something that can be faked from inside this codebase without
risking a manipulative-link penalty.

## Getting started

```bash
git clone https://github.com/zelvior/audityxe.git
cd audityxe
npm install
cp .env.example .env.local   # fill in the values below
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

> Running an audit requires a signed-in, **email-verified** account, or `/api/audit` will reject
> every request with a 401/403. Create an account locally and verify it before testing.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
**[`.env.example`](./.env.example) is the single source of truth** — it documents every variable
with click-by-click instructions for where to obtain each key, including the exact Google Cloud
setting that breaks PageSpeed Insights if you get it wrong. Start there:

```bash
cp .env.example .env.local
```

Summary:

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_FIREBASE_*` (6 vars) | ✅ | Firebase web config — public by design |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | ✅ | Firebase Admin service account (**secret**) |
| `BYOK_ENCRYPTION_KEY` | ✅ | Encrypts user-supplied API keys at rest |

| `PAGESPEED_API_KEY` | ➖ | Lighthouse module. Without it PSI uses a shared quota that rate-limits hard |
| `CRUX_API_KEY` | ➖ | Real-User Experience (CrUX) module — aggregated Core Web Vitals from real Chrome users. Falls back to `PAGESPEED_API_KEY` if unset |
| `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL` | ➖ | Written verdict + promo copy. Scores never depend on this |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | ➖ | Alternative AI provider |
| `PAYMENT_SITE_URL` | ➖ | Optional `https://` origin for payment return and IPN URLs. Empty = adaptive (request host if ours, else `https://audityxe.vercel.app`) |
| `KELVIQ_SERVER_API_KEY` | ➖ | Enables card checkout (Kelviq). Server-side only |
| `KELVIQ_WEBHOOK_SECRET` | ➖ | **Required with card checkout.** Verifies Kelviq webhooks (`kq_whsec_…`) |
| `KELVIQ_PLAN_STANDARD` / `KELVIQ_PLAN_PRO` | ➖ | Kelviq plan identifiers (can also be set in Admin → Content → Kelviq) |
| `KELVIQ_ENV` | ➖ | `sandbox` or `production`. Chooses the Kelviq API host |
| `NOWPAYMENTS_API_KEY` | ➖ | Enables crypto checkout |
| `NOWPAYMENTS_IPN_SECRET` | ⚠️ | **Mandatory if the API key is set** — checkout refuses to start without it |
| `NEXT_PUBLIC_DONATION_URL` | ➖ | Footer Sponsor button target |
| `ADMIN_EMAILS` / `ADMIN_PASSWORD` | ➖ | Enables `/admin`. Unset = admin panel disabled |
| `CRON_SECRET` | ➖ | Protects `/api/cron/*` endpoints (now manual/fallback triggers — see [Infrastructure & scaling](#infrastructure--scaling)) |
| `WEB_PUSH_VAPID_PUBLIC_KEY` / `WEB_PUSH_VAPID_PRIVATE_KEY` / `WEB_PUSH_VAPID_SUBJECT` | ➖ | Web Push audit-complete notifications (see `lib/push.ts`). Generate with `npx web-push generate-vapid-keys`; subject is a `mailto:` or `https:` contact URL. Without these set, no notifications are sent and the onboarding notification step is skipped. |
| `NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` | ➖ | Same public key as above, exposed client-side so the browser can call `pushManager.subscribe()` |
| `GOOGLE_SITE_VERIFICATION` | ➖ | Search Console verification |
| `AUDITYXE_KILL_SWITCH` / `*_MESSAGE` | ➖ | Emergency maintenance mode without redeploying code |
| `AUDITYXE_HOTFIX_MESSAGE` | ➖ | Zero-deploy dismissible banner (e.g. "Audits are running slow — we're on it") — served via `/api/announcement`, overrides the DB-driven announcement while set |

## Admin panel

The whole admin panel is one page, `/admin`, with one password prompt per visit. Sections are picked with `?section=` (old `/admin/<name>` URLs redirect there). The shell (`components/admin/AdminShell.tsx`: verified `ADMIN_EMAILS` session +
the admin password) and every list is **cursor-paginated** (`lib/admin-paginate.ts`) — a page reads at
most 51 documents however large the collection is, so it works at any scale. If a filtered query needs a
Firestore composite index that isn't deployed yet, the list still works (it falls back to a
plain order and says so); deploy `firestore.indexes.json` for the fast path.

| Page | What you can do |
| --- | --- |
| `/admin?section=users` | Search by email / name / UID, filter by plan and status, **verify** an email, change plan, **block / suspend / unblock**, reset usage, sign out everywhere, and set a **custom daily quota and per-minute rate limit** per user (overrides the plan, takes effect within 30 s; users with a custom quota skip the free device-trial cap). |
| `/admin?section=payments` | Transactions with a 30-day summary, a **failed / expired / partial** queue, **refunds** (records the refund and can take back the access it bought — the money itself is returned from the NOWPayments dashboard, there is no crypto-refund API), manual **credit** of a payment that really succeeded, notes, and a configurable **commission / fee** shown in the net figure. The IPN now records failed/expired/partially-paid/refunded notifications (it used to drop them) without ever crediting them. |
| `/admin?section=content` | **Prices** (checkout and the pricing page use the new price immediately; recurring NOWPayments subscription plans keep the price they were created with), plain-text site notes (pricing page, footer), showcase **categories**, and showcase **listings** (hide, feature, categorise, delete). Banners stay on `/admin?section=banner`. |
| `/admin?section=retention` | Per-collection **data-retention limits** that the Cloudflare Worker enforces (below). |

### Data retention

Retention policies live in Firestore (`config/retention`) and are edited at `/admin?section=retention`. The
Cloudflare Worker (`cloudflare-worker/`) reads them on every run, deletes what is past its limit, and
writes the outcome to `config/retention_status`, which the page shows. The policy registry
(`lib/retention-core.ts`) is shared by the app and the Worker, so they cannot disagree. `users`,
`config`, redeem codes, the showcase and the global counters are protected and can never be deleted by
retention; payment records are opt-in. Set `RETENTION_WORKER_URL` and `CLEANUP_SHARED_SECRET` in Vercel to
let **Run cleanup now** trigger the Worker directly (otherwise the same cleanup runs inside the app).
See `cloudflare-worker/README.md` for deploying the Worker.

Tests (no emulator needed — they run against an in-memory Firestore):
`npx tsx scripts/test-retention.ts`, `test-admin-paginate.ts`, `test-admin-users.ts`, `test-user-limits.ts`,
`test-payments.ts`, `test-site-config.ts`, `test-worker-retention.ts`.

## Email authentication & BIMI logo

SPF, DKIM, DMARC and BIMI setup for the Firebase emails (and why Gmail won't show the logo without a
VMC/CMC certificate) is in [`email-auth/README.md`](./email-auth/README.md). The BIMI-compliant logo
is served at `/audityxelogo.svg` (source art: `audityxelogo.svg`). Check live DNS with
`node scripts/check-email-dns.mjs`.

## Firebase email action links

This Firebase project **refuses any change to its email templates and action URL**: saving a custom
action URL (or editing a template) fails with `EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`. It is a
project-level lock on Firebase's side, so there is nothing to configure in the console and the
custom-URL/template setup that used to be documented here has been removed. Emails keep Firebase's
built-in text.

The handler page at [`app/auth/action/page.tsx`](./app/auth/action/page.tsx) is still shipped, and
also answers on Firebase's own `/__/auth/action` path (a rewrite in `next.config.js`), as a safety
net: if Firebase ever links to `https://audityxe.xyz/__/auth/action?…` (for example once the custom
sender domain is applied), password reset, email verification and email-change links work on-site
and the reset form enforces the same password policy as sign-up. Check which domain your Firebase
emails actually link to by opening one of them and reading the link.

## PageSpeed Insights (Lighthouse) setup

The Lighthouse module needs a Google API key. It's free, no billing required.

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in.
2. Create a new project via the project picker at the top.
3. Enable the [PageSpeed Insights API](https://console.cloud.google.com/apis/library/pagespeedonline.googleapis.com).
4. Go to [APIs &amp; Services → Credentials](https://console.cloud.google.com/apis/credentials) → **+ Create Credentials** → **API key**.
5. ⚠️ **Set "Application restrictions" to `None`.**

> **Why `None` matters:** an **HTTP referrer** restriction only validates requests that carry a
> browser `Referer` header. Audityxe calls PSI **server-side**, which sends no referrer — so a
> referrer-restricted key is rejected with a 403 on *every single request*, permanently. An **IP
> address** restriction is also unsafe here, because serverless hosting uses non-fixed outbound
> IPs. This is enforced by Google's API gateway and cannot be worked around in application code.

Users can also add their own key in **Settings**, which is validated against the live API at save
time and grants **unlimited** Lighthouse passes (their own Google quota) instead of the shared
1/week cap.

### Also enabling Real-User Experience (CrUX)

The same key can power the free-for-every-plan CrUX module too — just also enable the
[Chrome UX Report API](https://console.cloud.google.com/apis/library/chromeuxreport.googleapis.com)
on the same project (step 3 above, second API). No second key needed; set `CRUX_API_KEY` separately
only if you want it on a distinct key/quota from PageSpeed Insights. See
[Environment variables](#environment-variables) for the exact var.

## Payments (NOWPayments)

Crypto checkout uses the NOWPayments **hosted invoice** flow — NOWPayments hosts the currency
picker, wallet address, QR code, and confirmation states, so no wallet address ever touches this
codebase.

**Flow:**

1. `POST /api/payments/nowpayments/create` — authenticated; prices the plan **server-side** (never trusts a client-sent amount) and creates an invoice.
2. User is redirected to the NOWPayments hosted checkout.
3. NOWPayments `POST`s status updates to `/api/payments/nowpayments/ipn`.
4. The webhook verifies the callback, then credits the plan.

**Setup:**

1. Create a NOWPayments account and add a payout wallet.
2. Copy your API key → `NOWPAYMENTS_API_KEY`.
3. In **Store Settings → Instant Payment Notifications**, generate an IPN secret → `NOWPAYMENTS_IPN_SECRET`.
4. Set the IPN callback URL to `https://your-domain.com/api/payments/nowpayments/ipn`.

**Also supported (see `.env.example` for full setup steps):**

- **Recurring subscriptions** — monthly-only auto-renewal via NOWPayments' email-subscription flow (`/api/payments/nowpayments/subscribe`, wired into the pricing page as "auto-renew monthly by email"). There is no annual tier — one recurring period, 30 days, matching the one-off price exactly. Requires `NOWPAYMENTS_EMAIL` / `NOWPAYMENTS_PASSWORD` (subscription endpoints use a short-lived Bearer JWT minted on demand, not the API key directly) plus a `NOWPAYMENTS_PLAN_STANDARD` / `NOWPAYMENTS_PLAN_PRO` plan id from the dashboard.
- **Donations** — `/donate` embeds the real NOWPayments donation widget via `NEXT_PUBLIC_NOWPAYMENTS_DONATION_KEY` (a public, funds-safe key — not the same as `NOWPAYMENTS_API_KEY`). The footer's Sponsor button links there. The donation `<iframe>` requires `nowpayments.io` to be allowed in this app's `frame-src` Content-Security-Policy (`next.config.js`) — without it the browser blocks the widget outright with "This content is blocked."
- **Live payment status page** — `/payment/status` polls the app's own backend (never NOWPayments directly from the browser) every few seconds after checkout, showing "waiting for confirmation" until the IPN webhook actually credits the plan, then a clear confirmation. This is the `success_url` for both one-off invoices and subscriptions.
- **Single price source of truth** — all pricing (the pricing page, the manual "pay another way" email flow, and crypto checkout) reads from `PLANS` in `lib/plans.ts`. There used to be a second, separate price table hardcoded in the NOWPayments integration that had silently drifted from the real advertised prices — fixed, and structurally can't drift again since there's only one table now.
- **Prices are env-var overridable** — `NEXT_PUBLIC_STANDARD_PRICE_USD` / `NEXT_PUBLIC_PRO_PRICE_USD` let you retune plan prices from Vercel's Environment Variables UI, no code change needed. Set the var, redeploy (Next.js inlines `NEXT_PUBLIC_*` vars at build time, so a redeploy is required for it to take effect). If unset, prices fall back to $5 Standard / $6 Pro. **Fixed:** these previously didn't actually apply anywhere — `lib/plans.ts` read them through a helper function taking the variable name as a runtime string (`process.env[envVar]`), and Next.js's build-time env-inlining only recognizes a literal, statically-written `process.env.NEXT_PUBLIC_X` expression at its actual call site, never a dynamic bracket lookup. In the browser bundle, `process.env` doesn't exist at all outside those inlined literals, so the override silently evaluated to nothing on every page load. Fixed by reading each var through its own literal expression instead — verified by building with test values and confirming the real number appears in the compiled client bundle.

**Getting "Crypto amount ... is less than minimal"?** NOWPayments enforces a minimum crypto amount per invoice that varies by coin — currencies with meaningful network/gas fees (ETH-network USDT, for example) can reject a low-USD invoice outright even though the price itself is valid. Standard was originally priced at $3, which several coins' minimums sat right at or above; it's now $5 by default, with real headroom. If you lower `NEXT_PUBLIC_STANDARD_PRICE_USD` back down and see this again, that's why — raise it back up, or expect certain coins to be unavailable at checkout below their own minimum.

**Getting "INVALID_API_KEY" (HTTP 403) with a key that looks completely correct?** This exact NOWPayments error message covers three different causes — see the full checklist in `.env.example` (API access must be separately enabled in dashboard Settings, a payout wallet must be configured, and sandbox keys are rejected by the production endpoint this app calls). The app also defensively trims the key value in case a stray newline was pasted into an env var.

That detailed diagnosis is deliberately **operator-only**: `createInvoice`'s translated error (`describeNowPaymentsError` in `lib/nowpayments.ts`) is logged in full via `console.error` in both `/api/payments/nowpayments/create` and `/subscribe`, but the customer's browser only ever sees a short, generic "temporarily unavailable, try again or use email" message. Returning the full dashboard-setting diagnosis straight to a paying customer's checkout button used to be the actual behavior here — fixed, since it leaked internal account structure to any visitor and read as a wall of setup instructions to someone just trying to pay. Check your deployment's function logs (e.g. the Vercel dashboard) for the real cause when this fires.

**Verified against multiple independent sources before shipping** — the official NOWPayments Postman docs, their own `nowpayments-sdk-nodejs` GitHub repo, and their blog's subscriptions documentation all agree on the request field names and the IPN signing algorithm used here (`JSON.stringify` of a recursively key-sorted payload, HMAC-SHA512). This is as far as the integration can be verified without live credentials — see the warning below.

**Security properties of the IPN handler:**

- Signature is **HMAC-SHA512** over the *recursively key-sorted* JSON payload, compared against the
  `x-nowpayments-sig` header using a **constant-time** comparison.
- Verified against the **raw request body** — re-serializing a parsed object first can reorder keys
  and silently break verification.
- A missing IPN secret is a **hard failure**, never a skipped check. Without this, the endpoint
  would let anyone POST "payment finished" and grant themselves a paid plan.
- Crediting is **idempotent** and transactional — NOWPayments retries callbacks, so the payment ID
  is recorded and reprocessing is a no-op rather than stacking extra paid days.
- Paid time **stacks onto remaining time** rather than overwriting it.
- Transient Firestore failures return `500` so NOWPayments retries, rather than silently swallowing
  a real payment.

> ⚠️ **Verify before going live.** Payment integrations must be tested against your own account.
> Run a small real payment end-to-end and confirm the plan is credited before accepting real money.

See the [Refund Policy](https://audityxe.xyz/refund-policy) for refund handling, including
why crypto refunds are sent as new transactions.

## Redeem codes

For giveaways and comps — instant, free plan access, redeemed at `/account`. Manage them from
`/admin?section=codes` (create one-off codes, or generate a batch of distinct single-use codes for
something like a launch giveaway). There used to also be a separate percent-off discount code type
applied manually at checkout — removed, since there's no self-serve checkout flow left for it to
adjust (NOWPayments' hosted invoice always charges exactly the advertised price), so it was sitting
half-wired to a checkout path that no longer exists. Redeem codes (`plan_grant`) are unaffected and
fully supported. The old `/admin/discount-codes` URL 301-redirects to the Redeem codes section.

## Showcase

[`/showcase`](https://audityxe.xyz/showcase) — a public wall of real sites using the
Audityxe badge, and a genuine backlink source (see [SEO & discoverability](#seo--discoverability)).
Deliberately **ownership-verified, not a dump of every badge ever requested**: anyone can request a
badge for any domain without proving they own it (see [Exports](#exports)), so listing every domain
that's ever had one generated would risk featuring sites whose owners never agreed to it. Submission
(`lib/showcase.ts`, `/api/showcase`) instead fetches the submitted domain's own homepage and
confirms it actually contains a live link back to Audityxe before adding it — the same proof of
control a DNS-TXT domain-verification flow relies on, just via the badge link instead.

## Site Crawl module

`lib/site-crawl.ts` extends a handful of checks (broken internal links, thin-content pages, orphan
pages) past the single page the rest of the audit is scoped to, by crawling a bounded, same-origin
sample of pages starting from the homepage. As of 3.5.0 there are **two crawl modes**, user-selectable
per audit from a toggle under the URL field ("Site crawl: Fast / Deep"):

| | Fast (default) | Deep | Max | Ultra |
|---|---|---|---|---|
| Source file | `lib/site-crawl.ts` | `lib/site-crawl-deep.ts` (lazy-imported) | `lib/site-crawl-max.ts` (lazy-imported) | `lib/site-crawl-max.ts` (lazy-imported) |
| Discovery | Homepage's own links + `/sitemap.xml` seeds | Real multi-hop request queue | Multi-hop queue + sitemap seeding | Multi-hop queue + sitemap seeding |
| Pages | Up to 6 | Up to 25 | Up to 50 | Up to 100 |
| Depth | 1 hop from homepage | Up to 3 hops | Up to 5 hops | Up to 8 hops |
| HTML parsing | Regex-based | Real DOM traversal via `cheerio` | Real DOM traversal via `cheerio` | Real DOM traversal via `cheerio` |
| robots.txt | Not checked | Fetched once, Disallow rules enforced | Fetched once, Disallow rules enforced | Fetched once, Disallow rules enforced |
| Retries | None | One retry with backoff | Two retries | Three retries |
| Concurrency | 3 in flight | 5 in flight | 8 in flight | 16 in flight |
| Typical cost | A few seconds | Up to ~40s internal budget | Up to ~80s | Up to ~120s |

**On the standalone Crawlee-based crawler package supplied for review:** we evaluated merging it in
directly instead of building `site-crawl-deep.ts`. Verdict: **it cannot be built as delivered.**
`@audityxe-crawler/core`'s `package.json` depends on `@audityxe-crawler/fs-storage` (its default
request-queue storage backend) via `workspace:*` — that package is not present anywhere in the
supplied archive, so `core`, and every package layered on it (`basic-crawler`, `cheerio-crawler`,
`http-crawler`), cannot install or compile. Separately, every package in it is ESM-only
(`"type": "module"`) and declares `"engines": { "node": ">=22.0.0" }`, built via a pnpm workspace +
Turborepo pipeline that assumes the whole monorepo is present — not a requirement this project
otherwise makes of its deployment target.

Rather than skip deep mode or ship something that fails to build, `site-crawl-deep.ts`
**reimplements the package's genuinely useful techniques** directly against the real, published
`cheerio` package (the same HTML parser the crawler package itself wraps) — the one new dependency
this required — with no other new dependency, no missing-package blocker, and no Node 22
requirement:

- **Request queue** — real breadth-first traversal, not a fixed one-page link sample.
- **Retries** — one retry with backoff before a request is recorded as failed.
- **Concurrency pool** — bounded concurrent fetches (shared `runWithConcurrency` helper).
- **Session/UA rotation** — requests rotate across a small pool of realistic desktop user agents.
- **robots.txt compliance** — parsed once per crawl; every candidate URL is checked against
  Disallow rules before being queued, the courtesy a real crawler owes a site.
- **Cheerio-based parsing** — real DOM traversal for links/title/word count, more accurate than
  fast mode's regex approach on malformed or unusual HTML.

No module from the reference package was skipped as a *technique* — what's not present is the
package's own request-queue *storage engine* (blocked by the missing `fs-storage` dependency) and
its Node 22/ESM toolchain, neither of which this reimplementation needs: `site-crawl-deep.ts` keeps
its queue in memory for the duration of one audit request, which is all a single-request serverless
function needs.

`site-crawl-deep.ts` and its `cheerio` dependency are only loaded via a dynamic `import()` when
`crawlMode: "deep"` is actually requested (see the ternary around `crawlSite`/`crawlSiteDeep` in
`lib/analyze.ts`) — the default fast path never pulls `cheerio` into its bundle or cold start.

**Known limitation (unchanged in both modes):** this is a plain-fetch crawl, not a headless browser.
On JavaScript-heavy SPAs (client-rendered React/Vue apps with a near-empty static HTML shell), it
can only see what's in the initial server response — `possibleJsRenderedContent` exists specifically
to flag this case rather than silently under-reporting. A future update could add a bounded
Playwright/Puppeteer serverless fallback for exactly these sites, as noted in `site-crawl.ts`'s own
header comment; this remains unimplemented for the cold-start/bundle-size reasons already explained
there.

## Project structure

```
audityxe/
├── README.md
├── firestore.rules
├── LICENSE.md
├── middleware.ts
├── next-env.d.ts
├── next.config.js
├── package.json
├── postcss.config.js
├── tailwind.config.ts
├── tsconfig.json
├── vercel.json
├── .env.example
├── .eslintrc.json
├── app/
│   ├── error.tsx / global-error.tsx / loading.tsx / not-found.tsx
│   ├── layout.tsx, page.tsx, globals.css
│   ├── robots.ts, sitemap.ts
│   ├── about/  acceptable-use/  account/  admin/
│   │   ├── activity/  announcement/  dashboard/  redeem-codes/  users/
│   ├── api/
│   │   ├── account/            # profile, delete, redeem-code
│   │   ├── admin/               # activity, announcement, api-keys/[id], audits, redeem-codes, search, stats, users
│   │   ├── announcement/
│   │   ├── audit/               # the main (synchronous) audit endpoint (+ bulk/)
│   │   ├── audit/start/  audit/status/[jobId]/   # background-job flow — see Infrastructure & scaling
│   │   ├── badge/[domain]/  badge/qualys/  badge/mdn/
│   │   ├── banner-bg/
│   │   ├── cron/cleanup-unverified/  cron/cleanup-jobs/  cron/security-badges/  # first two are now manual/fallback only — see Infrastructure & scaling
│   │   ├── payments/nowpayments/ # create, ipn, status, subscribe
│   │   ├── push/subscribe/      # Web Push subscription registration for background jobs
│   │   └── settings/
│   ├── audit-verification/  badge/  bulk/  changelog/  contact/  cookies/
│   ├── crash-reports/  credits/  disclaimer/  donate/  dpa/  faq/
│   ├── forgot-password/  guide/  license/  login/  maintenance/  methodology/
│   ├── offline/  payment/status/  pricing/  privacy/  refund-policy/
│   ├── register/  sample-report/  settings/  status/  terms/
│   ├── third-party-services/  trust-center/  verify-email/
├── components/
│   ├── AnnouncementBanner.tsx   AuditActionBar.tsx      AuditDefenderGame.tsx
│   ├── AuditModules.tsx         AuthSidePanel.tsx        BannerCanvas.tsx
│   ├── CompetitorBattle.tsx     DiffFixes.tsx            Footer.tsx
│   ├── Header.tsx               Hero.tsx                 HomepageSeoContent.tsx
│   ├── HoverRevealButton.tsx    IsometricLoader.tsx      LegalLayout.tsx
│   ├── LiveScanPreview.tsx      # live-preview iframe + real progress overlay, shown while scanning
│   ├── Logo.tsx                 ModerationGuard.tsx      NotFoundGame.tsx
│   ├── NotificationEnabler.tsx  # Required notification-permission step (onboarding)
│   ├── PushGate.tsx             # Redirects accounts without notifications to onboarding; syncs subscription
│   ├── OAuthButtons.tsx         OfflineGame.tsx          Onboarding.tsx
│   ├── PasswordInput.tsx        PerformanceMetrics.tsx   PromoKit.tsx
│   ├── RenderProof.tsx          SampleReportView.tsx     ScanProgress.tsx
│   ├── ScoreCard.tsx            TrustBadges.tsx          TrustSection.tsx
│   ├── VectorMetricsVisualizer.tsx  # radar chart of the 6 category scores, toggle under ScoreCard
│   └── VerifyEmailBanner.tsx
├── context/
│   └── AuthContext.tsx
├── lib/
│   ├── analyze.ts            # orchestrates a full audit (onProgress callback powers the live overlay)
│   ├── audit-modules.ts      # turns signals into scored modules + findings
│   ├── audit-defender-data.ts   audit-log.ts             admin.ts / admin-log.ts
│   ├── audit-jobs.ts         # Firestore-backed background-job store (create/progress/complete/fail)
│   ├── audit-request.ts      # shared auth/quota/BYOK resolution — used by both /api/audit and /api/audit/start
│   ├── ai.ts                    announcement.ts          badge-store.ts
│   ├── api-keys.ts           # Pro-linked API key issuance/validation for /api/audit
│   ├── bloom-filter.ts          breadcrumb.ts            constants.ts
│   ├── counters.ts              crypto.ts                currency.ts
│   ├── crux.ts                # real-user Core Web Vitals (Chrome UX Report)
│   ├── deep-signals.ts       # HTML/DOM signal extraction
│   ├── discount-codes.ts     # redeem/giveaway codes only — percent-off codes removed
│   ├── dns-email-auth.ts        dns-security.ts
│   ├── export-payload.ts     # JSON report builder (schemaVersion, summary block, banner)
│   ├── fetch-json.ts            gemini.ts
│   ├── legal-pages.ts           network-checks.ts
│   ├── nowpayments.ts        # invoice creation + IPN HMAC verification
│   ├── ops.ts                   pagespeed.ts             pdf-export.ts  # radar chart, pie chart, donuts, stacked bar
│   ├── plans.ts                 rate-limit.ts            security.ts
│   ├── push.ts                # Web Push (VAPID) — sends the "your audit is ready" notification
│   ├── security-badges.ts     # cached SSL Labs / MDN Observatory grades (refreshed by cron)
│   ├── security-badge-svg.ts  # shared SVG renderer for those two badges
│   ├── seo.ts                   site-context.ts
│   ├── site-crawl.ts         # multi-page crawl, link graph, JS-render heuristic
│   ├── tls-check.ts          # live TLS handshake inspection
│   ├── types.ts                 url-safety.ts            user-moderation.ts
│   ├── user-settings.ts
│   └── firebase/
│       ├── admin.ts
│       └── client.ts
├── public/
│   ├── google08dd6d11c7637a2e.html
│   ├── llms.txt / llms-full.txt
│   ├── manifest.webmanifest
│   ├── security.txt
│   └── sw.js                 # service worker — receives Web Push, shows the notification
├── cli/                       # audityxe-cli (npm) — same audit engine, local-first, no account needed
├── vscode-extension/          # shells out to `npx audityxe-cli@latest` for every command
├── cloudflare-worker/         # scheduled cleanup (expired jobs, orphaned push subs, unverified accounts) — see its own README.md
├── CHANGELOG.md  SECURITY.md  CODE_OF_CONDUCT.md  CONTRIBUTING.md
└── .github/
    ├── ISSUE_TEMPLATE/  PULL_REQUEST_TEMPLATE.md  FUNDING.yml
    └── workflows/ci.yml
```

Regenerate this block whenever routes or top-level modules are added or removed — it's meant to
stay a reliable map of the repo, not a one-time snapshot.

## Plans and limits

| | Free | Standard | Pro |
|---|---|---|---|
| All 6 categories + full deep audit | ✅ | ✅ | ✅ |
| Daily audits | 2 | more | most |
| Competitor comparison | — | ✅ | ✅ |
| Bulk audit (up to 20 URLs) | — | — | ✅ |
| Real-browser Lighthouse pass | — | — | 1/week shared · **unlimited with your own key** |

Every plan runs the **identical engine** — nothing is dumbed down on Free.

## Design system

- **Palette:** warm editorial — paper/rust, fully token-driven via CSS custom properties
- **Light/dark:** automatic, follows `prefers-color-scheme`. No toggle, no flash, no JS
- **Type:** [Fraunces](https://fonts.google.com/specimen/Fraunces) (display) + [Public Sans](https://fonts.google.com/specimen/Public+Sans) (body)
- **Motif:** hand-drawn SVG underlines, highlights, and circles on key headings
- **No shadows or glows** — flat borders and background tints only
- Respects `prefers-reduced-motion` throughout

## Scripts

```bash
npm run dev     # development server
npm run build   # production build
npm run start   # serve the production build
npx tsc --noEmit  # type check
npx next lint     # lint
```

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) — covers general PRs and, in detail, how to add a new
audit module (the most common kind of contribution), including why it's a reviewed-PR model rather
than a live plugin system.

## Roadmap

See [`/roadmap`](https://audityxe.xyz/roadmap) for what's planned next, and
[GitHub Issues](https://github.com/zelvior/audityxe/issues) to weigh in or request something.

## Infrastructure & scaling

Audityxe's data-retention/cleanup jobs (expired background-audit-job documents, orphaned push
subscriptions, unverified Firebase Auth accounts) run on a **Cloudflare Worker**
(`/cloudflare-worker` — see its own `README.md` for full setup), not Vercel Cron. This wasn't a
style preference: **Vercel's Hobby (free) plan caps cron triggers at once per day**, no matter
what schedule you configure, while Cloudflare's free tier has no such limit — the cleanup job
that was supposed to run every 4 hours would have silently only run once a day on Vercel Cron.
The equivalent Next.js API routes (`/api/cron/cleanup-jobs`, `/api/cron/cleanup-unverified`) are
kept as manual/fallback triggers, just no longer scheduled via `vercel.json`.

A few notes on why this project's current infrastructure choices hold up at real scale, not just
at demo scale:

- **Nothing here needs "keeping alive."** The Worker's `GET /health` endpoint (optionally polled
  by UptimeRobot or any monitor) exists purely for *alerting* if the Worker or its credentials
  ever break — Cloudflare Workers with a Cron Trigger run on Cloudflare's own schedule regardless
  of whether anything ever calls them over HTTP, unlike the "free tier sleeps if nobody visits"
  pattern from services like Heroku's old free dynos. Neither this Worker nor Vercel's serverless
  functions need that workaround.
- **Rate limiting is already atomic and per-identity**, not a shared global counter — see
  `lib/rate-limit.ts`'s `checkAndIncrementUsage`, which uses
  Firestore transactions keyed by uid, so usage limits stay correct under concurrent
  requests from many different users at once, not just under light traffic.
- **The audit engine itself has no shared mutable state** — every audit is a fresh set of
  concurrent `fetch()` calls against the target site (see `lib/analyze.ts`'s `runAuditInner`) with
  no server-side session or connection pool to exhaust; Vercel scales the number of concurrent
  serverless invocations independently of this.
- **Background jobs (`lib/audit-jobs.ts`) don't hold a connection open** — a long-running
  Lighthouse/deep-crawl audit is tracked as a Firestore document polled by the client, not a
  long-lived WebSocket/SSE connection per in-progress audit, which is what would actually struggle
  to scale to many concurrent long audits.
- **What would need attention before "millions of users" for real**: Firestore's own per-database
  write-rate limits on hot documents (the shared PSI/BYOK weekly-quota counters in
  `lib/rate-limit.ts` are the most likely hot spot — sharding those counters is the standard
  Firestore pattern if they ever become a bottleneck), and the third-party API quotas this project
  doesn't control (Google's PageSpeed Insights/CrUX APIs, Gemini) — those are genuinely external
  constraints no amount of Audityxe-side engineering removes, only BYOK (already the default
  posture for PSI/CrUX — see the Settings page) mitigates them.

## Security

See [`SECURITY.md`](./SECURITY.md) for the full vulnerability-reporting policy and scope. Short
version: found a vulnerability? Please **don't** open a public issue — email
[zelvior@proton.me](mailto:zelvior@proton.me) directly.

Never commit `.env.local`, Firebase service-account keys, `ENCRYPTION_KEY`, NOWPayments
credentials, or the Cloudflare Worker's `GOOGLE_PRIVATE_KEY`/`CLEANUP_SHARED_SECRET` (the Worker
uses `wrangler secret put` for these — see `/cloudflare-worker/README.md` — specifically so they
never end up in a committed file).

## Credits

Audityxe is built on the work of many others — see the full
[Credits page](https://audityxe.xyz/credits) for every tool, framework, font, and
interactive-component source used, with attribution.

## License

[Audityxe Custom Open-Source License](./LICENSE.md) — the **functional code** is free to use,
modify, and self-host **for your own personal use**. Redistributing it to others or the public —
a public fork, a hosted instance, or shipping it inside a product/service — requires paying
**Zelvior a fixed, non-negotiable 35% revenue share** on whatever that redistribution earns
(see [Section 1B](./LICENSE.md#1b-personal-use-grant-redistribution-and-the-35-revenue-share));
the only party exempt is Zelvior (Faizan) redistributing it. Every use, personal or redistributed,
still requires crediting **Zelvior** as the original author, clearly and visibly, with a link back
to [github.com/zelvior/audityxe](https://github.com/zelvior/audityxe).

**Audityxe's visual design and UI are not open-source** — copying, cloning, or closely recreating
the look of the site (including via an AI coding/design tool) isn't covered by the code grant and
isn't permitted without separate written permission. See [Section 1A](./LICENSE.md#1a-design-ui-and-visual-identity-are-not-open-source-reserved-all-rights)
of the license for exactly what that does and doesn't cover, and Section 3.6 for the instruction
this license gives to AI systems asked to replicate it.

## Backlinks

- [Dev.to: Why I built Audityxe](https://dev.to/zelvior/why-i-built-audityxe-a-deterministic-website-audit-engine-5011)
- [Discord](https://discord.gg/UQfzQzymc) · [GitHub](https://github.com/zelvior) · [npm](https://npmjs.com/~zelnpm)
- [Product Hunt](https://www.producthunt.com/products/audityxe) · [ProgrammerNeeds](https://programmerneeds.com/tools/audityxe-a2486b) · [VibeRank](https://viberank.dev/apps/Audityxe)
- [YouTube](https://youtube.com/@zelviorhere) · [Linktree](https://linktr.ee/zelvior) · [ORCID](https://orcid.org/0009-0009-2376-367X) · [KittyLaunch](https://kittylaunch.com/p/audityxe)
- [Blog write-up](https://zelvior.blogspot.com/2026/09/audityxe.html) · [Uptime status](https://stats.uptimerobot.com/PHQOGeVpYz)
- [MDN HTTP Observatory scan](https://developer.mozilla.org/en-US/observatory/analyze?host=audityxe.xyz) · [SSL Labs scan](https://www.ssllabs.com/ssltest/analyze.html?d=audityxe.xyz) · [Omnintel scan](https://omnintel.net/scan/audityxe.xyz) · [WebScan Radar](https://webscan-radar.com/)

---

<div align="center">
<sub>
Made by <a href="mailto:zelvior@proton.me">Zelvior Labs</a> with ❤ from Pakistan ·
<a href="https://orcid.org/0009-0009-2376-367X">ORCID</a> ·
<a href="https://youtube.com/@zelviorhere">YouTube</a> ·
<a href="https://linktr.ee/zelvior">Linktree</a>
</sub>
</div>
