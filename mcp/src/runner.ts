import { runAudit } from "audityxe-cli/dist/src/engine/analyze";
import type { AuditRunner } from "./core";

/**
 * The real engine runner. Runs entirely on the user's machine: the only
 * network traffic is to the site being audited (and PageSpeed, only if the
 * user sets AUDITYXE_PSI_KEY). Localhost targets are blocked unless
 * AUDITYXE_MCP_ALLOW_LOCAL=1, which exists for local development and tests.
 */
export function createEngineRunner(env: Partial<NodeJS.ProcessEnv> = process.env): AuditRunner {
  const allowLocal = env.AUDITYXE_MCP_ALLOW_LOCAL === "1";
  const psiKey = env.AUDITYXE_PSI_KEY?.trim() || null;
  return (url, competitorUrl, options) =>
    runAudit(url, competitorUrl, {
      crawlMode: options.crawlMode,
      includePromo: false,
      includePageSpeed: Boolean(psiKey),
      psiByokKey: psiKey,
      allowLocal,
    });
}
