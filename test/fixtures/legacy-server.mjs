// An MCP server built with the 1.x SDK, speaking a pre-2026 protocol revision
// over stdio. Used to check that the bridge can front older servers.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "legacy-server", version: "1.0.0" });
server.tool("echo", "Echo a message", { message: z.string() }, async ({ message }) => ({
  content: [{ type: "text", text: `legacy:${message}` }],
}));
server.resource("note", "ui://legacy/note.txt", { mimeType: "text/plain", description: "A plain resource" }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: "text/plain", text: "legacy resource" }],
}));
await server.connect(new StdioServerTransport());
