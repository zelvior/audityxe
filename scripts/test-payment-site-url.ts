import assert from "node:assert/strict";
import { paymentSiteUrl, DEFAULT_PAYMENT_SITE_URL } from "../lib/payment-site-url";

const req = (host: string | null, proto?: string) => ({
  headers: {
    get(name: string) {
      if (name === "host") return host;
      if (name === "x-forwarded-host") return proto ?? null;
      return null;
    },
  },
});
const prod = { NODE_ENV: "production" } as NodeJS.ProcessEnv;

// default is the stable Vercel domain, not the custom domain
assert.equal(DEFAULT_PAYMENT_SITE_URL, "https://audityxe.vercel.app");
assert.equal(paymentSiteUrl(null, prod), "https://audityxe.vercel.app");
assert.equal(paymentSiteUrl(req("evil.example"), prod), "https://audityxe.vercel.app", "unknown host ignored");

// our own hosts are used as-is (adaptive)
assert.equal(paymentSiteUrl(req("audityxe.xyz"), prod), "https://audityxe.xyz");
assert.equal(paymentSiteUrl(req("audityxe.vercel.app"), prod), "https://audityxe.vercel.app");
assert.equal(paymentSiteUrl(req("audityxe.xyz:443"), prod), "https://audityxe.vercel.app", "port is not an allowed host");

// this deployment's own Vercel URL (previews) is allowed
const preview = { NODE_ENV: "production", VERCEL_URL: "audityxe-git-x-team.vercel.app" } as NodeJS.ProcessEnv;
assert.equal(paymentSiteUrl(req("audityxe-git-x-team.vercel.app"), preview), "https://audityxe-git-x-team.vercel.app");
assert.equal(paymentSiteUrl(req("other-project.vercel.app"), preview), DEFAULT_PAYMENT_SITE_URL);

// forwarded host is honoured only when it is one of ours; first value wins
assert.equal(paymentSiteUrl(req("internal", "audityxe.xyz, evil.example"), prod), "https://audityxe.xyz");
assert.equal(paymentSiteUrl(req("internal", "evil.example"), prod), DEFAULT_PAYMENT_SITE_URL);

// explicit override must be a bare https origin
assert.equal(paymentSiteUrl(req("audityxe.xyz"), { ...prod, PAYMENT_SITE_URL: "https://pay.example.com/" } as NodeJS.ProcessEnv), "https://pay.example.com");
assert.equal(paymentSiteUrl(req("audityxe.xyz"), { ...prod, PAYMENT_SITE_URL: "http://pay.example.com" } as NodeJS.ProcessEnv), "https://audityxe.xyz", "http override rejected");
assert.equal(paymentSiteUrl(req("audityxe.xyz"), { ...prod, PAYMENT_SITE_URL: "https://pay.example.com/path" } as NodeJS.ProcessEnv), "https://audityxe.xyz", "path override rejected");
assert.equal(paymentSiteUrl(req("audityxe.xyz"), { ...prod, PAYMENT_SITE_URL: "not a url" } as NodeJS.ProcessEnv), "https://audityxe.xyz", "junk override rejected");

// localhost only outside production
assert.equal(paymentSiteUrl(req("localhost:3000"), { NODE_ENV: "development" } as NodeJS.ProcessEnv), "http://localhost:3000");
assert.equal(paymentSiteUrl(req("localhost:3000"), prod), DEFAULT_PAYMENT_SITE_URL);

console.log("payment-site-url: all checks passed");
