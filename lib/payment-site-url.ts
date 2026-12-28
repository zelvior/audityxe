// Base URL that payment providers send customers back to (success/cancel pages) and that
// NOWPayments uses for its IPN callback. It is adaptive so the custom domain can expire without
// breaking payments:
//
//   1. PAYMENT_SITE_URL, if set to an https origin (explicit operator override).
//   2. The request's own host, but only when it is one of our hosts: the production domains, this
//      deployment's Vercel URL, or localhost in development. Anything else is ignored, so a
//      spoofed Host header can never redirect a customer or a provider callback elsewhere.
//   3. DEFAULT_PAYMENT_SITE_URL, the stable Vercel domain.
//
// This is used only for payment flows. SEO, sitemap, canonical, and share links keep using SITE_URL
// in lib/seo.ts.

export const DEFAULT_PAYMENT_SITE_URL = "https://audityxe.vercel.app";

const OUR_HOSTS = new Set(["audityxe.xyz", "www.audityxe.xyz", "audityxe.vercel.app"]);

type HeaderSource = { headers: { get(name: string): string | null } };

function originOf(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    if (u.pathname !== "/" || u.search || u.hash) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function paymentSiteUrl(req?: HeaderSource | null, env: NodeJS.ProcessEnv = process.env): string {
  const override = originOf(env.PAYMENT_SITE_URL);
  if (override) return override;

  const host = (req?.headers.get("x-forwarded-host") || req?.headers.get("host") || "").split(",")[0].trim().toLowerCase();
  if (host) {
    const ownVercel = (env.VERCEL_URL || "").trim().toLowerCase();
    if (OUR_HOSTS.has(host) || (ownVercel && host === ownVercel)) return `https://${host}`;
    if (env.NODE_ENV !== "production" && /^localhost(:\d+)?$/.test(host)) return `http://${host}`;
  }
  return DEFAULT_PAYMENT_SITE_URL;
}
