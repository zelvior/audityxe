"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractLegalPagePresence = extractLegalPagePresence;
exports.probeLegalPages = probeLegalPages;
exports.analyzeSiteContext = analyzeSiteContext;
const site_context_1 = require("./site-context");
const html_parse_1 = require("./html-parse");
const url_safety_1 = require("./url-safety");
const PRIVACY_PATH_RE = /(?:^|\/)(?:privacy-policy|privacy|privacy_notice|datenschutz|datenschutzerklaerung|politique-de-confidentialite|privacidad|informativa-privacy)(?:\.html?)?$/i;
const TERMS_PATH_RE = /(?:^|\/)(?:terms-of-service|terms-and-conditions|terms-of-use|terms|tos|agb|conditions-generales)(?:\.html?)?$/i;
const COOKIE_PATH_RE = /(?:^|\/)(?:cookie-policy|cookies-policy|cookie-notice|cookies|cookie-richtlinie)(?:\.html?)?$/i;
const CONTACT_PATH_RE = /(?:^|\/)(?:contact-us|contact|contacto|kontakt|impressum|support|help)(?:\.html?)?$/i;
const BLOG_OR_RECIPE_PREFIX_RE = /^\/(?:blog|news|articles?|posts?|recipes?|stories|docs|guides?)\//i;
function extractLegalPagePresence(html, baseUrl = "https://example.com/") {
    const doc = (0, html_parse_1.parseHtmlDocument)(html, baseUrl);
    const { $ } = doc;
    let hasPrivacyLink = false;
    let hasTermsLink = false;
    let hasCookiePolicyLink = false;
    let hasContactLink = false;
    $("a[href]").each((_, el) => {
        const href = ($(el).attr("href") || "").trim().toLowerCase();
        const text = $(el).text().trim().toLowerCase();
        if (!href || href.startsWith("#"))
            return;
        if (href.startsWith("mailto:") || href.startsWith("tel:")) {
            hasContactLink = true;
            return;
        }
        const cleanPath = href.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/+$/, "");
        if (!cleanPath || BLOG_OR_RECIPE_PREFIX_RE.test(cleanPath))
            return;
        if (PRIVACY_PATH_RE.test(cleanPath) ||
            /\b(?:privacy policy|privacy notice|datenschutzerkl[aä]rung)\b/.test(text)) {
            hasPrivacyLink = true;
        }
        if (TERMS_PATH_RE.test(cleanPath) ||
            /\b(?:terms of service|terms of use|terms & conditions|terms and conditions|allgemeine gesch[aä]ftsbedingungen)\b/.test(text)) {
            hasTermsLink = true;
        }
        if (COOKIE_PATH_RE.test(cleanPath) ||
            /\b(?:cookie policy|cookie notice)\b/.test(text)) {
            hasCookiePolicyLink = true;
        }
        if (CONTACT_PATH_RE.test(cleanPath) ||
            /^(?:contact|contact us|get in touch|impressum)$/.test(text)) {
            hasContactLink = true;
        }
    });
    // On-page email or phone satisfies Contact even without a dedicated /contact link
    if (!hasContactLink) {
        const visibleText = doc.visibleBodyText;
        if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(visibleText) ||
            /(?:^|[^\d])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{3,4}[\s.-])\d{3,4}[\s.-]\d{3,4}(?:[^\d]|$)/.test(visibleText)) {
            hasContactLink = true;
        }
    }
    return { hasPrivacyLink, hasTermsLink, hasCookiePolicyLink, hasContactLink };
}
async function verifyGuessedLegalPage(baseUrl, paths, topicPattern, allowLocal = false) {
    for (const path of paths) {
        try {
            const u = new URL(path, baseUrl).toString();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3500);
            try {
                const res = await (0, url_safety_1.fetchSafe)(u, {
                    method: "GET",
                    redirect: "follow",
                    timeoutMs: 3500,
                    allowLocal,
                    signal: controller.signal,
                    headers: { "User-Agent": "Mozilla/5.0 (compatible; AudityxeBot/1.0; +https://audityxe.com)" },
                });
                if (!res.ok)
                    continue;
                // Reject non-HTML responses (e.g. a JSON/API fallback)
                const ct = res.headers.get("content-type");
                if (ct && !(0, html_parse_1.looksLikeHtmlResponse)(ct))
                    continue;
                // Read a bounded slice of the body to verify this isn't an SPA soft-404 shell
                const raw = (await res.text()).slice(0, 12000);
                const doc = (0, html_parse_1.parseHtmlDocument)(raw, u);
                const { $ } = doc;
                const titleText = ($("title").first().text() || "").trim();
                if (/\b(?:404|not found|page does not exist|page not found)\b/i.test(titleText))
                    continue;
                const visibleText = doc.visibleBodyText;
                // A real legal policy page has substantive text (>= 150 chars) AND matches topic terms
                // (and isn't just a tiny SPA `<div id="root"></div>` shell!)
                if (visibleText.length >= 150 && topicPattern.test(visibleText)) {
                    return path;
                }
            }
            finally {
                clearTimeout(timer);
            }
        }
        catch {
            /* ignore network errors on guessed paths */
        }
    }
    return null;
}
async function probeLegalPages(baseUrl, html, allowLocal = false) {
    const links = extractLegalPagePresence(html, baseUrl);
    const [privacyPageExistsUnlinked, termsPageExistsUnlinked, cookiePolicyExistsUnlinked] = await Promise.all([
        links.hasPrivacyLink
            ? Promise.resolve(null)
            : verifyGuessedLegalPage(baseUrl, ["/privacy", "/privacy-policy", "/datenschutz"], /privacy policy|personal data|data protection|gdpr|datenschutz|personal information|donn[eé]es personnelles|privacidad/i, allowLocal),
        links.hasTermsLink
            ? Promise.resolve(null)
            : verifyGuessedLegalPage(baseUrl, ["/terms", "/terms-of-service", "/tos", "/agb"], /terms of service|terms of use|terms and conditions|terms & conditions|legal terms|allgemeine gesch[aä]ftsbedingungen/i, allowLocal),
        links.hasCookiePolicyLink
            ? Promise.resolve(null)
            : verifyGuessedLegalPage(baseUrl, ["/cookie-policy", "/cookies", "/cookie-notice"], /cookie policy|we use cookies|use of cookies|cookie preferences|cookies and similar technologies/i, allowLocal),
    ]);
    return {
        ...links,
        privacyPageExistsUnlinked,
        termsPageExistsUnlinked,
        cookiePolicyExistsUnlinked,
    };
}
function analyzeSiteContext(url, html, isHomepage, legalPresence) {
    const context = (0, site_context_1.detectSiteContext)(url, html, isHomepage);
    const findings = [];
    const fail = (label, detail) => findings.push({ status: "fail", label, detail });
    const warn = (label, detail) => findings.push({ status: "warning", label, detail });
    const pass = (label, detail) => findings.push({ status: "pass", label, detail });
    const hasPrivacyLink = context.hasPrivacyLink || (legalPresence?.hasPrivacyLink ?? false);
    const hasTermsLink = context.hasTermsLink || (legalPresence?.hasTermsLink ?? false);
    const hasCookiePolicyLink = context.hasCookiePolicyLink || (legalPresence?.hasCookiePolicyLink ?? false);
    const hasContact = context.hasContactInfo || (legalPresence?.hasContactLink ?? false);
    const hasPrivacyPage = hasPrivacyLink || !!legalPresence?.privacyPageExistsUnlinked;
    const hasTermsPage = hasTermsLink || !!legalPresence?.termsPageExistsUnlinked;
    const hasCookiePage = hasCookiePolicyLink || !!legalPresence?.cookiePolicyExistsUnlinked;
    if (context.isLoginPage) {
        pass("Login page detected", "Authentication form present — SEO metadata expectations are adjusted.");
    }
    else if (context.siteType !== "other") {
        pass(`Site classified as ${context.siteType}`, `Detected ${context.siteType} structure (${context.siteTypeConfidence} confidence) — checks tailored to this site type.`);
    }
    if (context.hasTrackingScripts || context.isCommercial) {
        if (hasPrivacyLink) {
            pass("Privacy policy linked", "A privacy policy link is accessible on the page.");
        }
        else if (legalPresence?.privacyPageExistsUnlinked) {
            warn("Privacy policy exists but is not linked", `Found a privacy policy page at ${legalPresence.privacyPageExistsUnlinked}, but no link to it appears on this page.`);
        }
        else if (context.hasTrackingScripts) {
            fail("Missing privacy policy link", "Tracking or analytics scripts were detected on this page, but no privacy policy link was found (and no /privacy page was verified).");
        }
        else if (context.siteTypeConfidence !== "low") {
            fail("Missing privacy policy link", "Commercial site detected without an accessible privacy policy link.");
        }
        else {
            warn("Privacy policy link not found", "No privacy policy link was detected on this page.");
        }
        if (hasTermsLink) {
            pass("Terms of service linked", "A terms link is accessible on the page.");
        }
        else if (legalPresence?.termsPageExistsUnlinked) {
            warn("Terms page exists but is not linked", `Found a terms page at ${legalPresence.termsPageExistsUnlinked}, but no link to it appears on this page.`);
        }
        else if (context.siteTypeConfidence === "high" || context.isEcommerce || context.siteType === "saas") {
            fail("Missing terms of service link", "No terms of service / terms & conditions link was found.");
        }
        else {
            warn("Terms link not found", "No terms of service link was detected on this page.");
        }
        if (hasContact) {
            pass("Contact information present", "Contact link, form, email address, or phone number found on this page.");
        }
        else if (context.siteTypeConfidence !== "low") {
            warn("No contact information found", "Commercial sites should expose a clear contact link, email, phone number, or contact form.");
        }
    }
    else if (context.isBlogOrContent) {
        if (hasContact) {
            pass("Contact information present", "Contact information is accessible.");
        }
        if (hasPrivacyLink) {
            pass("Privacy policy linked", "A privacy policy link is accessible on the page.");
        }
        else if (legalPresence?.privacyPageExistsUnlinked) {
            warn("Privacy policy exists but is not linked", `Found a privacy policy page at ${legalPresence.privacyPageExistsUnlinked}, but no link to it appears on this page.`);
        }
        else if (context.hasTrackingScripts) {
            fail("Missing privacy policy link", "Analytics/tracking scripts detected on a content site without a privacy policy link.");
        }
    }
    else {
        if (hasPrivacyLink) {
            pass("Privacy policy linked", "A privacy policy link is accessible on the page.");
        }
        else if (legalPresence?.privacyPageExistsUnlinked) {
            warn("Privacy policy exists but is not linked", `Found a privacy policy page at ${legalPresence.privacyPageExistsUnlinked}, but no link to it appears on this page.`);
        }
        else if (context.hasTrackingScripts) {
            warn("Missing privacy policy link", "Tracking scripts were detected, but no privacy policy link was found.");
        }
        if (hasTermsLink) {
            pass("Terms of service linked", "A terms link is accessible on the page.");
        }
        else if (legalPresence?.termsPageExistsUnlinked) {
            warn("Terms page exists but is not linked", `Found a terms page at ${legalPresence.termsPageExistsUnlinked}, but no link to it appears on this page.`);
        }
        if (hasContact) {
            pass("Contact information present", "Contact link, form, email address, or phone number found on this page.");
        }
    }
    if (context.hasTrackingScripts) {
        if (context.hasCookieConsentBanner) {
            pass("Cookie consent banner detected", "A cookie consent / CMP mechanism was detected alongside tracking scripts.");
        }
        else if (!hasCookiePage) {
            warn("Missing cookie policy / consent notice", "Tracking or analytics scripts were detected without a cookie policy link or cookie consent banner.");
        }
    }
    else if (hasCookiePolicyLink) {
        pass("Cookie policy linked", "A cookie policy link is accessible.");
    }
    return { findings, context };
}
