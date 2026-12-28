import assert from "node:assert/strict";
import {
  isMonitorDue,
  isRegression,
  isAllowedThreshold,
  validateWebhookUrl,
  maskWebhook,
  normalizeMonitorUrl,
  alertText,
  webhookPayload,
  MONITOR_INTERVAL_MS,
} from "../lib/monitors";

const now = Date.parse("2026-12-28T06:00:00Z");
assert.equal(isMonitorDue(null, now), true, "never checked: due");
assert.equal(isMonitorDue("not a date", now), true, "bad timestamp: due");
assert.equal(isMonitorDue(new Date(now - MONITOR_INTERVAL_MS + 1000).toISOString(), now), false, "checked recently: not due");
assert.equal(isMonitorDue(new Date(now - MONITOR_INTERVAL_MS).toISOString(), now), true, "exactly a day: due");

assert.equal(isRegression(null, 4, 0.5), false, "no previous score: never an alert");
assert.equal(isRegression(7.0, 6.5, 0.5), true, "drop equal to threshold alerts");
assert.equal(isRegression(7.0, 6.6, 0.5), false, "smaller drop does not alert");
assert.equal(isRegression(6.0, 7.5, 0.5), false, "improvement does not alert");
assert.equal(isAllowedThreshold(1), true);
assert.equal(isAllowedThreshold(0.25), false, "unlisted threshold rejected");

const slack = validateWebhookUrl("https://hooks.slack.com/services/T000/B000/abcDEF123");
assert.equal(slack.ok, true);
assert.equal(slack.ok && slack.kind, "slack");
const discord = validateWebhookUrl("https://discord.com/api/webhooks/123456/token_abc-DEF");
assert.equal(discord.ok, true);
assert.equal(discord.ok && discord.kind, "discord");
assert.equal(validateWebhookUrl("http://hooks.slack.com/services/a/b").ok, false, "http rejected");
assert.equal(validateWebhookUrl("https://evil.example.com/services/a/b").ok, false, "other hosts rejected");
assert.equal(validateWebhookUrl("https://hooks.slack.com/other/path").ok, false, "wrong Slack path rejected");
assert.equal(validateWebhookUrl("https://user:pw@discord.com/api/webhooks/1/x").ok, false, "credentials rejected");
assert.equal(validateWebhookUrl("https://127.0.0.1/services/a/b").ok, false, "loopback rejected");

assert.equal(maskWebhook(null), null);
assert.equal(maskWebhook("https://hooks.slack.com/services/T0/B0/abcDEF123"), "hooks.slack.com/…F123");

assert.deepEqual(normalizeMonitorUrl("example.com/blog/"), { url: "https://example.com/blog/", host: "example.com" });
assert.deepEqual(normalizeMonitorUrl("https://Example.COM"), { url: "https://example.com", host: "example.com" });
assert.equal(normalizeMonitorUrl("localhost"), null, "single-label host rejected");
assert.equal(normalizeMonitorUrl("ftp://example.com"), null, "non-web scheme rejected");
assert.equal(normalizeMonitorUrl("   "), null, "empty rejected");

assert.equal(alertText("example.com", 7.25, 6.5), "Audityxe: example.com dropped from 7.3 to 6.5 out of 10.");
assert.deepEqual(JSON.parse(webhookPayload("slack", "hi")), { text: "hi" });
assert.deepEqual(JSON.parse(webhookPayload("discord", "hi")), { content: "hi" });

console.log("monitor tests passed");
