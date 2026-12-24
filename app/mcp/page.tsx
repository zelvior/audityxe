import type { Metadata } from "next";
import { canonicalMeta, SITE_URL } from "@/lib/seo";
import { NPM_URL, GITHUB_URL } from "@/lib/seo-content";
import SeoPage, { FaqSection, RelatedLinks, faqJsonLd, techArticleJsonLd } from "@/components/seo/SeoPage";
import CopyBlock from "@/components/mcp/CopyBlock";
import McpLiveStatus from "@/components/mcp/McpLiveStatus";
import {
  AGENT_PROMPT,
  AGENT_PROMPT_SHORT,
  AUDIT_CATEGORIES,
  CLIENT_SETUPS,
  HOSTED_STEPS,
  MCP_FAQS,
  MCP_HOSTED_URL,
  MCP_PACKAGE,
  SOURCE_STEPS,
  TOOLS,
} from "@/lib/mcp-content";

const DESCRIPTION =
  "Connect Claude, Cursor, VS Code Copilot, or Windsurf to Audityxe with the Model Context Protocol. Setup steps for each client, copy-paste prompts for AI agents, and a live connection status.";

export const metadata: Metadata = {
  ...canonicalMeta("mcp"),
  title: "Audityxe MCP Server: Connect AI Agents to Website Audits",
  description: DESCRIPTION,
};

const SOURCE_CONFIG = `{
  "mcpServers": {
    "audityxe": {
      "command": "node",
      "args": ["/absolute/path/to/audityxe/mcp/dist/src/stdio.js"]
    }
  }
}`;

const SOURCE_BUILD = `git clone https://github.com/zelvior/audityxe.git
cd audityxe/cli && npm ci
cd ../mcp && npm ci && npm run build`;

const ENV_VARS = [
  { name: "AUDITYXE_PSI_KEY", what: "Your own free Google PageSpeed Insights key. Adds the real-browser Lighthouse pass." },
  { name: "AUDITYXE_MCP_ALLOW_LOCAL", what: "Set to 1 to allow auditing localhost and private addresses. Off by default as an SSRF guard." },
];

export default function McpPage() {
  return (
    <SeoPage
      crumbs={[{ name: "MCP server", path: "/mcp" }]}
      eyebrow="Model Context Protocol"
      title="Audityxe MCP server"
      directQuestion="How do I let my AI agent run Audityxe audits?"
      directAnswer={`Add the ${MCP_PACKAGE} server to Claude, Cursor, VS Code, or Windsurf, then ask your agent to audit a URL. Audits run on your machine, are free, and have no account or rate limit.`}
      jsonLd={[
        techArticleJsonLd({ path: "/mcp", headline: "Audityxe MCP server", description: DESCRIPTION }),
        faqJsonLd(MCP_FAQS),
        {
          "@context": "https://schema.org",
          "@type": "SoftwareApplication",
          "@id": `${SITE_URL}/mcp#software`,
          name: "Audityxe MCP server",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Windows, macOS, Linux",
          softwareRequirements: "Node.js 18.17.0 or newer",
          downloadUrl: NPM_URL,
          codeRepository: GITHUB_URL,
          offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          publisher: { "@id": `${SITE_URL}/#organization` },
          description: DESCRIPTION,
        },
      ]}
    >
      <McpLiveStatus />

      <section aria-labelledby="what" className="mb-10">
        <h2 id="what" className="font-display font-semibold text-xl mb-3">
          What it does
        </h2>
        <p className="text-sm text-text-secondary mb-4">
          The MCP server gives an AI agent a set of tools. The agent calls them when you ask for an audit, and it reads the results. The audit engine is the same one that powers the website and{" "}
          <a href="/cli" className="text-primary hover:underline">audityxe-cli</a>. It runs on your machine.
        </p>
        <div className="overflow-x-auto rounded-card border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-mono text-text-secondary border-b border-border">
                <th className="p-3">Tool</th>
                <th className="p-3">Where it runs</th>
                <th className="p-3">What it does</th>
              </tr>
            </thead>
            <tbody>
              {TOOLS.map((t) => (
                <tr key={t.name} className="border-b border-border last:border-0 align-top">
                  <td className="p-3 font-mono text-xs whitespace-nowrap">
                    {t.name}
                    <div className="font-sans text-[11px] text-text-secondary mt-1">{t.inputs}</div>
                  </td>
                  <td className="p-3 text-xs whitespace-nowrap">{t.where === "local" ? "Your machine" : "audityxe.xyz"}</td>
                  <td className="p-3 text-text-secondary">{t.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="connect" className="mb-10">
        <h2 id="connect" className="font-display font-semibold text-xl mb-3">
          Connect your client
        </h2>
        <p className="text-sm text-text-secondary mb-4">
          Pick your client below. Each one has a short set of manual steps and a config to paste. You will need Node.js 18.17 or newer.
        </p>

        {CLIENT_SETUPS.map((c) => (
          <div key={c.id} id={c.id} className="glass rounded-card p-4 sm:p-5 mb-4 scroll-mt-24">
            <h3 className="font-display font-semibold text-base mb-2">{c.label}</h3>
            <p className="text-xs font-mono text-text-secondary whitespace-pre-line mb-3">{c.location}</p>
            <ol className="list-decimal pl-5 space-y-1 text-sm text-text-secondary mb-3">
              {c.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <CopyBlock code={c.snippet} label={c.language === "bash" ? "Terminal command" : "Config"} language={c.language} />
          </div>
        ))}
      </section>

      <section aria-labelledby="source" className="mb-10">
        <h2 id="source" className="font-display font-semibold text-xl mb-3">
          Run from source (works before the npm package is published)
        </h2>
        <ol className="list-decimal pl-5 space-y-1 text-sm text-text-secondary mb-3">
          {SOURCE_STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <CopyBlock label="Build commands" code={SOURCE_BUILD} language="bash" />
        <CopyBlock label="Config (replace the path)" code={SOURCE_CONFIG} language="json" />
      </section>

      <section aria-labelledby="hosted" className="mb-10">
        <h2 id="hosted" className="font-display font-semibold text-xl mb-3">
          Hosted endpoint (discovery only)
        </h2>
        <p className="text-sm text-text-secondary mb-3">
          Endpoint: <code className="font-mono text-xs break-all">{MCP_HOSTED_URL}</code>
        </p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-text-secondary mb-3">
          {HOSTED_STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="prompt" className="mb-10">
        <h2 id="prompt" className="font-display font-semibold text-xl mb-3">
          Prompts for AI agents
        </h2>
        <p className="text-sm text-text-secondary mb-3">
          Paste the full instructions into your agent&apos;s system prompt or project rules file (for example CLAUDE.md, .cursorrules, or Copilot instructions). They tell the agent how to use the tools and how to report results honestly.
        </p>
        <CopyBlock label="Full agent instructions" code={AGENT_PROMPT} language="text" />
        <CopyBlock label="One-line request" code={AGENT_PROMPT_SHORT} language="text" />
      </section>

      <section aria-labelledby="categories" className="mb-10">
        <h2 id="categories" className="font-display font-semibold text-xl mb-3">
          What the audit scores
        </h2>
        <dl className="space-y-3 text-sm">
          {AUDIT_CATEGORIES.map((c) => (
            <div key={c.key} className="flex flex-col sm:flex-row sm:gap-4">
              <dt className="font-semibold sm:w-56 shrink-0">{c.label}</dt>
              <dd className="text-text-secondary">{c.checks}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="env" className="mb-10">
        <h2 id="env" className="font-display font-semibold text-xl mb-3">
          Optional settings
        </h2>
        <dl className="space-y-3 text-sm">
          {ENV_VARS.map((e) => (
            <div key={e.name} className="flex flex-col sm:flex-row sm:gap-4">
              <dt className="font-mono text-xs sm:w-64 shrink-0">{e.name}</dt>
              <dd className="text-text-secondary">{e.what}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-text-secondary mt-4">
          Privacy: audits run on your machine. The only network requests go to the site you audit, and to Google PageSpeed if you set your own key.
        </p>
      </section>

      <FaqSection faqs={MCP_FAQS} />
      <RelatedLinks
        links={[
          { href: "/cli", label: "Audityxe CLI", description: "The same engine as a command-line tool, with a CI gate." },
          { href: "/api-docs", label: "REST API", description: "The hosted API used by the website." },
          { href: "/checks", label: "What we check", description: "Every audit module, explained." },
          { href: "/integrations", label: "CI/CD integrations", description: "GitHub Actions, GitLab, and more." },
        ]}
      />
    </SeoPage>
  );
}
