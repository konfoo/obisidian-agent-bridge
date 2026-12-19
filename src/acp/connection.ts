import { spawn } from "node:child_process";
import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";
import {
  toSessionConfigOptions,
  toSlashCommands,
  type ContentBlock,
  type SessionConfigOption,
  type SessionUpdate,
  type SlashCommand,
} from "../session/state";
import type { SpawnSpec } from "./command";
import { resolveCommand } from "./command";

export type ConnectionStatus = "connecting" | "ready" | "error";

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

/** A `session/request_permission` request from the agent. Text fields are agent-authored. */
export interface PermissionRequest {
  title: string;
  description?: string;
  subject?: unknown;
  options: PermissionOption[];
}

export type PermissionResponse =
  | { outcome: { outcome: "selected"; optionId: string } }
  | { outcome: { outcome: "cancelled" } };

export interface ElicitationProperty {
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  const?: unknown;
  anyOf?: ElicitationProperty[];
  oneOf?: ElicitationProperty[];
  default?: unknown;
  format?: string;
}

/** A form-mode `elicitation/create` request from the agent. */
export interface ElicitationFormRequest {
  message?: string;
  properties: Record<string, ElicitationProperty>;
  required: string[];
}

export type ElicitationResponse =
  | { action: "accept"; content: Record<string, unknown> }
  | { action: "decline" }
  | { action: "cancel" };

/** Facts learned during `initialize` that the UI depends on. */
export interface InitializeInfo {
  protocolVersion: number;
  agentName: string;
  agentVersion?: string;
  capabilities: Record<string, unknown>;
  authMethods: string[];
  /** The adapter implements `_session/steering` and reports explicit outcomes. */
  steeringSupported: boolean;
  /** Prompts may embed resources such as attached notes. */
  embeddedContext: boolean;
  /** Prompts may include image blocks. */
  imageSupported: boolean;
  /** The agent accepts structured `skill` content blocks. */
  skillSupported: boolean;
  /** Skill blocks may appear anywhere and more than once in a prompt. */
  skillInline: boolean;
  /** The agent accepts initial config option values on session setup. */
  supportsSessionOptions: boolean;
  /** The agent advertises session methods, so an existing session can be resumed. */
  supportsResume: boolean;
  /** The agent can list its sessions for a history view. */
  supportsSessionList: boolean;
  /** The agent can delete sessions from its history. */
  supportsDelete: boolean;
  /** The agent can fork a session (ACP session cursors extension). */
  supportsFork: boolean;
  /** The agent accepts additional workspace roots on session lifecycle requests. */
  supportsAdditionalDirectories: boolean;
  /** The agent accepts client-provided system prompt instructions. */
  supportsSystemPrompt: boolean;
}

/** One entry of the agent's session list. */
export interface SessionSummary {
  sessionId: string;
  cwd: string;
  title?: string;
  updatedAt?: string;
}

export interface SessionPage {
  sessions: SessionSummary[];
  nextCursor?: string;
}

/** The session id and current state returned by session setup. */
export interface SessionSetup {
  sessionId: string;
  commands: SlashCommand[];
  configOptions: SessionConfigOption[];
}

export interface AgentHandlers {
  onStatus(status: ConnectionStatus, detail?: string): void;
  onAuthState?(state: string): void;
  onSessionUpdate?(sessionId: string, update: SessionUpdate): void;
  /** Every raw JSON-RPC message in both directions, for opt-in diagnostics. */
  onRawMessage?(direction: "sent" | "received", message: unknown): void;
  requestPermission(request: PermissionRequest, sessionId: string | undefined): Promise<PermissionResponse>;
  requestElicitation(request: ElicitationFormRequest, sessionId: string | undefined): Promise<ElicitationResponse>;
}

/** The surface the chat controller uses; tests substitute an in-memory implementation. */
export interface AgentApi {
  readonly info: InitializeInfo | undefined;
  connect(): Promise<InitializeInfo>;
  authStatus(): Promise<{ state: string }>;
  newSession(params: {
    cwd: string;
    configOptions?: Record<string, string>;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): Promise<SessionSetup>;
  /** Reattaches to an existing session; with `replay` the agent replays its history first. */
  resumeSession(params: {
    sessionId: string;
    cwd: string;
    replay: boolean;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): Promise<SessionSetup>;
  listSessions(params: { cwd?: string; cursor?: string }): Promise<SessionPage>;
  /** Deletes a session. A session that is already gone counts as deleted. */
  deleteSession(sessionId: string): Promise<void>;
  /** Copies a session, optionally only the turns before a cursor. */
  forkSession(params: {
    sessionId: string;
    cwd: string;
    cursorId?: string;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): Promise<SessionSetup>;
  /** Changes one advertised config option and returns the complete new list. */
  setConfigOption(params: {
    sessionId: string;
    configId: string;
    type: "id" | "boolean";
    value: string | boolean;
  }): Promise<SessionConfigOption[]>;
  prompt(params: { sessionId: string; prompt: ContentBlock[]; idempotencyKey: string }): Promise<{ messageId: string }>;
  steer(params: { sessionId: string; prompt: ContentBlock[] }): Promise<{ outcome?: string; reason?: string }>;
  cancel(sessionId: string): Promise<void>;
  /** Requests cancellation of a background tool call; acceptance does not confirm completion. */
  cancelToolCall(sessionId: string, toolCallId: string): Promise<void>;
  /** Requests cancellation of a background terminal; acceptance does not confirm completion. */
  cancelTerminal(sessionId: string, terminalId: string): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  dispose(): void;
}

type Raw = Record<string, unknown>;

/** Short, user-facing description of a JSON-RPC or process error. */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const data = (error as { data?: unknown } | null)?.data;
  const detail = typeof data === "string" ? data : data !== undefined && data !== null ? JSON.stringify(data) : "";
  const text = detail ? `${message} (${detail})` : message;
  // The adapter reports process failures as multi-line messages; keep them readable.
  return text.split("\n").slice(0, 4).join(" ").slice(0, 600);
}

function toPermissionRequest(params: Raw): PermissionRequest {
  const options = Array.isArray(params.options) ? params.options : [];
  return {
    title: typeof params.title === "string" ? params.title : "",
    description: typeof params.description === "string" ? params.description : undefined,
    subject: params.subject,
    options: options
      .filter((option): option is Raw => typeof option === "object" && option !== null)
      .map((option) => ({
        optionId: String(option.optionId ?? ""),
        name: typeof option.name === "string" ? option.name : String(option.optionId ?? ""),
        kind: typeof option.kind === "string" ? option.kind : "",
      })),
  };
}

function toElicitationRequest(params: Raw): ElicitationFormRequest {
  const schema = (params.requestedSchema ?? {}) as Raw;
  const properties = (schema.properties ?? {}) as Record<string, ElicitationProperty>;
  return {
    message: typeof params.message === "string" ? params.message : undefined,
    properties,
    required: Array.isArray(schema.required) ? schema.required.map(String) : [],
  };
}

/** Reassembles newline-delimited JSON from byte chunks and reports each parsed message. */
class MessageTap {
  private buffer = "";
  private readonly decoder = new TextDecoder();

  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: Uint8Array): void {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.onLine(line);
      newline = this.buffer.indexOf("\n");
    }
  }
}

/**
 * One ACP v2 connection to an agent process over stdio.
 *
 * The connection only speaks v2: session updates, permission requests and
 * elicitations are handled with the v2 message shapes. An agent that negotiates
 * an older protocol version is rejected with an explicit error instead of being
 * silently misinterpreted.
 */
export class AgentConnection implements AgentApi {
  info: InitializeInfo | undefined;

  private readonly app: acp.ClientApp;
  private connection?: acp.ClientConnection;
  private child?: ReturnType<typeof spawn>;
  private stderrTail = "";
  private disposed = false;

  constructor(
    private readonly spec: SpawnSpec,
    private readonly handlers: AgentHandlers,
    private readonly clientInfo: { name: string; version: string },
  ) {
    this.app = acp
      .client({ name: clientInfo.name })
      .onRequest(acp.methods.client.session.requestPermission, (ctx) => {
        const params = ctx.params as unknown as Raw;
        return this.handlers.requestPermission(toPermissionRequest(params), typeof params.sessionId === "string" ? params.sessionId : undefined);
      })
      .onRequest(acp.methods.client.elicitation.create, (ctx) => {
        const params = ctx.params as unknown as Raw;
        // Only form mode is advertised; anything else is declined rather than guessed.
        if (params.mode !== "form") return { action: "cancel" } as ElicitationResponse;
        return this.handlers.requestElicitation(toElicitationRequest(params), typeof params.sessionId === "string" ? params.sessionId : undefined);
      })
      .onNotification(acp.methods.client.session.update, (ctx) => {
        const params = ctx.params as unknown as { sessionId?: string; update?: SessionUpdate };
        if (typeof params.sessionId === "string" && params.update) this.handlers.onSessionUpdate?.(params.sessionId, params.update);
      })
      .onNotification(acp.methods.client.auth.statusUpdate, (ctx) => {
        const params = ctx.params as unknown as { state?: string };
        if (typeof params.state === "string") this.handlers.onAuthState?.(params.state);
      });
  }

  private get agent(): acp.ClientContext {
    if (!this.connection) throw new Error("Not connected.");
    return this.connection.agent;
  }

  async connect(): Promise<InitializeInfo> {
    if (this.disposed) throw new Error("The connection was closed.");
    this.handlers.onStatus("connecting");

    const executable = await resolveCommand(this.spec.command, this.spec.env);
    const child = spawn(executable, this.spec.args, {
      cwd: this.spec.cwd,
      env: this.spec.env,
      stdio: "pipe",
    });
    this.child = child;
    child.on("error", (error) => this.fail(`Failed to start the agent: ${error.message}`));
    child.on("exit", (code, signal) => {
      this.fail(`The agent process exited (code ${code ?? "none"}${signal ? `, signal ${signal}` : ""}).`);
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + String(chunk)).slice(-2000);
    });

    const sent = new MessageTap((line) => this.report("sent", line));
    const received = new MessageTap((line) => this.report("received", line));
    // The streams handed to the SDK are built from this realm's constructors. Streams
    // returned by node:stream belong to another realm inside Electron, and the SDK's
    // TransformStream rejects them even though they are ReadableStreams.
    const toAgent = new WritableStream<Uint8Array>({
      write: (chunk) =>
        new Promise<void>((resolve, reject) => {
          sent.push(chunk);
          child.stdin.write(chunk, (error) => (error ? reject(error) : resolve()));
        }),
    });
    const fromAgent = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const chunk of child.stdout) {
            received.push(chunk as Uint8Array);
            controller.enqueue(chunk as Uint8Array);
          }
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });

    this.connection = this.app.connect(acp.ndJsonStream(toAgent, fromAgent));
    // `session.configOptions.boolean` is a draft capability Codex uses to pick a
    // boolean control for options such as fast mode. It is not in the SDK's
    // stable client capability type yet, so the shape is widened here.
    const clientCapabilities = {
      elicitation: { form: {} },
      session: { commands: { skill: {} }, configOptions: { boolean: {} } },
    } as never;
    const result = await this.agent.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      capabilities: clientCapabilities,
      info: { name: this.clientInfo.name, version: this.clientInfo.version },
    });

    if (result.protocolVersion !== acp.PROTOCOL_VERSION) {
      this.dispose();
      throw new Error(`"${String(result.info?.name ?? "agent")}" speaks ACP v${result.protocolVersion}. Agent Bridge requires an ACP v2 agent.`);
    }

    const capabilities = (result.capabilities ?? {}) as Raw;
    const session = (capabilities.session ?? {}) as Raw;
    const prompt = (session.prompt ?? {}) as Raw;
    const skill = (prompt.skill ?? {}) as Raw;
    const meta = (result._meta ?? {}) as Raw;
    const steering = (meta.steering ?? {}) as Raw;
    const authMethods = Array.isArray(result.authMethods) ? result.authMethods : [];

    this.info = {
      protocolVersion: result.protocolVersion,
      agentName: String(result.info?.name ?? "agent"),
      agentVersion: result.info?.version,
      capabilities,
      authMethods: authMethods.map((method) => String((method as Raw).id ?? (method as Raw).name ?? "method")),
      steeringSupported: steering.supported === true,
      embeddedContext: prompt.embeddedContext !== undefined && prompt.embeddedContext !== null,
      imageSupported: prompt.image !== undefined && prompt.image !== null,
      skillSupported: prompt.skill !== undefined && prompt.skill !== null,
      skillInline: skill.inline !== undefined && skill.inline !== null,
      supportsSessionOptions: session.options !== undefined && session.options !== null,
      // `capabilities.session` present means the baseline session methods, including resume and list.
      supportsResume: capabilities.session !== undefined && capabilities.session !== null,
      supportsSessionList: capabilities.session !== undefined && capabilities.session !== null,
      supportsDelete: session.delete !== undefined && session.delete !== null,
      supportsFork: session.fork !== undefined && session.fork !== null,
      supportsAdditionalDirectories: session.additionalDirectories !== undefined && session.additionalDirectories !== null,
      supportsSystemPrompt: session.systemPrompt !== undefined && session.systemPrompt !== null,
    };
    this.handlers.onStatus("ready");
    return this.info;
  }

  async authStatus(): Promise<{ state: string }> {
    try {
      const result = (await this.agent.request(acp.methods.agent.auth.status, {})) as unknown as Raw;
      return { state: typeof result.state === "string" ? result.state : "unknown" };
    } catch {
      // The method is optional; a missing answer is not an error for the user.
      return { state: "unknown" };
    }
  }

  /** Capability-gated workspace scope fields shared by session lifecycle requests. */
  private sessionScope(params: {
    cwd: string;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): { additionalDirectories?: string[]; systemPrompt?: { mode: "append"; content: { type: "text"; text: string }[] } } {
    const additionalDirectories = (params.additionalDirectories ?? [])
      .filter((directory, index, all) => directory.length > 0 && directory !== params.cwd && all.indexOf(directory) === index);
    return {
      ...(this.info?.supportsAdditionalDirectories && additionalDirectories.length > 0
        ? { additionalDirectories }
        : {}),
      ...(this.info?.supportsSystemPrompt && params.systemPrompt
        ? { systemPrompt: { mode: "append" as const, content: [{ type: "text" as const, text: params.systemPrompt }] } }
        : {}),
    };
  }

  async newSession(params: {
    cwd: string;
    configOptions?: Record<string, string>;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): Promise<SessionSetup> {
    // Initial values are an unstable ACP v2 extension. Only send them when the
    // agent advertises `session.options`; otherwise the session starts with the
    // agent's defaults and the user can change them afterwards.
    const initialConfigOptions = this.info?.supportsSessionOptions
      ? Object.entries(params.configOptions ?? {}).map(([configId, value]) => ({ configId, type: "id" as const, value }))
      : [];
    const result = await this.agent.request(acp.methods.agent.session.new, {
      cwd: params.cwd,
      ...(initialConfigOptions.length ? { configOptions: initialConfigOptions } : {}),
      ...this.sessionScope(params),
    } as never);
    return {
      sessionId: result.sessionId,
      commands: toSlashCommands(result.availableCommands),
      configOptions: toSessionConfigOptions(result.configOptions),
    };
  }

  async resumeSession(params: {
    sessionId: string;
    cwd: string;
    replay: boolean;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): Promise<SessionSetup> {
    const result = await this.agent.request(acp.methods.agent.session.resume, {
      sessionId: params.sessionId,
      cwd: params.cwd,
      ...(params.replay ? { replayFrom: { type: "start" as const } } : {}),
      ...this.sessionScope(params),
    } as never);
    // The response confirms that the session is active again; it carries no new id.
    return {
      sessionId: params.sessionId,
      commands: toSlashCommands((result as { availableCommands?: unknown }).availableCommands),
      configOptions: toSessionConfigOptions((result as { configOptions?: unknown }).configOptions),
    };
  }

  async listSessions(params: { cwd?: string; cursor?: string }): Promise<SessionPage> {
    const result = await this.agent.request(acp.methods.agent.session.list, {
      ...(params.cwd ? { cwd: params.cwd } : {}),
      ...(params.cursor ? { cursor: params.cursor } : {}),
    });
    return {
      sessions: result.sessions.map((session) => ({
        sessionId: session.sessionId,
        cwd: session.cwd,
        title: session.title ?? undefined,
        updatedAt: session.updatedAt ?? undefined,
      })),
      nextCursor: result.nextCursor ?? undefined,
    };
  }

  async deleteSession(sessionId: string): Promise<void> {
    try {
      await this.agent.request(acp.methods.agent.session.delete, { sessionId });
    } catch (error) {
      // An already deleted (or never existing) session counts as deleted.
      if ((error as { code?: unknown } | null)?.code === -32002) return;
      throw error;
    }
  }

  async forkSession(params: {
    sessionId: string;
    cwd: string;
    cursorId?: string;
    additionalDirectories?: string[];
    systemPrompt?: string;
  }): Promise<SessionSetup> {
    const result = await this.agent.request(acp.methods.agent.session.fork, {
      sessionId: params.sessionId,
      cwd: params.cwd,
      ...(params.cursorId ? { cursorId: params.cursorId } : {}),
      ...this.sessionScope(params),
    } as never);
    const response = result as unknown as { sessionId?: string; availableCommands?: unknown; configOptions?: unknown };
    if (!response.sessionId) throw new Error("The agent did not return the forked session.");
    return {
      sessionId: response.sessionId,
      commands: toSlashCommands(response.availableCommands),
      configOptions: toSessionConfigOptions(response.configOptions),
    };
  }

  async setConfigOption(params: {
    sessionId: string;
    configId: string;
    type: "id" | "boolean";
    value: string | boolean;
  }): Promise<SessionConfigOption[]> {
    const result = await this.agent.request(acp.methods.agent.session.setConfigOption, params as never);
    return toSessionConfigOptions((result as { configOptions?: unknown }).configOptions);
  }

  async prompt(params: { sessionId: string; prompt: ContentBlock[]; idempotencyKey: string }): Promise<{ messageId: string }> {
    // The SDK validates the wire shape at runtime; our block type is deliberately structural.
    const result = await this.agent.request(acp.methods.agent.session.prompt, params as never);
    return { messageId: result.messageId };
  }

  async steer(params: { sessionId: string; prompt: ContentBlock[] }): Promise<{ outcome?: string; reason?: string }> {
    // `_session/steering` is an adapter extension (also shipped by claude-agent-acp),
    // not part of ACP v2; it reports whether the input joined the running turn.
    const result = await this.agent.request<{ outcome?: string; reason?: string }>("_session/steering", params);
    return result ?? {};
  }

  async cancel(sessionId: string): Promise<void> {
    await this.agent.notify(acp.methods.agent.session.cancel, { sessionId });
  }

  async cancelToolCall(sessionId: string, toolCallId: string): Promise<void> {
    await this.agent.request(acp.methods.agent.toolCall.cancel, { sessionId, toolCallId });
  }

  async cancelTerminal(sessionId: string, terminalId: string): Promise<void> {
    await this.agent.request(acp.methods.agent.terminal.cancel, { sessionId, terminalId });
  }

  async closeSession(sessionId: string): Promise<void> {
    await this.agent.request(acp.methods.agent.session.close, { sessionId }).catch(() => undefined);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.connection?.close();
    this.child?.kill();
  }

  private report(direction: "sent" | "received", line: string): void {
    if (!this.handlers.onRawMessage) return;
    try {
      this.handlers.onRawMessage(direction, JSON.parse(line));
    } catch {
      // A non-JSON line carries nothing worth recording.
    }
  }

  private fail(detail: string): void {
    if (this.disposed) return;
    const stderr = this.stderrTail.trim().split("\n").filter(Boolean).slice(-2).join(" ");
    // Report the loss first, so the controller marks in-flight inputs as unconfirmed
    // before closing the connection rejects their promises.
    this.handlers.onStatus("error", stderr ? `${detail} ${stderr}` : detail);
    this.connection?.close(new Error(detail));
  }
}
