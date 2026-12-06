import { Client, StreamableHTTPClientTransport, type Transport } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/app-bridge";

/** How to reach an MCP server that provides tools and, optionally, MCP Apps. */
export type UpstreamConfig =
  | { type: "stdio"; name: string; command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { type: "http"; name: string; url: string; headers?: Record<string, string> };

/** The subset of a tool definition the bridge relies on. */
export interface ToolRecord {
  name: string;
  description?: string;
  inputSchema?: unknown;
  _meta?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * One MCP connection owned by Agent Bridge. The agent never connects to MCP
 * servers itself; it reaches them through the bridge, so authentication and
 * tool results have a single owner.
 */
export class UpstreamServer {
  private toolsCache: ToolRecord[] | undefined;

  /** Called when the server reports that its tools changed. */
  onToolsChanged?: () => void;

  constructor(
    readonly name: string,
    readonly client: Client,
    private readonly transport: Transport,
  ) {}

  static async connect(config: UpstreamConfig, clientInfo: { name: string; version: string }, baseEnv: NodeJS.ProcessEnv): Promise<UpstreamServer> {
    const client = new Client(
      { name: clientInfo.name, version: clientInfo.version },
      {
        // Advertise MCP Apps support so servers register their UI-enabled tools.
        capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } },
        // Talk to current (2026-07-28) and older servers alike.
        versionNegotiation: { mode: "auto" },
      },
    );
    const transport =
      config.type === "stdio"
        ? new StdioClientTransport({
            command: config.command,
            args: config.args ?? [],
            env: { ...getDefaultEnvironment(), ...config.env },
            cwd: config.cwd,
            stderr: "pipe",
          })
        : new StreamableHTTPClientTransport(new URL(config.url), {
            requestInit: config.headers ? { headers: config.headers } : undefined,
          });
    await client.connect(transport);
    const server = new UpstreamServer(config.name, client, transport);
    client.setNotificationHandler("notifications/tools/list_changed", () => {
      server.toolsCache = undefined;
      server.onToolsChanged?.();
    });
    return server;
  }

  /** Wraps an already connected client, for in-process servers in tests and demos. */
  static fromClient(name: string, client: Client, transport: Transport): UpstreamServer {
    return new UpstreamServer(name, client, transport);
  }

  get serverInfo(): string {
    const version = this.client.getServerVersion();
    return version ? `${version.name} ${version.version ?? ""}`.trim() : this.name;
  }

  async tools(): Promise<ToolRecord[]> {
    if (!this.toolsCache) this.toolsCache = (await this.client.listTools()).tools as unknown as ToolRecord[];
    return this.toolsCache;
  }

  callTool(name: string, args: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<unknown> {
    return this.client.callTool({ name, arguments: args }, { signal });
  }

  readResource(uri: string): Promise<unknown> {
    return this.client.readResource({ uri });
  }

  listResources(): Promise<unknown> {
    return this.client.listResources();
  }

  listResourceTemplates(): Promise<unknown> {
    return this.client.listResourceTemplates();
  }

  invalidate(): void {
    this.toolsCache = undefined;
  }

  async close(): Promise<void> {
    await this.client.close();
    await this.transport.close();
  }
}
