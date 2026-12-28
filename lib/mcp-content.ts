// Shared content for the MCP server: used by the /mcp page, the hosted MCP
// endpoint (get_setup_instructions tool), and tests. Plain data, no I/O.

export const MCP_PACKAGE = "audityxe-mcp";
export const MCP_HOSTED_URL = "https://audityxe.xyz/api/mcp";
export const MCP_STATUS_URL = "/api/mcp/status";
export const MCP_PROTOCOL_VERSION = "2025-06-18";

export const LOCAL_SERVER_KEY = "audityxe";

export const LOCAL_CONFIG = {
  mcpServers: {
    [LOCAL_SERVER_KEY]: {
      command: "npx",
      args: ["-y", MCP_PACKAGE],
    },
  },
} as const;

export const SOURCE_CONFIG = (absolutePath: string) => ({
  mcpServers: {
    [LOCAL_SERVER_KEY]: {
      command: "node",
      args: [absolutePath],
    },
  },
});

export type ClientId = "claude-desktop" | "claude-code" | "cursor" | "vscode" | "windsurf" | "generic";

export interface ClientSetup {
  id: ClientId;
  label: string;
  /** Where the config lives. Empty when the client uses a command instead. */
  location: string;
  steps: string[];
  /** Copy-paste block. */
  snippet: string;
  language: "json" | "bash";
}

const SERVER_JSON = JSON.stringify(LOCAL_CONFIG, null, 2);

export const CLIENT_SETUPS: ClientSetup[] = [
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    location: "macOS: ~/Library/Application Support/Claude/claude_desktop_config.json\nWindows: %APPDATA%\\Claude\\claude_desktop_config.json",
    steps: [
      "Open Claude Desktop, then go to Settings → Developer → Edit Config.",
      "Paste the JSON below into claude_desktop_config.json. If the file already has an mcpServers section, add the audityxe entry inside it.",
      "Fully quit and reopen Claude Desktop.",
      "Start a new chat and look for audityxe in the tools menu.",
    ],
    snippet: SERVER_JSON,
    language: "json",
  },
  {
    id: "claude-code",
    label: "Claude Code",
    location: "Run this in your terminal.",
    steps: [
      "Run the command below.",
      "Check it with claude mcp list. audityxe should be listed as connected.",
      "In a Claude Code session, ask it to audit a URL.",
    ],
    snippet: "claude mcp add audityxe -- npx -y audityxe-mcp",
    language: "bash",
  },
  {
    id: "cursor",
    label: "Cursor",
    location: "Global: ~/.cursor/mcp.json\nProject only: .cursor/mcp.json",
    steps: [
      "Create or open the mcp.json file above and paste the JSON below.",
      "Open Cursor Settings → MCP, then refresh. audityxe should show a green status.",
      "Ask the agent in chat to audit a URL.",
    ],
    snippet: SERVER_JSON,
    language: "json",
  },
  {
    id: "vscode",
    label: "VS Code (GitHub Copilot agent mode)",
    location: ".vscode/mcp.json in your workspace",
    steps: [
      "Create .vscode/mcp.json and paste the JSON below.",
      "Click Start above the audityxe entry, or run MCP: List Servers from the command palette.",
      "In Copilot Chat, switch to Agent mode and enable the audityxe tools.",
    ],
    snippet: JSON.stringify(
      { servers: { [LOCAL_SERVER_KEY]: { type: "stdio", command: "npx", args: ["-y", MCP_PACKAGE] } } },
      null,
      2
    ),
    language: "json",
  },
  {
    id: "windsurf",
    label: "Windsurf",
    location: "~/.codeium/windsurf/mcp_config.json",
    steps: [
      "Open the file above, or open Windsurf Settings → Cascade → MCP Servers and choose Edit raw config.",
      "Paste the JSON below and save.",
      "Refresh the MCP servers list in Cascade.",
    ],
    snippet: SERVER_JSON,
    language: "json",
  },
  {
    id: "generic",
    label: "Any other MCP client (stdio)",
    location: "Use your client's MCP server settings.",
    steps: [
      "Set the command to npx and the arguments to -y audityxe-mcp.",
      "Use stdio as the transport. Do not write anything else to stdout.",
      "Optional: set AUDITYXE_PSI_KEY (your own Google PageSpeed key) in the server's environment.",
    ],
    snippet: JSON.stringify({ command: "npx", args: ["-y", MCP_PACKAGE] }, null, 2),
    language: "json",
  },
];

/** Steps that work from a clone of the repository, without installing a published package. */
export const SOURCE_STEPS: string[] = [
  "Clone the repository: git clone https://github.com/zelvior/audityxe.git",
  "Install the CLI engine and the MCP server: cd audityxe/cli && npm ci && cd ../mcp && npm ci && npm run build",
  "Point your client at the built server. Replace /absolute/path with the full path to audityxe/mcp, then paste this config:",
];

export const HOSTED_STEPS: string[] = [
  "Add this URL in any client that supports remote MCP servers with OAuth (Streamable HTTP): " + MCP_HOSTED_URL,
  "Your client opens a sign-in page on audityxe.xyz. Sign in with your Audityxe account, review what the client is asking for, and click Allow. The client then receives a short-lived token that works only for this server.",
  "Access tokens last one hour and refresh automatically. Refresh tokens last 30 days and rotate on every use. Reusing an old refresh token signs that session out.",
  "Limits: 60 requests per minute per network and 120 per account. Requests over the limit get HTTP 429 with a Retry-After header.",
  "The hosted endpoint is for discovery only. It returns status, the audit category list, and setup instructions. It does not run audits.",
  "To run audits, use the local server above. Local audits are free, unlimited, and run on your machine.",
];

export interface ToolInfo {
  name: string;
  where: "local" | "hosted";
  description: string;
  inputs: string;
}

export const TOOLS: ToolInfo[] = [
  {
    name: "audit_website",
    where: "local",
    description:
      "Runs a full audit and returns 0-10 scores for six categories, the overall score, a security grade, and the top findings with evidence and fixes. Optional competitor comparison.",
    inputs: "url (required), competitor_url, crawl_mode: fast | deep | max | ultra",
  },
  {
    name: "get_fix_prompt",
    where: "local",
    description:
      "Returns a copy-paste remediation prompt for Cursor, Claude Code, Copilot, or Windsurf listing every confirmed finding with its code snippet. Reuses a recent audit of the same site.",
    inputs: "url (required), crawl_mode, max_issues (1-100)",
  },
  {
    name: "audityxe_status",
    where: "hosted",
    description: "Returns the status of the hosted endpoint, its version, and the tools it offers.",
    inputs: "none",
  },
  {
    name: "list_audit_categories",
    where: "hosted",
    description: "Lists the six audit categories and what each one checks.",
    inputs: "none",
  },
  {
    name: "get_setup_instructions",
    where: "hosted",
    description: "Returns the connection steps and config snippet for one client.",
    inputs: "client: claude-desktop | claude-code | cursor | vscode | windsurf | generic",
  },
];

export interface AuditCategory {
  key: "messaging" | "uiux" | "cro" | "seo" | "brand" | "security";
  label: string;
  checks: string;
}

export const AUDIT_CATEGORIES: AuditCategory[] = [
  { key: "messaging", label: "Messaging & Clarity", checks: "Whether the headline and copy say what the product does, for whom, and why it matters." },
  { key: "uiux", label: "UI/UX & Accessibility", checks: "Viewport, landmarks, form labels, heading structure, and other accessibility basics." },
  { key: "cro", label: "CRO & Conversion Path", checks: "Calls to action, lead-capture forms, contact links, and trust signals." },
  { key: "seo", label: "SEO Foundations", checks: "Title, meta description, canonical, robots, sitemap, Open Graph, structured data, and AI crawler access." },
  { key: "brand", label: "Brand & Social Presence", checks: "Social profiles, logo and favicon, and consistent identity signals." },
  { key: "security", label: "Security & Trust", checks: "HTTPS and TLS, security headers, cookies, CORS, DNS email authentication, and legal pages." },
];

export const AGENT_PROMPT = `You have access to the Audityxe MCP server. Use it to audit websites and to explain results.

How to work:
1. When the user gives a URL, call audit_website with that URL. Use crawl_mode "fast" unless the user asks for a deeper crawl.
2. Report the overall score (0-10), the six category scores, and the security grade. Say which category is weakest.
3. Report only findings that appear in the tool result, and quote their evidence. Do not invent scores, findings, or fixes.
4. If the user wants fixes, call get_fix_prompt and use its output. Make minimal changes that fit the user's codebase, and confirm before editing files.
5. After fixes are applied, run audit_website again and report the score change. Say so plainly if a score did not improve.
6. If a tool returns an error, show the message to the user. Do not guess at the cause.`;

export const AGENT_PROMPT_SHORT = "Use the Audityxe MCP tools to audit this site: [URL]. Report the overall score, the category scores, and the top findings with evidence. Then give me a prompt I can paste into my coding assistant to fix the top three issues.";

export const MCP_FAQS: { q: string; a: string }[] = [
  {
    q: "What is the Audityxe MCP server?",
    a: "It is a Model Context Protocol server that lets AI agents such as Claude, Cursor, and VS Code Copilot run Audityxe website audits as tools. It runs locally on your machine, using the same audit engine as the web app and audityxe-cli.",
  },
  {
    q: "Does the MCP server send my audit data to Audityxe?",
    a: "No. Audits run on your machine. The only network requests go to the site you audit, plus Google PageSpeed if you set AUDITYXE_PSI_KEY to your own key.",
  },
  {
    q: "Is it free? Is there a limit?",
    a: "It is free and has no account or rate limit, because it runs on your own machine. The hosted endpoint only offers discovery tools, so it has no audit quota.",
  },
  {
    q: "Why is there a hosted endpoint if audits are local?",
    a: "The hosted endpoint lets remote-capable clients check that Audityxe is reachable, list the audit categories, and fetch setup instructions. Audits stay local because they make requests to the target site and cost compute that the hosted API meters by plan.",
  },
  {
    q: "Can the agent audit localhost or private sites?",
    a: "Not by default. The engine blocks localhost and private addresses as an SSRF guard. Setting AUDITYXE_MCP_ALLOW_LOCAL=1 in the server's environment allows them, which is intended for local development.",
  },
];

export function clientSetupById(id: string): ClientSetup | undefined {
  return CLIENT_SETUPS.find((c) => c.id === id);
}
