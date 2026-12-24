// Pure constants for the MCP OAuth server. No Firebase imports, so discovery documents and tests stay light.
import { SITE_URL } from "./seo";

export const OAUTH_ISSUER = SITE_URL;
export const MCP_RESOURCE = `${SITE_URL}/api/mcp`;
