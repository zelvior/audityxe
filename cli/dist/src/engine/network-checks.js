"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkHttpMethods = checkHttpMethods;
exports.checkSensitivePaths = checkSensitivePaths;
exports.checkBrokenLinks = checkBrokenLinks;
exports.checkImages = checkImages;
exports.validateSecurityTxtBody = validateSecurityTxtBody;
exports.validateAdsTxtBody = validateAdsTxtBody;
exports.validateLlmsTxtBody = validateLlmsTxtBody;
exports.validateSourceMapBody = validateSourceMapBody;
exports.checkAuxiliaryFiles = checkAuxiliaryFiles;
const html_parse_1 = require("./html-parse");
const url_safety_1 = require("./url-safety");
const UA = "Mozilla/5.0 (compatible; AudityxeBot/1.0; +https://audityxe.com)";
async function checkHttpMethods(targetUrl, timeoutMs = 6000, allowLocal = false) {
    const findings = [];
    let allowHeader = null;
    let methods = [];
    let traceVulnerable = false;
    let optionsUnverifiable = false;
    // Run OPTIONS and active TRACE probe in parallel
    const runOptions = async () => {
        try {
            const res = await (0, url_safety_1.fetchSafe)(targetUrl, {
                method: "OPTIONS",
                redirect: "manual",
                timeoutMs,
                allowLocal,
                headers: { "User-Agent": UA },
            });
            allowHeader = res.headers.get("allow");
            if (allowHeader) {
                methods = allowHeader
                    .split(",")
                    .map((m) => m.trim().toUpperCase())
                    .filter(Boolean);
            }
            return { status: res.status, ok: true };
        }
        catch {
            return { status: 0, ok: false };
        }
    };
    const runTraceProbe = async () => {
        try {
            const res = await (0, url_safety_1.fetchSafe)(targetUrl, {
                method: "TRACE",
                redirect: "manual",
                timeoutMs,
                allowLocal,
                headers: { "User-Agent": UA, "X-Audityxe-XST-Probe": "audityxe-trace-check" },
            });
            if (res.status === 200) {
                const text = (await res.text().catch(() => "")).slice(0, 2048);
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                // Confirm genuine HTTP TRACE echo (message/http or raw request header echoed back)
                if (ct.includes("message/http") ||
                    /^TRACE\s+\S+\s+HTTP\/1\.[01]/im.test(text) ||
                    /X-Audityxe-XST-Probe:\s*audityxe-trace-check/i.test(text)) {
                    traceVulnerable = true;
                }
            }
            else {
                await res.body?.cancel().catch(() => { });
            }
        }
        catch {
            // TRACE blocked or network error — acceptable
        }
    };
    const [optRes] = await Promise.all([runOptions(), runTraceProbe()]);
    if (traceVulnerable) {
        findings.push({
            status: "fail",
            label: "HTTP TRACE method enabled (XST risk)",
            detail: "The server accepted an HTTP TRACE request and echoed request headers back. Disable TRACE to prevent Cross-Site Tracing (XST) cookie/header exposure.",
        });
    }
    const advertisedDangerous = methods.filter((m) => m === "TRACE" || m === "TRACK" || m === "CONNECT");
    const advertisedCrud = methods.filter((m) => m === "PUT" || m === "DELETE");
    if (advertisedDangerous.length > 0) {
        findings.push({
            status: "warning",
            label: `Unsafe HTTP method advertised: ${advertisedDangerous.join(", ")}`,
            detail: `The OPTIONS Allow header advertises ${advertisedDangerous.join(", ")}. Verify these methods are disabled at the web server/CDN layer.`,
        });
    }
    // Fix FP: Never fail(critical) on `Allow: PUT, DELETE` advertised in `OPTIONS /` alone!
    // REST APIs, Next.js/Vercel/Cloudflare routing, and reverse proxies legitimately advertise
    // CRUD methods in `Allow:` without permitting unauthenticated destructive writes on `/`.
    if (advertisedCrud.length > 0) {
        let verifiedAcceptsWrite = false;
        for (const m of advertisedCrud) {
            try {
                const res = await (0, url_safety_1.fetchSafe)(targetUrl, {
                    method: m,
                    redirect: "manual",
                    timeoutMs: 4000,
                    allowLocal,
                    headers: { "User-Agent": UA },
                });
                // Only treat as confirmed dangerous if accepted without auth/method rejection
                if (res.status >= 200 && res.status < 300) {
                    // Verify it's not just a generic catch-all SPA 200 homepage response
                    const ct = (res.headers.get("content-type") || "").toLowerCase();
                    if (!(0, html_parse_1.looksLikeHtmlResponse)(ct)) {
                        verifiedAcceptsWrite = true;
                    }
                }
                await res.body?.cancel().catch(() => { });
            }
            catch {
                /* blocked */
            }
        }
        if (verifiedAcceptsWrite) {
            findings.push({
                status: "fail",
                label: `HTTP ${advertisedCrud.join(", ")} accepted without authentication`,
                detail: `A ${advertisedCrud.join("/")} request to ${targetUrl} succeeded with a 2xx non-HTML response. Ensure state-changing routes require strict authentication and authorization.`,
            });
        }
        else {
            findings.push({
                status: "warning",
                label: `OPTIONS advertises ${advertisedCrud.join(", ")}`,
                detail: `The server's OPTIONS Allow header lists ${advertisedCrud.join(", ")}. Direct unauthenticated writes were rejected, which is expected for REST endpoints, but verify write methods require authentication.`,
            });
        }
    }
    // Fix FN: Don't falsely pass "No unsafe HTTP methods detected" when OPTIONS returned 403/405 or errored!
    if (!traceVulnerable && advertisedDangerous.length === 0 && advertisedCrud.length === 0) {
        if (!optRes.ok || optRes.status === 403 || optRes.status === 405 || !allowHeader) {
            optionsUnverifiable = true;
            findings.push({
                status: "pass",
                label: "TRACE disabled; OPTIONS Allow not disclosed",
                detail: traceVulnerable
                    ? "HTTP TRACE was enabled."
                    : `Active TRACE probe confirmed TRACE is disabled. The server ${optRes.ok ? `returned HTTP ${optRes.status} without an Allow header` : "did not respond to OPTIONS"}, so advertised methods could not be enumerated via OPTIONS (standard on hardened servers).`,
            });
        }
        else {
            findings.push({
                status: "pass",
                label: "No unsafe HTTP methods advertised",
                detail: `Active TRACE probe confirmed TRACE is disabled, and OPTIONS returned only safe/standard methods (${methods.join(", ")}).`,
            });
        }
    }
    return { findings, allowHeader, methods, traceVulnerable, optionsUnverifiable };
}
const SENSITIVE_PATH_SPECS = [
    {
        path: "/.env",
        severity: "critical",
        label: "Exposed .env file",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && !/<html[\s>]|<!doctype html/i.test(body) && /^[A-Z][A-Z0-9_]{2,}\s*=.+$/m.test(body),
        description: "The /.env file is publicly readable and contains environment variable assignments (potential credentials/secrets leak).",
    },
    {
        path: "/.env.local",
        severity: "critical",
        label: "Exposed .env.local file",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && !/<html[\s>]|<!doctype html/i.test(body) && /^[A-Z][A-Z0-9_]{2,}\s*=.+$/m.test(body),
        description: "The /.env.local file is publicly readable and contains environment variable assignments.",
    },
    {
        path: "/.git/HEAD",
        severity: "critical",
        label: "Exposed .git/HEAD file",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && (/^ref:\s+refs\//m.test(body.trim()) || /^[0-9a-f]{40}\b/m.test(body.trim())),
        description: "The Git repository metadata (/.git/HEAD) is publicly accessible, allowing full source code reconstruction.",
    },
    {
        path: "/.git/config",
        severity: "critical",
        label: "Exposed .git/config file",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && /\[core\]/i.test(body) && /repositoryformatversion/i.test(body),
        description: "The Git repository configuration (/.git/config) is publicly accessible.",
    },
    {
        path: "/.git/index",
        severity: "critical",
        label: "Exposed .git/index file",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && (body.startsWith("DIRC") || /[^\x09\x0a\x0d\x20-\x7e]/.test(body.slice(0, 64))),
        description: "The Git index (/.git/index) is publicly accessible, enabling full source path enumeration.",
    },
    {
        path: "/backup.sql",
        severity: "critical",
        label: "Exposed database backup (/backup.sql)",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && /CREATE\s+TABLE|INSERT\s+INTO|DROP\s+TABLE|MySQL\s+dump|PostgreSQL\s+database\s+dump/i.test(body),
        description: "A SQL database dump (/backup.sql) is publicly readable.",
    },
    {
        path: "/dump.sql",
        severity: "critical",
        label: "Exposed database dump (/dump.sql)",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && /CREATE\s+TABLE|INSERT\s+INTO|DROP\s+TABLE|MySQL\s+dump|PostgreSQL\s+database\s+dump/i.test(body),
        description: "A SQL database dump (/dump.sql) is publicly readable.",
    },
    {
        path: "/.htaccess",
        severity: "high",
        label: "Exposed .htaccess file",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && /RewriteEngine|RewriteRule|AuthType\s+|Require\s+all|Deny\s+from/i.test(body),
        description: "The Apache /.htaccess configuration file is publicly readable.",
    },
    {
        path: "/server-status",
        severity: "high",
        label: "Exposed Apache server-status",
        validate: (_ct, body) => /Apache\s+Server\s+Status|Server\s+Version:|Server\s+uptime:/i.test(body),
        description: "Apache mod_status (/server-status) is publicly exposed, leaking internal URLs, client IPs, and server metrics.",
    },
    {
        path: "/phpinfo.php",
        severity: "high",
        label: "Exposed phpinfo.php",
        validate: (_ct, body) => /PHP\s+Version\s+\d|phpinfo\(\)/i.test(body),
        description: "phpinfo() output is publicly accessible, exposing PHP configuration, environment paths, and module versions.",
    },
    {
        path: "/wp-config.php.bak",
        severity: "critical",
        label: "Exposed wp-config.php.bak",
        validate: (ct, body) => !(0, html_parse_1.looksLikeHtmlResponse)(ct) && /DB_NAME|DB_PASSWORD|AUTH_KEY|table_prefix/i.test(body),
        description: "A backup of WordPress wp-config.php is publicly readable, exposing database credentials and secret keys.",
    },
    {
        path: "/config.json",
        severity: "high",
        label: "Exposed secrets in /config.json",
        validate: (ct, body) => {
            if ((0, html_parse_1.looksLikeHtmlResponse)(ct) || /<html[\s>]|<!doctype html/i.test(body))
                return false;
            try {
                const parsed = JSON.parse(body);
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
                    return false;
                const jsonStr = JSON.stringify(parsed);
                // Fix FP: Public /config.json with harmless UI flags is NOT a critical leak!
                // Only flag when actual secret/credential key names have non-empty string values.
                return /"(?:api[_-]?key|secret[_-]?key|client[_-]?secret|private[_-]?key|db[_-]?password|database[_-]?url|jwt[_-]?secret|aws[_-]?secret[_-]?access[_-]?key|access[_-]?token|auth[_-]?token)"\s*:\s*"[^"]{4,}"/i.test(jsonStr);
            }
            catch {
                return false;
            }
        },
        description: "The /config.json endpoint appears to expose secret keys or credentials publicly.",
    },
];
function looksLikeDirectoryListingHtml(ct, body) {
    if (!(0, html_parse_1.looksLikeHtmlResponse)(ct) && !/<html/i.test(body))
        return false;
    return /<title>\s*Index of\s+\//i.test(body) && /Parent Directory/i.test(body);
}
async function checkSensitivePaths(baseUrl, homepageHtml, timeoutMs = 4500, allowLocal = false) {
    const findings = [];
    const exposedPaths = [];
    let directoryListingDetected = false;
    let soft404Detected = false;
    const probeOne = async (spec) => {
        try {
            const u = new URL(spec.path, baseUrl).toString();
            const res = await (0, url_safety_1.fetchSafe)(u, {
                method: "GET",
                redirect: "follow",
                timeoutMs,
                allowLocal,
                headers: { "User-Agent": UA },
            });
            if (!res.ok)
                return;
            // Ignore redirects that bounced back to homepage/login (e.g. 302 -> /login -> 200 HTML)
            const resUrl = res.url || u;
            if (resUrl !== u && (resUrl.endsWith("/login") || resUrl.endsWith("/signin") || resUrl === new URL("/", baseUrl).toString())) {
                await res.body?.cancel().catch(() => { });
                return;
            }
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            const buf = Buffer.from(await res.arrayBuffer());
            const body = buf.subarray(0, 8192).toString("utf8");
            if ((0, html_parse_1.looksLikeHtmlResponse)(ct) && !spec.path.includes("server-status") && !spec.path.includes("phpinfo")) {
                soft404Detected = true;
            }
            if (spec.validate(ct, body)) {
                exposedPaths.push({
                    path: spec.path,
                    label: spec.label,
                    status: res.status,
                    severity: spec.severity,
                    detail: spec.description,
                });
            }
        }
        catch {
            /* network error / timeout — not exposed */
        }
    };
    const dirCheckPaths = ["/", "/uploads/", "/files/"];
    const checkDirListing = async (p) => {
        try {
            const u = new URL(p, baseUrl).toString();
            const res = await (0, url_safety_1.fetchSafe)(u, { method: "GET", redirect: "follow", timeoutMs, allowLocal, headers: { "User-Agent": UA } });
            if (!res.ok) {
                await res.body?.cancel().catch(() => { });
                return;
            }
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            const text = (await res.text()).slice(0, 8192);
            if (looksLikeDirectoryListingHtml(ct, text)) {
                directoryListingDetected = true;
            }
        }
        catch {
            /* ignore */
        }
    };
    await Promise.all([
        ...SENSITIVE_PATH_SPECS.map(probeOne),
        ...dirCheckPaths.map(checkDirListing),
    ]);
    if (directoryListingDetected) {
        findings.push({
            status: "fail",
            label: "Directory listing enabled",
            detail: "The server returned an auto-generated directory index ('Index of /'), exposing file listings publicly.",
        });
    }
    else {
        findings.push({
            status: "pass",
            label: "Directory listing disabled",
            detail: "No auto-generated server directory listings were detected.",
        });
    }
    if (exposedPaths.length === 0) {
        findings.push({
            status: "pass",
            label: "No exposed sensitive files detected",
            detail: "Probed common sensitive paths (.env, .git/HEAD, backup.sql, config.json, phpinfo, etc.); all were inaccessible or returned non-matching responses.",
        });
    }
    else {
        for (const hit of exposedPaths) {
            findings.push({
                status: hit.severity === "critical" ? "fail" : "fail",
                label: hit.label,
                detail: hit.detail,
            });
        }
    }
    return { findings, exposedPaths, directoryListingDetected, soft404Detected };
}
// =============================================================================
// 3. Broken Link Checking (HEAD->GET fallback, WAF-aware, <base href>, >10 links)
// =============================================================================
const NON_PAGE_EXT_RE = /\.(?:pdf|zip|tar|gz|rar|7z|png|jpe?g|gif|webp|avif|svg|ico|mp3|mp4|webm|mov|avi|woff2?|ttf|eot|css|js|mjs|json|xml|txt|csv|docx?|xlsx?)(?:[?#]|$)/i;
function isSoft404Html(body, requestedUrl) {
    try {
        const reqPath = new URL(requestedUrl).pathname;
        if (reqPath === "/" || reqPath === "")
            return false;
    }
    catch {
        return false;
    }
    const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!titleMatch)
        return false;
    const title = titleMatch[1].trim();
    return /\b(?:404|page not found|not found|seite nicht gefunden|p[aá]gina no encontrada)\b/i.test(title) &&
        !/\b(?:how to fix|what is a 404|404 guide|handle 404)\b/i.test(title);
}
async function checkBrokenLinks(html, baseUrl, timeoutMs = 4500, allowLocal = false) {
    const findings = [];
    const doc = (0, html_parse_1.parseHtmlDocument)(html, baseUrl);
    const { $ } = doc;
    // Honor <base href="..."> if present!
    const effectiveBase = doc.effectiveBaseUrl || baseUrl;
    let originHost;
    try {
        originHost = new URL(effectiveBase).hostname;
    }
    catch {
        originHost = new URL(baseUrl).hostname;
    }
    const seen = new Set();
    const urlsToCheck = [];
    $("a[href]").each((_, el) => {
        const rawHref = ($(el).attr("href") || "").trim();
        if (!rawHref || rawHref.startsWith("#") || /^(?:mailto|tel|javascript|data):/i.test(rawHref))
            return;
        try {
            const abs = new URL(rawHref, effectiveBase);
            if (abs.protocol !== "http:" && abs.protocol !== "https:")
                return;
            if (abs.hostname !== originHost)
                return;
            abs.hash = "";
            const clean = abs.toString();
            if (NON_PAGE_EXT_RE.test(clean))
                return; // skip PDF/assets here; checked separately
            if (!seen.has(clean)) {
                seen.add(clean);
                urlsToCheck.push(clean);
            }
        }
        catch {
            /* ignore malformed hrefs */
        }
    });
    // Fix FP: A page with 0 internal links (e.g. login page or single-view landing) is NOT a warning!
    if (urlsToCheck.length === 0) {
        findings.push({
            status: "pass",
            label: "No broken internal links detected",
            detail: "No internal HTML page links were present on this page to verify.",
        });
        return { findings, brokenLinks: [], checkedCount: 0, inconclusiveCount: 0 };
    }
    // Fix FN: sample up to 20 links (was 10) so broken links further down the page aren't missed
    const sample = urlsToCheck.slice(0, 20);
    const brokenLinks = [];
    let inconclusiveCount = 0;
    await Promise.all(sample.map(async (linkUrl) => {
        const probe = async (method) => {
            try {
                const headers = { "User-Agent": UA };
                if (method === "GET")
                    headers["Range"] = "bytes=0-4095";
                const res = await (0, url_safety_1.fetchSafe)(linkUrl, { method, redirect: "follow", timeoutMs, allowLocal, headers });
                let body = "";
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                if (method === "GET" && res.status === 200 && (0, html_parse_1.looksLikeHtmlResponse)(ct)) {
                    body = (await res.text().catch(() => "")).slice(0, 8192);
                }
                else {
                    await res.body?.cancel().catch(() => { });
                }
                return { status: res.status, ct, body };
            }
            catch {
                return null;
            }
        };
        try {
            // Step 1: HEAD first
            let res = await probe("HEAD");
            // Step 2: On network error, 404, 405, 403, 501 -> fall back to GET!
            // (Fixes FP where servers reject HEAD with 405/403/404 even though GET returns 200.)
            if (!res || res.status === 404 || res.status === 405 || res.status === 403 || res.status === 501) {
                res = await probe("GET");
            }
            if (!res) {
                inconclusiveCount++;
                return;
            }
            const { status, body } = res;
            // WAF rate limits / bot challenges / transient gateway errors are NOT confirmed broken links!
            if (status === 403 || status === 429 || status === 503 || status === 400) {
                inconclusiveCount++;
                return;
            }
            if (status === 404 || status === 410) {
                const label = status === 410 ? "410 Gone" : "404 Not Found";
                brokenLinks.push({
                    url: linkUrl,
                    statusCode: status,
                    status: "fail",
                    label,
                    detail: `${linkUrl} returned HTTP ${status} (${label}).`,
                });
            }
            else if (status === 405) {
                brokenLinks.push({ url: linkUrl, statusCode: 405, status: "fail", label: "405 Method Not Allowed", detail: `${linkUrl} returned HTTP 405.` });
            }
            else if (status === 408) {
                inconclusiveCount++;
            }
            else if (status === 451) {
                brokenLinks.push({ url: linkUrl, statusCode: 451, status: "fail", label: "451 Unavailable For Legal Reasons", detail: `${linkUrl} returned HTTP 451.` });
            }
            else if (status >= 500) {
                brokenLinks.push({ url: linkUrl, statusCode: status, status: "fail", label: `${status} Server Error`, detail: `${linkUrl} returned HTTP ${status}.` });
            }
            else if (status >= 400) {
                brokenLinks.push({ url: linkUrl, statusCode: status, status: "fail", label: `${status} Client Error`, detail: `${linkUrl} returned HTTP ${status}.` });
            }
            else if (status === 200 && body && isSoft404Html(body, linkUrl)) {
                brokenLinks.push({ url: linkUrl, statusCode: 200, status: "fail", label: "Soft 404 (200 Not Found page)", detail: `${linkUrl} returned HTTP 200 with a Not Found page title.` });
            }
        }
        catch {
            inconclusiveCount++;
        }
    }));
    if (brokenLinks.length === 0) {
        const detail = inconclusiveCount > 0
            ? `Checked ${sample.length} internal links; no confirmed broken links (${inconclusiveCount} returned WAF/transient status and could not be verified).`
            : `Checked ${sample.length} internal links; all returned valid responses.`;
        findings.push({ status: "pass", label: "No broken internal links", detail });
    }
    else {
        findings.push({
            status: "fail",
            label: `${brokenLinks.length} broken internal link${brokenLinks.length === 1 ? "" : "s"} detected`,
            detail: brokenLinks.map((b) => `${b.url} (${b.label})`).join("; "),
        });
    }
    return { findings, brokenLinks, checkedCount: sample.length, inconclusiveCount };
}
// =============================================================================
// 4. Image Weight & Broken Image Checking
// =============================================================================
async function checkImages(html, baseUrl, maxImages = 10, timeoutMs = 4000, allowLocal = false) {
    const findings = [];
    const { $ } = (0, html_parse_1.parseHtmlDocument)(html, baseUrl);
    const urls = [];
    const seen = new Set();
    $("img").each((_, el) => {
        const alt = ($(el).attr("alt") || "").trim();
        const src = ($(el).attr("src") || $(el).attr("data-src") || "").trim();
        const srcset = ($(el).attr("srcset") || "").trim();
        const candidates = [];
        if (src && !src.startsWith("data:"))
            candidates.push(src);
        if (srcset) {
            const firstEntry = srcset.split(",")[0]?.trim().split(/\s+/)[0];
            if (firstEntry && !firstEntry.startsWith("data:"))
                candidates.push(firstEntry);
        }
        for (const c of candidates) {
            try {
                const abs = new URL(c, baseUrl).toString();
                if (!seen.has(abs)) {
                    seen.add(abs);
                    urls.push({ url: abs, alt });
                }
            }
            catch {
                /* ignore malformed URLs */
            }
        }
    });
    const sample = urls.slice(0, maxImages);
    if (sample.length === 0) {
        return { findings, heavyImages: [], brokenImages: [], checkedCount: 0 };
    }
    const heavyImages = [];
    const brokenImages = [];
    await Promise.all(sample.map(async ({ url, alt }) => {
        try {
            let res = await (0, url_safety_1.fetchSafe)(url, { method: "HEAD", redirect: "follow", timeoutMs, allowLocal, headers: { "User-Agent": UA } });
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            if (res.status === 404 || res.status === 405 || res.status === 403) {
                await res.body?.cancel().catch(() => { });
                res = await (0, url_safety_1.fetchSafe)(url, { method: "GET", redirect: "follow", timeoutMs, allowLocal, headers: { "User-Agent": UA } });
            }
            const finalCt = (res.headers.get("content-type") || ct).toLowerCase();
            if (res.status === 404 || res.status === 410) {
                await res.body?.cancel().catch(() => { });
                brokenImages.push({ url, alt, issue: "broken", detail: `HTTP ${res.status}` });
                return;
            }
            if (res.status === 403 || res.status === 429 || res.status === 503 || res.status === 400) {
                await res.body?.cancel().catch(() => { });
                // WAF/transient — do not false-flag as broken image
                return;
            }
            if (!res.ok) {
                await res.body?.cancel().catch(() => { });
                brokenImages.push({ url, alt, issue: "broken", detail: `HTTP ${res.status}` });
                return;
            }
            // Catch HTML error/soft-404 page served as an image (FN fix)
            if (finalCt && (0, html_parse_1.looksLikeHtmlResponse)(finalCt)) {
                await res.body?.cancel().catch(() => { });
                brokenImages.push({ url, alt, issue: "wrong-content-type", detail: `Expected image, received ${finalCt.split(";")[0]}` });
                return;
            }
            const isSvg = finalCt.includes("image/svg") || /\.svg(?:[?#]|$)/i.test(url);
            const contentEncoding = (res.headers.get("content-encoding") || "").toLowerCase();
            const isCompressed = /\b(?:gzip|br|deflate|zstd)\b/.test(contentEncoding);
            const rawLen = res.headers.get("content-length");
            let bytes = rawLen ? Number(rawLen) : NaN;
            // Fix FN: If Content-Length is missing on non-HEAD or can be measured via bounded GET,
            // measure actual bytes up to 512 KB so heavy images without Content-Length aren't missed!
            if (!Number.isFinite(bytes) || bytes <= 0) {
                if (res.body) {
                    await res.body.cancel().catch(() => { });
                }
                try {
                    const getRes = await (0, url_safety_1.fetchSafe)(url, { method: "GET", redirect: "follow", timeoutMs, allowLocal, headers: { "User-Agent": UA } });
                    if (getRes.ok && getRes.body) {
                        const reader = getRes.body.getReader();
                        let total = 0;
                        while (total < 512 * 1024) {
                            const { done, value } = await reader.read();
                            if (done)
                                break;
                            total += value.byteLength;
                        }
                        await reader.cancel().catch(() => { });
                        bytes = total;
                    }
                }
                catch {
                    /* ignore */
                }
            }
            else {
                await res.body?.cancel().catch(() => { });
            }
            // Fix FP: Ignore compressed SVG Content-Length (gzipped SVG is tiny over the wire even if >150KB uncompressed-equivalent, or skip heavy flag if compressed SVG < 300KB).
            const heavyThreshold = isSvg ? 300 * 1024 : 200 * 1024;
            if (Number.isFinite(bytes) && bytes > heavyThreshold && !(isSvg && isCompressed)) {
                const kb = Math.round(bytes / 1024);
                heavyImages.push({
                    url,
                    alt,
                    issue: "heavy",
                    sizeBytes: bytes,
                    detail: `~${kb} KB${isSvg ? " (SVG)" : ""} — consider compressing or resizing below 200 KB`,
                });
            }
        }
        catch {
            /* timeout/network error — do not false-flag as broken image */
        }
    }));
    if (brokenImages.length > 0) {
        findings.push({
            status: "fail",
            label: `${brokenImages.length} broken image${brokenImages.length === 1 ? "" : "s"} detected`,
            detail: brokenImages.map((i) => `${i.url} (${i.detail})`).join("; "),
        });
    }
    if (heavyImages.length > 0) {
        findings.push({
            status: "warning",
            label: `${heavyImages.length} oversized image${heavyImages.length === 1 ? "" : "s"} detected`,
            detail: heavyImages.map((i) => `${i.url} (${i.detail})`).join("; "),
        });
    }
    if (brokenImages.length === 0 && heavyImages.length === 0) {
        findings.push({
            status: "pass",
            label: "Images checked",
            detail: `Verified ${sample.length} images — no broken or oversized (>200 KB) images detected.`,
        });
    }
    return { findings, heavyImages, brokenImages, checkedCount: sample.length };
}
async function fetchTextBounded(url, timeoutMs = 4000, allowLocal = false) {
    try {
        const res = await (0, url_safety_1.fetchSafe)(url, { method: "GET", redirect: "follow", timeoutMs, allowLocal, headers: { "User-Agent": UA } });
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        const body = (await res.text().catch(() => "")).slice(0, 16384);
        return { ok: res.ok, status: res.status, ct, body, timedOut: false };
    }
    catch (err) {
        const timedOut = err instanceof Error && err.name === "AbortError";
        return { ok: false, status: 0, ct: "", body: "", timedOut };
    }
}
function validateSecurityTxtBody(ct, body) {
    if ((0, html_parse_1.looksLikeHtmlResponse)(ct) || /<html[\s>]|<!doctype html/i.test(body)) {
        return { valid: false, expired: null, detail: "Endpoint returned HTML instead of RFC 9116 text/plain security.txt." };
    }
    const hasContact = /^Contact:\s*\S+/im.test(body);
    const expiresMatch = body.match(/^Expires:\s*(.+)$/im);
    if (!hasContact) {
        return { valid: false, expired: null, detail: "security.txt is missing the required RFC 9116 Contact: field." };
    }
    let expired = null;
    let expiryNote = "";
    if (!expiresMatch) {
        return { valid: false, expired: null, detail: "security.txt is missing the required RFC 9116 Expires: field." };
    }
    const expDate = new Date(expiresMatch[1].trim());
    if (!Number.isNaN(expDate.getTime())) {
        expired = expDate.getTime() < Date.now();
        if (expired)
            expiryNote = ` (EXPIRED on ${expDate.toISOString().slice(0, 10)})`;
    }
    return { valid: true, expired, detail: `Valid RFC 9116 security.txt found${expiryNote}.` };
}
function validateAdsTxtBody(ct, body) {
    if ((0, html_parse_1.looksLikeHtmlResponse)(ct) || /<html[\s>]|<!doctype html/i.test(body))
        return false;
    // Valid IAB ads.txt contains at least one record: domain, publisher-id, DIRECT|RESELLER
    return /^[a-z0-9.-]+,\s*[^,\s]+,\s*(?:DIRECT|RESELLER)\b/im.test(body);
}
function validateLlmsTxtBody(ct, body) {
    if ((0, html_parse_1.looksLikeHtmlResponse)(ct) || /<html[\s>]|<!doctype html/i.test(body))
        return false;
    const trimmed = body.trim();
    return trimmed.length >= 20 && /^#\s+\S+/m.test(trimmed);
}
function validateSourceMapBody(ct, body) {
    if ((0, html_parse_1.looksLikeHtmlResponse)(ct) || /<html[\s>]|<!doctype html/i.test(body))
        return false;
    try {
        const parsed = JSON.parse(body);
        return (!!parsed &&
            typeof parsed === "object" &&
            typeof parsed.version === "number" &&
            (typeof parsed.mappings === "string" || Array.isArray(parsed.sources)));
    }
    catch {
        return false;
    }
}
async function checkAuxiliaryFiles(html, baseUrl, timeoutMs = 4000, allowLocal = false) {
    const findings = [];
    const doc = (0, html_parse_1.parseHtmlDocument)(html, baseUrl);
    const { $ } = doc;
    const origin = new URL(baseUrl).origin;
    // Check HTML-declared favicon, manifest, social image, and scripts
    const iconHref = doc.getAllLinkRels("icon")[0]?.href || null;
    const appleIconHref = doc.getAllLinkRels("apple-touch-icon")[0]?.href || null;
    const manifestHref = doc.getAllLinkRels("manifest")[0]?.href || null;
    const isPwa = !!manifestHref ||
        $('meta[name="mobile-web-app-capable" i][content="yes" i], meta[name="apple-mobile-web-app-capable" i][content="yes" i]').length > 0;
    const rawOgImage = doc.getMetaByProperty("og:image") ||
        doc.getMetaByName("og:image") ||
        doc.getMetaByName("twitter:image") ||
        doc.getMetaByProperty("twitter:image") ||
        null;
    // Collect up to 3 same-origin JS bundle URLs for source map exposure check
    const scriptUrls = [];
    const seenScripts = new Set();
    $("script[src]").each((_, el) => {
        const src = ($(el).attr("src") || "").trim();
        if (!src || src.startsWith("data:"))
            return;
        try {
            const abs = new URL(src, baseUrl);
            if (abs.origin === origin && /\.js(?:[?#]|$)/i.test(abs.pathname) && !seenScripts.has(abs.toString())) {
                seenScripts.add(abs.toString());
                scriptUrls.push(abs.toString());
            }
        }
        catch {
            /* ignore */
        }
    });
    // 1. security.txt
    const secUrl = new URL("/.well-known/security.txt", origin).toString();
    const secRes = await fetchTextBounded(secUrl, timeoutMs, allowLocal);
    const secValidation = secRes && secRes.ok ? validateSecurityTxtBody(secRes.ct, secRes.body) : null;
    const securityTxt = {
        exists: !!(secValidation?.valid),
        valid: !!(secValidation?.valid),
        expired: secValidation?.expired ?? null,
        unverifiable: !secRes || secRes.timedOut || secRes.status === 429 || secRes.status === 503,
        url: secUrl,
        detail: secRes?.timedOut
            ? "Timed out checking /.well-known/security.txt."
            : secValidation?.valid
                ? secValidation.detail
                : secRes && secRes.ok && !secValidation?.valid
                    ? secValidation.detail
                    : "Not published at /.well-known/security.txt.",
    };
    // 2. ads.txt
    const adsUrl = new URL("/ads.txt", origin).toString();
    const adsRes = await fetchTextBounded(adsUrl, timeoutMs, allowLocal);
    const adsValid = !!(adsRes && adsRes.ok && validateAdsTxtBody(adsRes.ct, adsRes.body));
    const adsTxt = {
        exists: adsValid,
        valid: adsValid,
        unverifiable: !adsRes || adsRes.timedOut || adsRes.status === 429 || adsRes.status === 503,
        detail: adsRes?.timedOut
            ? "Timed out checking /ads.txt."
            : adsValid
                ? "Valid ads.txt file detected."
                : "No valid ads.txt found (standard for sites without programmatic ad monetization).",
    };
    // 3. llms.txt
    const llmsUrl = new URL("/llms.txt", origin).toString();
    const llmsRes = await fetchTextBounded(llmsUrl, timeoutMs, allowLocal);
    const llmsValid = !!(llmsRes && llmsRes.ok && validateLlmsTxtBody(llmsRes.ct, llmsRes.body));
    const llmsTxt = {
        exists: llmsValid,
        valid: llmsValid,
        unverifiable: !llmsRes || llmsRes.timedOut || llmsRes.status === 429 || llmsRes.status === 503,
        detail: llmsRes?.timedOut
            ? "Timed out checking /llms.txt."
            : llmsValid
                ? "Valid /llms.txt file detected."
                : "No /llms.txt file detected.",
    };
    // 4. Source maps
    let sourceMapUnverifiable = false;
    const exposedMaps = [];
    await Promise.all(scriptUrls.slice(0, 3).map(async (sUrl) => {
        const mapUrl = sUrl.split("?")[0] + ".map";
        const r = await fetchTextBounded(mapUrl, timeoutMs, allowLocal);
        if (!r || r.timedOut || r.status === 429 || r.status === 503) {
            sourceMapUnverifiable = true;
            return;
        }
        if (r.ok && validateSourceMapBody(r.ct, r.body)) {
            exposedMaps.push(mapUrl);
        }
    }));
    const sourceMapsExposed = { found: exposedMaps.length > 0, maps: exposedMaps, unverifiable: sourceMapUnverifiable };
    // 5. Favicon (check <link rel=icon> FIRST so sites with /favicon.svg or custom icon path never false-warn!)
    let faviconExists = false;
    let faviconViaLinkTag = false;
    let brokenIconLink = false;
    let faviconUnverifiable = false;
    const declaredIcon = iconHref || appleIconHref;
    if (declaredIcon) {
        faviconViaLinkTag = true;
        if (declaredIcon.startsWith("data:")) {
            faviconExists = true;
        }
        else {
            try {
                const iconUrl = new URL(declaredIcon, baseUrl).toString();
                const r = await fetchTextBounded(iconUrl, timeoutMs, allowLocal);
                if (!r || r.timedOut) {
                    faviconUnverifiable = true;
                    faviconExists = true; // don't falsely claim missing on timeout
                }
                else if (r.status === 429 || r.status === 503) {
                    faviconUnverifiable = true;
                    faviconExists = true;
                }
                else if (r.ok && !(0, html_parse_1.looksLikeHtmlResponse)(r.ct)) {
                    faviconExists = true;
                }
                else if (r.ok && (0, html_parse_1.looksLikeHtmlResponse)(r.ct) && !/\.(?:ico|svg|png)(?:\?|$)/i.test(iconUrl)) {
                    faviconExists = true;
                }
                else {
                    brokenIconLink = true;
                }
            }
            catch {
                brokenIconLink = true;
            }
        }
    }
    else {
        const favRes = await fetchTextBounded(new URL("/favicon.ico", origin).toString(), timeoutMs, allowLocal);
        if (!favRes || favRes.timedOut || favRes.status === 429 || favRes.status === 503) {
            faviconUnverifiable = true;
        }
        else if (favRes.ok && !(0, html_parse_1.looksLikeHtmlResponse)(favRes.ct) && !/<html[\s>]|<!doctype html/i.test(favRes.body)) {
            faviconExists = true;
        }
    }
    // 6. Web App Manifest (only relevant for PWAs — don't warn regular marketing/blog sites!)
    let manifestValid = false;
    let brokenDeclaredManifest = false;
    let manifestUnverifiable = false;
    if (manifestHref) {
        try {
            const mUrl = new URL(manifestHref, baseUrl).toString();
            const r = await fetchTextBounded(mUrl, timeoutMs, allowLocal);
            if (!r || r.timedOut || r.status === 429 || r.status === 503) {
                manifestUnverifiable = true;
            }
            else if (r.ok && !(0, html_parse_1.looksLikeHtmlResponse)(r.ct)) {
                try {
                    const parsed = JSON.parse(r.body);
                    manifestValid = !!parsed && typeof parsed === "object" && (typeof parsed.name === "string" || typeof parsed.short_name === "string" || typeof parsed.start_url === "string");
                    if (!manifestValid)
                        brokenDeclaredManifest = true;
                }
                catch {
                    brokenDeclaredManifest = true;
                }
            }
            else {
                brokenDeclaredManifest = true;
            }
        }
        catch {
            brokenDeclaredManifest = true;
        }
    }
    // 7. Social share image (og:image / twitter:image) — resolve relative URLs, reject HTML soft-404, don't fail timeout!
    let socialResolvedUrl = null;
    let socialAccessible = null;
    let socialRelativeUnresolved = false;
    let socialUnverifiable = false;
    if (rawOgImage) {
        try {
            const resolved = new URL(rawOgImage, baseUrl);
            if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
                socialRelativeUnresolved = true;
            }
            else {
                socialResolvedUrl = resolved.toString();
                if (!/^https?:\/\//i.test(rawOgImage)) {
                    socialRelativeUnresolved = true;
                }
                try {
                    const r = await (0, url_safety_1.fetchSafe)(socialResolvedUrl, { method: "GET", redirect: "follow", timeoutMs, allowLocal, headers: { "User-Agent": UA } });
                    const ct = (r.headers.get("content-type") || "").toLowerCase();
                    await r.body?.cancel().catch(() => { });
                    if (r.status === 429 || r.status === 503 || r.status === 403) {
                        socialUnverifiable = true;
                    }
                    else if (r.ok && (0, html_parse_1.looksLikeHtmlResponse)(ct)) {
                        socialAccessible = false;
                    }
                    else {
                        socialAccessible = r.ok;
                    }
                }
                catch (err) {
                    if (err instanceof Error && err.name === "AbortError") {
                        socialUnverifiable = true;
                    }
                    else {
                        socialAccessible = false;
                    }
                }
            }
        }
        catch {
            socialRelativeUnresolved = true;
        }
    }
    // Build findings
    if (sourceMapsExposed.found) {
        findings.push({
            status: "fail",
            label: "Source maps publicly exposed",
            detail: `Public .js.map files were found (${sourceMapsExposed.maps.join(", ")}), exposing original client-side source code.`,
        });
    }
    else if (!sourceMapUnverifiable && scriptUrls.length > 0) {
        findings.push({
            status: "pass",
            label: "No public source maps detected",
            detail: "Sampled same-origin JavaScript bundles do not expose public .js.map source maps.",
        });
    }
    if (securityTxt.valid && securityTxt.expired) {
        findings.push({
            status: "warning",
            label: "security.txt has expired",
            detail: securityTxt.detail,
        });
    }
    else if (securityTxt.valid) {
        findings.push({
            status: "pass",
            label: "security.txt published",
            detail: securityTxt.detail,
        });
    }
    else if (!securityTxt.unverifiable && secRes && secRes.ok) {
        findings.push({
            status: "warning",
            label: "Invalid security.txt",
            detail: securityTxt.detail,
        });
    }
    if (brokenIconLink) {
        findings.push({
            status: "warning",
            label: "Declared favicon is broken",
            detail: `The <link rel="icon"> href (${declaredIcon}) returned an error or HTML instead of an icon image.`,
        });
    }
    else if (!faviconExists && !faviconUnverifiable) {
        findings.push({
            status: "warning",
            label: "Missing favicon",
            detail: "Neither a <link rel=\"icon\"> tag nor a valid /favicon.ico file was found.",
        });
    }
    else if (faviconExists) {
        findings.push({
            status: "pass",
            label: "Favicon present",
            detail: faviconViaLinkTag ? "Valid favicon link tag detected." : "Valid /favicon.ico detected.",
        });
    }
    if (brokenDeclaredManifest) {
        findings.push({
            status: "warning",
            label: "Broken web app manifest",
            detail: `The declared <link rel="manifest"> (${manifestHref}) failed to load as a valid JSON web app manifest.`,
        });
    }
    if (rawOgImage && socialAccessible === false) {
        findings.push({
            status: "warning",
            label: "Broken social share image (og:image)",
            detail: `The declared og:image URL (${socialResolvedUrl || rawOgImage}) is unreachable or returns HTML instead of an image.`,
        });
    }
    else if (rawOgImage && socialRelativeUnresolved) {
        findings.push({
            status: "warning",
            label: "Relative og:image URL",
            detail: `The og:image tag (${rawOgImage}) uses a relative path — most social platforms (X/Twitter, LinkedIn, Slack) require an absolute HTTPS URL.`,
        });
    }
    else if (rawOgImage && socialAccessible === true) {
        findings.push({
            status: "pass",
            label: "Social share image verified",
            detail: `og:image (${socialResolvedUrl}) is reachable and serves a valid image.`,
        });
    }
    const auxiliary = {
        securityTxt,
        adsTxt,
        sourceMapsExposed,
        favicon: { exists: faviconExists, viaLinkTag: faviconViaLinkTag, brokenLinkTag: brokenIconLink, unverifiable: faviconUnverifiable },
        webManifest: { declared: !!manifestHref, valid: manifestValid, brokenDeclared: brokenDeclaredManifest, relevant: isPwa, unverifiable: manifestUnverifiable },
        socialImage: { declared: !!rawOgImage, resolvedUrl: socialResolvedUrl, accessible: socialAccessible, relativeUnresolved: socialRelativeUnresolved, unverifiable: socialUnverifiable },
        llmsTxt,
    };
    return { auxiliary, findings };
}
