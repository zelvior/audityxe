import type { Metadata } from "next";
import ConsentClient from "@/components/mcp/ConsentClient";

// Consent screen for MCP clients. Not for search engines: every request carries
// per-client OAuth parameters, so there is nothing useful to index.
export const metadata: Metadata = {
  title: "Authorize MCP client | Audityxe",
  robots: { index: false, follow: false },
};

export default function AuthorizePage() {
  return <ConsentClient />;
}
