// Discovery documents served from /.well-known. Pure, so tests can call them directly.
import { authorizationServerMetadata, protectedResourceMetadata } from "./mcp-oauth";
import { OAUTH_ISSUER, MCP_RESOURCE } from "./mcp-config";

export function protectedResourceDocument() {
  return protectedResourceMetadata(OAUTH_ISSUER, MCP_RESOURCE);
}

export function authorizationServerDocument() {
  return authorizationServerMetadata(OAUTH_ISSUER);
}
