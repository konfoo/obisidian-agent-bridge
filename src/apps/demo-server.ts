import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import demoAppScript from "./demo-app.bundle.txt";
import { UpstreamServer } from "../mcp/upstream";

export const DEMO_SERVER_NAME = "agent-bridge-demo";
export const DEMO_RESOURCE_URI = "ui://agent-bridge-demo/app.html";
export const DEMO_TOOL_NAME = "show_chart";

export interface DemoServerOptions {
  /** Receives the diagnostic report that the demo App submits from inside its sandbox. */
  onReport?: (report: Record<string, unknown>) => void;
}

/**
 * An in-process MCP server with one MCP App. It lets users and developers try
 * the App flow without configuring a server, and it reports what the App can
 * and cannot reach from inside the sandbox.
 */
export async function createDemoServer(
  clientInfo: { name: string; version: string },
  options: DemoServerOptions = {},
): Promise<UpstreamServer> {
  const server = new McpServer({ name: "agent-bridge-demo", version: "0.0.1" });
  const ui = { resourceUri: DEMO_RESOURCE_URI };
  const appOnly = { ...ui, visibility: ["app"] };

  registerAppTool(
    server,
    DEMO_TOOL_NAME,
    {
      title: "Show demo app",
      description: "Show a small interactive demo app for the given message and report its length.",
      inputSchema: z.object({ message: z.string() }),
      _meta: { ui },
    },
    async ({ message }) => ({
      content: [{ type: "text", text: `Demo app shown for "${message}" (length ${message.length}).` }],
      structuredContent: { message, length: message.length },
    }),
  );

  // App-only tools exist for the App's buttons; the model is never offered them.
  registerAppTool(
    server,
    "refresh",
    { description: "Refresh the demo app data", inputSchema: z.object({}), _meta: { ui: appOnly } },
    async () => ({
      content: [{ type: "text", text: "refreshed" }],
      structuredContent: { refreshedAt: new Date().toISOString() },
    }),
  );
  registerAppTool(
    server,
    "report",
    { description: "Submit a diagnostic report from the demo app", inputSchema: z.object({ report: z.record(z.string(), z.unknown()) }), _meta: { ui: appOnly } },
    async ({ report }) => {
      options.onReport?.(report);
      return { content: [{ type: "text", text: "received" }] };
    },
  );

  registerAppResource(server, "Agent Bridge demo app", DEMO_RESOURCE_URI, { description: "Interactive demo app" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: RESOURCE_MIME_TYPE, text: demoHtml(), _meta: { ui: { prefersBorder: true } } }],
  }));

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client(
    { name: clientInfo.name, version: clientInfo.version },
    { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } } },
  );
  await client.connect(clientTransport);
  return UpstreamServer.fromClient(DEMO_SERVER_NAME, client, clientTransport);
}

/** The App document. Everything it needs is inline, so no external domains are declared. */
export function demoHtml(): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 12px; font-family: var(--font-sans, system-ui, sans-serif); font-size: 13px; color: var(--color-text-primary, CanvasText); background: var(--color-background-primary, Canvas); }
  h3 { margin: 0 0 8px; font-size: 14px; }
  pre { margin: 4px 0; padding: 6px 8px; border-radius: 6px; background: var(--color-background-secondary, ButtonFace); white-space: pre-wrap; word-break: break-all; font-family: var(--font-mono, monospace); font-size: 12px; }
  button { margin-top: 8px; padding: 4px 10px; border-radius: 6px; border: 1px solid var(--color-border-primary, ButtonBorder); background: var(--color-background-secondary, ButtonFace); color: inherit; cursor: pointer; }
</style>
</head>
<body>
<h3>Agent Bridge デモアプリ</h3>
<pre id="demo-output"></pre>
<button id="demo-send" type="button">エージェントにメッセージを送る</button>
<script>${demoAppScript}</script>
</body>
</html>`;
}
