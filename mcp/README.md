# Audityxe MCP server

Let AI agents run **evidence-backed website audits** directly from chat. Claude Desktop, Claude Code,
Cursor, Windsurf, VS Code, and any other [Model Context Protocol](https://modelcontextprotocol.io)
host can call Audityxe as a tool and get back scores, a security grade, and exact findings with the
evidence behind each one, plus a ready-to-paste fix prompt.

It runs the same deterministic audit engine as the website and the `audityxe-cli` package. Everything
runs on your own machine. The only network requests go to the site you audit (and to Google
PageSpeed only if you provide your own key).

## Tools

| Tool | What it does |
|---|---|
| `audit_website` | Audits a URL. Returns a 0–10 score per category (messaging, UI/UX, CRO, SEO, brand, security), the overall score, a security grade (A+ to F), and the top 10 findings with problem, evidence, and fix. Optional `competitor_url` for a head-to-head. |
| `get_fix_prompt` | Returns a copy-paste remediation prompt for Cursor, Claude Code, Copilot, or Windsurf, listing every confirmed finding with its code snippet. Reuses the last audit of the same site for 10 minutes. |

Both accept `crawl_mode`: `fast` (default, homepage sample), `deep` (up to 25 pages), `max` (50), or `ultra` (100).

## Setup

Requires Node.js 18.17 or newer.

**Claude Desktop / Cursor / Windsurf** (`mcpServers` in the config file):

```json
{
  "mcpServers": {
    "audityxe": {
      "command": "npx",
      "args": ["-y", "audityxe-mcp"]
    }
  }
}
```

**Claude Code:**

```
claude mcp add audityxe -- npx -y audityxe-mcp
```

**Install straight from GitHub** (use this until the package is on npm):

```json
{
  "mcpServers": {
    "audityxe": {
      "command": "npx",
      "args": ["-y", "git+https://github.com/zelvior/audityxe.git#mcp-v1.0.0"]
    }
  }
}
```

`mcp-v1.0.0` is a tag whose tree is this `mcp/` directory, with the CLI pinned to a fixed commit.
Installing runs the build (`prepare`), so the first start takes longer.

**From a source checkout** (this repository):

```
cd cli && npm ci && cd ../mcp && npm ci && npm run build
node dist/src/stdio.js
```

### Optional environment variables

| Variable | Purpose |
|---|---|
| `AUDITYXE_PSI_KEY` | Your own free Google PageSpeed Insights API key. Adds a real-browser Lighthouse pass. Get one at https://developers.google.com/speed/docs/insights/v5/get-started |
| `AUDITYXE_MCP_ALLOW_LOCAL` | Set to `1` to allow auditing `localhost` and private addresses. Off by default as an SSRF guard. Intended for local development and tests. |

## Example prompts

- "Audit https://example.com and tell me the three most important things to fix."
- "Compare https://mysite.com with https://competitor.com on SEO and security."
- "Get the fix prompt for https://mysite.com and apply the top five fixes in this repo."

## Development

```
cd cli && npm ci && cd ../mcp
npm ci
npm test        # typecheck, build, then run the test suite
```

The test suite covers input validation, scoring summaries, caching and TTL, error handling, the MCP
protocol over an in-memory transport, the stdio binary over real JSON-RPC, and a real engine audit of
a local test site.

## Notes

- Audits are read-only. Neither tool modifies the audited site.
- `audityxe-cli` is pinned to a commit of this repository (`git+https://github.com/zelvior/audityxe.git#<sha>`,
  the `cli/` directory published as the `cli-v1.4.0` tag). The npm registry's latest release (1.3.1)
  has a different engine, so the pin is needed until a newer version is published to npm. Once it is,
  switch to a registry version range. `npm publish` runs `scripts/check-publishable.js`, which refuses
  local paths and any git dependency that is not pinned to a full commit SHA.
