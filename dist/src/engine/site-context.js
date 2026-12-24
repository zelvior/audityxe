"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectSiteContext = detectSiteContext;
const html_parse_1 = require("./html-parse");
const TRACKING_AND_ANALYTICS_DOMAINS = [
    "googletagmanager.com",
    "google-analytics.com",
    "analytics.google.com",
    "segment.com",
    "segment.io",
    "mixpanel.com",
    "amplitude.com",
    "fullstory.com",
    "hotjar.com",
    "clarity.ms",
    "clarity.microsoft.com",
    "heap.io",
    "heapanalytics.com",
    "posthog.com",
    "usefathom.com",
    "cdn.usefathom.com",
    "umami",
    "plausible.io",
    "va.vercel-scripts.com",
    "static.cloudflareinsights.com",
    "snap.licdn.com",
    "analytics.twitter.com",
    "ct.pinterest.com",
    "bat.bing.com",
    "doubleclick.net",
    "connect.facebook.net",
    "cdn.cookielaw.org",
    "consent.cookiebot.com",
];
const COOKIE_CONSENT_SIGNALS = [
    "cookie-consent",
    "cookieconsent",
    "cookie-banner",
    "cookiebanner",
    "cookie-notice",
    "cookie-policy-banner",
    "gdpr-banner",
    "gdpr-consent",
    "cmp-container",
    "onetrust",
    "cookiebot",
    "osano",
    "truste",
    "termly",
    "iubenda",
    "klaro",
    "complianz",
    "usercentrics",
];
const STRONG_LOGIN_PATH_RE = /(?:^|\/)(?:login|log-in|signin|sign-in|auth|authenticate|sso)(?:\/|$)/i;
const STRONG_COMMERCIAL_PATH_RE = /(?:^|\/)(?:pricing|plans|checkout|cart|shop|store|buy|subscribe|product)(?:\/|$)/i;
const BLOG_OR_DOCS_PATH_RE = /(?:^|\/)(?:blog|news|articles?|posts?|docs|documentation|guides?|changelog|learn)(?:\/|$)/i;
function detectSiteContext(url, html, isHomepage) {
    const doc = (0, html_parse_1.parseHtmlDocument)(html, url);
    const { $ } = doc;
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname || "/";
    // Separate visible DOM text from <script>/<style>/<noscript>/<svg> so inline JS
    // and JSON-LD strings like `"price"`, `"USD"`, `"dashboard"`, `"log in"` never
    // falsely classify a static/portfolio/blog site as commercial SaaS or a login page!
    const visibleText = doc.visibleBodyLower;
    const titleText = ($("title").first().text() || "").trim().toLowerCase();
    const h1Text = ($("h1").first().text() || "").trim().toLowerCase();
    const combinedHeading = `${titleText} ${h1Text}`.trim();
    // Structured JSON-LD @types are intentional metadata, safe to read specifically
    const jsonLdTypes = [];
    $('script[type*="ld+json" i]').each((_, el) => {
        const raw = $(el).html() || "";
        try {
            const parsed = JSON.parse(raw);
            const collect = (node) => {
                if (!node || typeof node !== "object")
                    return;
                if (Array.isArray(node)) {
                    node.forEach(collect);
                    return;
                }
                const obj = node;
                if (typeof obj["@type"] === "string")
                    jsonLdTypes.push(obj["@type"].toLowerCase());
                if (Array.isArray(obj["@type"])) {
                    obj["@type"].forEach((t) => typeof t === "string" && jsonLdTypes.push(t.toLowerCase()));
                }
                if (obj["@graph"])
                    collect(obj["@graph"]);
            };
            collect(parsed);
        }
        catch {
            /* ignore malformed JSON-LD */
        }
    });
    // --- Forms (actual DOM <form> elements only — not text inside scripts) ---
    let hasPasswordInput = false;
    let hasEmailInput = false;
    let hasSearchInput = false;
    let hasPaymentInput = false;
    let hasNewsletterSignup = false;
    let hasContactForm = false;
    let hasLoginForm = false;
    let hasSignupForm = false;
    $("form").each((_, form) => {
        const f = $(form);
        const attrs = `${f.attr("id") || ""} ${f.attr("class") || ""} ${f.attr("action") || ""} ${f.attr("aria-label") || ""}`.toLowerCase();
        const inputs = f.find("input, select, textarea");
        const inputTypes = inputs
            .toArray()
            .map((i) => ($(i).attr("type") || ($(i).is("textarea") ? "textarea" : "text")).toLowerCase());
        const inputNames = inputs
            .toArray()
            .map((i) => `${$(i).attr("name") || ""} ${$(i).attr("id") || ""} ${$(i).attr("placeholder") || ""}`.toLowerCase())
            .join(" ");
        const hasPw = inputTypes.includes("password");
        const hasEmail = inputTypes.includes("email") || /email|e-mail/.test(inputNames);
        const hasSearch = inputTypes.includes("search") || /\bsearch\b/.test(`${attrs} ${inputNames}`) && !hasPw && !hasEmail;
        const hasCardOrBilling = /card-number|cardnumber|cc-number|cvv|cvc|credit-card|billing|stripe-element|payment/.test(`${attrs} ${inputNames}`);
        const hasTextarea = f.find("textarea").length > 0;
        if (hasPw)
            hasPasswordInput = true;
        if (hasEmail)
            hasEmailInput = true;
        if (hasSearch)
            hasSearchInput = true;
        if (hasCardOrBilling)
            hasPaymentInput = true;
        // Strict form classification — a login form has password + sign-in context
        if (hasPw && /login|log-in|signin|sign-in|auth|password/.test(`${attrs} ${inputNames}`)) {
            hasLoginForm = true;
        }
        else if (hasPw && /signup|sign-up|register|create-account|join/.test(`${attrs} ${inputNames}`)) {
            hasSignupForm = true;
        }
        else if (hasPw && !/signup|register/.test(attrs)) {
            hasLoginForm = true;
        }
        else if (hasPw) {
            hasSignupForm = true;
        }
        // Contact form: textarea or message fields + contact context
        if (!hasPw &&
            (hasTextarea || /message|inquiry|enquiry|subject/.test(inputNames)) &&
            /contact|support|feedback|message|reach|get-in-touch/.test(`${attrs} ${inputNames}`)) {
            hasContactForm = true;
        }
        // Newsletter signup: single email input + subscribe/newsletter context
        if (!hasPw && !hasTextarea && hasEmail && /newsletter|subscribe|signup|mailing-list|updates|waitlist/.test(`${attrs} ${inputNames}`)) {
            hasNewsletterSignup = true;
        }
    });
    // Standalone searchbox / role=search
    const hasSearchFeature = hasSearchInput ||
        $('[role="search"], input[type="search"]').length > 0;
    // --- Login page detection (never triggered by a header "Log in" nav link!) ---
    const isLoginPage = hasLoginForm &&
        (STRONG_LOGIN_PATH_RE.test(pathname) ||
            /(?:^|\b)(?:log in|login|sign in|signin)(?:$|\b)/.test(combinedHeading) ||
            $('[data-login-form], form[action*="login" i], form[action*="signin" i]').length > 0);
    // --- Links (strict DOM inspection) ---
    const linkHrefs = [];
    const linkTexts = [];
    $("a[href]").each((_, el) => {
        const href = ($(el).attr("href") || "").trim();
        const text = $(el).text().trim().toLowerCase();
        if (href)
            linkHrefs.push(href.toLowerCase());
        if (text)
            linkTexts.push(text);
    });
    const allLinkHrefs = linkHrefs.join("\n");
    const allLinkTexts = linkTexts.join("\n");
    const hasPrivacyLink = linkHrefs.some((h, idx) => {
        if (h.startsWith("#"))
            return false; // ignore #privacy anchor jumps
        const text = linkTexts[idx] || "";
        const cleanPath = h.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/+$/, "");
        // Reject blog/article/recipe paths like /blog/privacy-tips or /recipes/cookie
        if (/^\/(?:blog|news|articles?|posts?|recipes?)\//i.test(cleanPath))
            return false;
        return (/(?:^|\/)(?:privacy-policy|privacy|privacy_notice|datenschutz|politique-de-confidentialite|privacidad|informativa-privacy)(?:\.html?)?$/i.test(cleanPath) ||
            /\b(?:privacy policy|privacy notice|datenschutzerkl[aä]rung)\b/.test(text) && !/^\/(?:blog|news|articles?)\//i.test(cleanPath));
    });
    const hasTermsLink = linkHrefs.some((h, idx) => {
        if (h.startsWith("#"))
            return false;
        const text = linkTexts[idx] || "";
        const cleanPath = h.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/+$/, "");
        if (/^\/(?:blog|news|articles?|posts?)\//i.test(cleanPath))
            return false;
        return (/(?:^|\/)(?:terms-of-service|terms-and-conditions|terms-of-use|terms|tos|agb|conditions-generales)(?:\.html?)?$/i.test(cleanPath) ||
            /\b(?:terms of service|terms of use|terms & conditions|terms and conditions|allgemeine gesch[aä]ftsbedingungen)\b/.test(text) &&
                !/^\/(?:blog|news|articles?)\//i.test(cleanPath));
    });
    const hasCookiePolicyLink = linkHrefs.some((h, idx) => {
        if (h.startsWith("#"))
            return false;
        const text = linkTexts[idx] || "";
        const cleanPath = h.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/+$/, "");
        if (/^\/(?:blog|news|articles?|posts?|recipes?)\//i.test(cleanPath))
            return false;
        return (/(?:^|\/)(?:cookie-policy|cookies-policy|cookie-notice|cookies|richtlinie-cookies)(?:\.html?)?$/i.test(cleanPath) ||
            /\b(?:cookie policy|cookie notice)\b/.test(text) && !/^\/(?:blog|news|articles?|recipes?)\//i.test(cleanPath));
    });
    // Contact info satisfied by EITHER a contact page link OR visible on-page email / phone!
    const hasMailtoOrTelLink = linkHrefs.some((h) => h.startsWith("mailto:") || h.startsWith("tel:"));
    const hasVisibleEmailOrPhone = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(visibleText) ||
        /(?:^|[^\d])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{3,4}[\s.-])\d{3,4}[\s.-]\d{3,4}(?:[^\d]|$)/.test(visibleText);
    const hasContactPageLink = linkHrefs.some((h, idx) => {
        if (h.startsWith("#"))
            return false;
        const text = linkTexts[idx] || "";
        const cleanPath = h.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/+$/, "");
        if (/^\/(?:blog|news|articles?)\//i.test(cleanPath))
            return false;
        return (/(?:^|\/)(?:contact-us|contact|contacto|kontakt|impressum|support|help)(?:\.html?)?$/i.test(cleanPath) ||
            /^(?:contact|contact us|get in touch|impressum)$/.test(text));
    });
    const hasContactInfo = hasContactPageLink || hasMailtoOrTelLink || hasVisibleEmailOrPhone || hasContactForm;
    // --- Cookie consent banner detection (exclude raw <script> contents) ---
    const bodyHtmlNoScripts = html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
        .toLowerCase();
    const hasCookieConsentBanner = COOKIE_CONSENT_SIGNALS.some((sig) => bodyHtmlNoScripts.includes(sig) || allLinkHrefs.includes(sig));
    // --- Analytics & tracking scripts (comprehensive list including GTM, Vercel/CF Insights, PostHog, Fathom, Umami, LinkedIn/Twitter/Pinterest/Bing ads, CMPs) ---
    const scriptSrcs = $("script[src]")
        .toArray()
        .map((el) => ($(el).attr("src") || "").toLowerCase());
    const inlineScriptText = $("script:not([src])")
        .toArray()
        .map((el) => ($(el).html() || "").toLowerCase())
        .join("\n");
    const hasAnalyticsOrTrackerInInline = /gtag\s*\(|google-analytics|gtag\/js|posthog\.init|plausible\.io|umami\.track|fathom\.track|clarity\s*\(|mixpanel\.init|amplitude\.getInstance|_paq\.push|lintrk\s*\(|fbq\s*\(/.test(inlineScriptText);
    const hasTrackingScripts = hasAnalyticsOrTrackerInInline ||
        scriptSrcs.some((src) => TRACKING_AND_ANALYTICS_DOMAINS.some((d) => src.includes(d)));
    const hasAnalyticsScripts = hasTrackingScripts;
    // --- Search / UGC / Payment signals ---
    const hasUserGeneratedContent = /comment|discussion|forum|reply|user-review|rating|ugc/i.test(allLinkTexts) ||
        $('[itemprop="comment"], #comments, .comments-area, [data-comments]').length > 0;
    const hasPaymentForms = hasPaymentInput ||
        /checkout|add-to-cart|shopping-cart|buy-now|payment|stripe|paypal/i.test(allLinkHrefs);
    // --- Site Type Classification (visible DOM + JSON-LD + URL structure; tracks confidence!) ---
    const hasBlogJsonLd = jsonLdTypes.some((t) => ["article", "blogposting", "newsarticle"].includes(t));
    const hasProductJsonLd = jsonLdTypes.some((t) => ["product", "offer"].includes(t));
    const hasDocsJsonLd = jsonLdTypes.some((t) => ["techarticle", "apiReference".toLowerCase()].includes(t));
    const hasSoftwareJsonLd = jsonLdTypes.some((t) => ["softwareapplication", "webapplication"].includes(t));
    const hasCartOrProductLinks = /(?:^|\/)(?:cart|basket|checkout|shop|store|products?|collections?)(?:\/|$|[?#])/i.test(allLinkHrefs) ||
        /\b(?:add to cart|buy now|shop now|checkout)\b/.test(allLinkTexts);
    const hasPricingLinks = /(?:^|\/)(?:pricing|plans|subscribe|billing)(?:\/|$|[?#])/i.test(allLinkHrefs) ||
        /\b(?:pricing|view plans|per month|\/mo\b|\/yr\b|start free trial)\b/.test(visibleText);
    const hasBlogStructure = hasBlogJsonLd ||
        $("article").length >= 2 ||
        /(?:^|\/)(?:blog|articles?|posts?|news|archives?)(?:\/|$|[?#])/i.test(pathname) ||
        (isHomepage && /\/blog(?:\/|$)/i.test(allLinkHrefs) && $("article").length >= 1);
    const hasDocsStructure = hasDocsJsonLd ||
        /(?:^|\/)(?:docs|documentation|api-reference|guides?|handbook)(?:\/|$)/i.test(pathname) ||
        ($('nav [class*="sidebar"], aside [class*="toc"], .docs-sidebar, [data-docs]').length > 0);
    const webAppDomSignals = $('[data-dashboard], [data-app-shell], [role="application"], #__next[data-app], #app[data-spa]').length > 0;
    const isWebApp = isLoginPage ||
        (hasSoftwareJsonLd && (hasLoginForm || hasSignupForm || webAppDomSignals)) ||
        (webAppDomSignals && /dashboard|workspace|sign in|log in|my account/.test(visibleText)) ||
        (hasLoginForm && hasSignupForm && /dashboard|workspace|free trial|get started/.test(visibleText));
    const isEcommerce = hasPaymentForms ||
        hasProductJsonLd ||
        (hasCartOrProductLinks && /\b(?:cart|checkout|shop|shipping|add to cart|buy now)\b/.test(visibleText));
    let siteType = "other";
    let siteTypeConfidence = "low";
    if (hasDocsStructure) {
        siteType = "docs";
        siteTypeConfidence = "high";
    }
    else if (isEcommerce) {
        siteType = "ecommerce";
        siteTypeConfidence = "high";
    }
    else if (hasBlogStructure && !isWebApp && !isEcommerce) {
        siteType = "blog";
        siteTypeConfidence = hasBlogJsonLd || /\/blog\//i.test(pathname) ? "high" : "medium";
    }
    else if (isWebApp || (hasPricingLinks && (hasSignupForm || hasLoginForm || hasSoftwareJsonLd))) {
        siteType = "saas";
        siteTypeConfidence = hasPricingLinks && (hasSignupForm || hasLoginForm || hasSoftwareJsonLd) ? "high" : "medium";
    }
    else if ($("article").length === 0 &&
        !hasPricingLinks &&
        !isEcommerce &&
        !isWebApp &&
        /portfolio|selected work|case stud(?:y|ies)|projects|freelance|illustrat|photograph|designer|developer/.test(`${combinedHeading} ${visibleText.slice(0, 1500)}`)) {
        siteType = "portfolio";
        siteTypeConfidence = "medium";
    }
    else if (hasPricingLinks ||
        hasContactForm ||
        (isHomepage && visibleText.length > 300 && (h1Text.length > 0 || $("[class*='hero'], .hero, #hero").length > 0))) {
        siteType = "marketing";
        siteTypeConfidence = hasPricingLinks || hasContactForm ? "medium" : "low";
    }
    const isBlogOrContent = siteType === "blog" || siteType === "docs";
    const isCommercial = siteType === "ecommerce" ||
        siteType === "saas" ||
        hasPricingLinks ||
        isEcommerce ||
        hasPaymentForms;
    return {
        siteType,
        siteTypeConfidence,
        isLoginPage,
        isWebApp,
        isBlogOrContent,
        isEcommerce,
        isCommercial,
        hasContactInfo,
        hasPrivacyLink,
        hasTermsLink,
        hasCookiePolicyLink,
        hasCookieConsentBanner,
        hasAnalyticsScripts,
        hasTrackingScripts,
        hasNewsletterSignup,
        hasSearchFeature,
        hasUserGeneratedContent,
        hasPaymentForms,
        hasContactForm,
        hasLoginForm,
        hasSignupForm,
    };
}
