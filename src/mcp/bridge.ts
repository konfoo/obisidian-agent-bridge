import { Server } from "@modelcontextprotocol/server";
import { isToolVisibilityAppOnly } from "@modelcontextprotocol/ext-apps/app-bridge";
import { fromMcpServer, type McpServerAdapter } from "@agentclientprotocol/sdk/experimental/mcp-server";
import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { UpstreamServer, type ToolRecord, type UpstreamConfig } from "./upstream";
import { describeError } from "../acp/connection";

/** A server to bridge. `demo` is the bundled demo server. */
export type BridgeConfig = UpstreamConfig | { type: "demo" };

export interface McpBridgeOptions {
  env?: NodeJS.ProcessEnv;
  /** Creates the bundled demo server; absent when the demo is disabled. */
  createDemo?: () => Promise<UpstreamServer>;
}

/** A tool call the agent made through the bridge. `result` settles when the server answers. */
export interface AgentToolCall {
  serverName: string;
  toolName: string;
  args: Record<string, unknown> | undefined;
  sessionId?: string;
  toolCallId?: string;
  result: Promise<unknown>;
}

interface BridgedServer {
  upstream: UpstreamServer;
  adapter?: McpServerAdapter;
  registration?: acp.McpServerRegistration;
}

/**
 * Connects the agent to MCP servers over the ACP connection (MCP-over-ACP).
 *
 * Agent Bridge owns every upstream connection. The agent sees each server
 * through a proxy that forwards `tools/list`, `tools/call` and resource reads,
 * which lets the bridge observe tool calls (to display MCP Apps) and keeps
 * authentication and results in one place.
 */
export class McpBridge {
  private readonly servers: BridgedServer[] = [];
  private readonly pending: BridgeConfig[] = [];
  private provider?: acp.McpOverAcpProvider;
  /** Servers that could not be connected, as user-facing messages. */
  readonly errors: string[] = [];

  /** Fired when the agent calls a tool of a bridged server, before the result is known. */
  onAgentToolCall?: (call: AgentToolCall) => void;

  constructor(
    private readonly clientInfo: { name: string; version: string },
    private readonly options: McpBridgeOptions = {},
  ) {}

  /** Queues a server to connect when the agent connects. */
  addUpstream(config: BridgeConfig): void {
    this.pending.push(config);
  }

  /** Adds an already connected server. */
  addServer(upstream: UpstreamServer): void {
    if (this.servers.some((entry) => entry.upstream.name === upstream.name)) {
      throw new Error(`An MCP server named "${upstream.name}" is already bridged.`);
    }
    this.servers.push({ upstream });
  }

  /** Connects queued servers and registers all of them on the agent connection. */
  async attach(agent: acp.ClientContext): Promise<void> {
    for (const config of this.pending.splice(0)) {
      const name = "name" in config ? config.name : "demo";
      try {
        const upstream = config.type === "demo"
          ? await (this.options.createDemo?.() ?? Promise.reject(new Error("The demo server is disabled.")))
          : await UpstreamServer.connect(config, this.clientInfo, this.options.env ?? process.env);
        this.addServer(upstream);
      } catch (error) {
        this.errors.push(`${name}: ${describeError(error)}`);
      }
    }
    this.provider ??= new acp.McpOverAcpProvider();
    for (const entry of this.servers) {
      if (entry.registration) continue;
      const adapter = fromMcpServer((_ctx, attribution) => this.createProxy(entry, attribution));
      const registration = this.provider.registerServer(agent, { name: entry.upstream.name, handler: adapter.handler });
      entry.adapter = adapter;
      entry.registration = registration;
      entry.upstream.onToolsChanged = () => void adapter.notify.toolsChanged();
    }
  }

  /**
   * Drops the registrations of a previous connection so the servers can be
   * attached again after a reconnect. Upstream connections stay open.
   */
  async reset(): Promise<void> {
    for (const entry of this.servers) {
      await entry.registration?.dispose().catch(() => undefined);
      await entry.adapter?.close().catch(() => undefined);
      entry.registration = undefined;
      entry.adapter = undefined;
    }
    this.provider = undefined;
  }

  /** Declarations to send with `session/new`. */
  declarations(): acp.McpServerAcpDeclaration[] {
    return this.servers.flatMap((entry) => (entry.registration ? [entry.registration.declaration] : []));
  }

  /** Answers an `mcp/message` request from the agent. */
  handleRequest(context: acp.McpMessageRequestContext): Promise<acp.McpOutcome> {
    if (!this.provider) {
      return Promise.resolve({ error: { code: -32601, message: "No MCP servers are bridged." } });
    }
    return this.provider.handleRequest(context);
  }

  serverNames(): string[] {
    return this.servers.map((entry) => entry.upstream.name);
  }

  async tool(serverName: string, toolName: string): Promise<ToolRecord | undefined> {
    const entry = this.servers.find((candidate) => candidate.upstream.name === serverName);
    return (await entry?.upstream.tools())?.find((tool) => tool.name === toolName);
  }

  /** Runs a tool for the host itself, after the user approved it. */
  async callToolAsHost(serverName: string, toolName: string, args: Record<string, unknown> | undefined): Promise<unknown> {
    const entry = this.servers.find((candidate) => candidate.upstream.name === serverName);
    if (!entry) throw new Error(`Unknown MCP server: ${serverName}`);
    return entry.upstream.callTool(toolName, args);
  }

  async readResource(serverName: string, uri: string): Promise<unknown> {
    const entry = this.servers.find((candidate) => candidate.upstream.name === serverName);
    if (!entry) throw new Error(`Unknown MCP server: ${serverName}`);
    return entry.upstream.readResource(uri);
  }

  async close(): Promise<void> {
    for (const entry of this.servers.splice(0)) {
      await entry.adapter?.close();
      await entry.upstream.close();
    }
  }

  private createProxy(entry: BridgedServer, attribution: { sessionId?: string; toolCallId?: string }): Server {
    const { upstream } = entry;
    const server = new Server(
      { name: `agent-bridge:${upstream.name}`, version: this.clientInfo.version },
      { capabilities: { tools: {}, resources: {} } },
    );
    server.setRequestHandler("tools/list", async () => {
      // Tools marked app-only exist for the UI and must not be offered to the model.
      const tools = (await upstream.tools()).filter((tool) => !isToolVisibilityAppOnly(tool as never));
      return { tools } as never;
    });
    server.setRequestHandler("tools/call", async (request, ctx) => {
      const { name, arguments: args } = request.params;
      const result = upstream.callTool(String(name), args as Record<string, unknown> | undefined, ctx.mcpReq.signal);
      this.onAgentToolCall?.({
        serverName: upstream.name,
        toolName: String(name),
        args: args as Record<string, unknown> | undefined,
        sessionId: attribution.sessionId,
        toolCallId: attribution.toolCallId,
        result,
      });
      return (await result) as never;
    });
    server.setRequestHandler("resources/list", async () => (await upstream.listResources()) as never);
    server.setRequestHandler("resources/read", async (request) => (await upstream.readResource(request.params.uri)) as never);
    server.setRequestHandler("resources/templates/list", async () => (await upstream.listResourceTemplates()) as never);
    return server;
  }
}
