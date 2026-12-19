import {
  type AgentApi,
  type AgentHandlers,
  type ElicitationFormRequest,
  type ElicitationResponse,
  type InitializeInfo,
  type PermissionOption,
  type PermissionRequest,
  type PermissionResponse,
  type SessionPage,
  describeError,
} from "../acp/connection";
import {
  createSessionState,
  textOf,
  type ContentBlock,
  type ForegroundState,
  type SessionState,
  type SessionUpdate,
  type SessionUsage,
} from "../session/state";
import { applySessionUpdate } from "../session/reducer";
import { strings } from "../i18n";

export type InputState = "queued" | "sending" | "accepted" | "failed" | "unconfirmed";

/**
 * A user input on its way to the agent.
 *
 * `accepted` means the agent inserted the message into the conversation. It does
 * not mean the agent has acted on it; with the steering extension, `steerOutcome`
 * says whether the input joined the running turn.
 */
export interface PendingInput {
  localId: string;
  label: string;
  blocks: ContentBlock[];
  state: InputState;
  /** How the input was handed over: `queue` inputs have not been sent yet. */
  via: "prompt" | "steer" | "queue";
  /** Identifies one submission across retries after a lost connection. */
  idempotencyKey?: string;
  messageId?: string;
  /** The transcript message the agent created for this steer. */
  steerMessageId?: string;
  steerOutcome?: string;
  error?: string;
}

/**
 * A child session the agent runs for a subagent. The parent announces it with
 * `subagent_update`; its messages and tool calls arrive as ordinary updates on
 * the child's own session id.
 */
export interface SubagentView {
  sessionId: string;
  title: string;
  description?: string;
  canCancel: boolean;
  foreground: ForegroundState;
  stopReason?: string;
  /** The child's tool call that is running right now, when there is one. */
  currentActivity?: string;
  session: SessionState;
}

interface SubagentRecord {
  sessionId: string;
  title?: string;
  description?: string;
  canCancel: boolean;
  foreground: ForegroundState;
  stopReason?: string;
  session: SessionState;
}

export interface PendingPermission {
  key: number;
  sessionId?: string;
  request: PermissionRequest;
}

export interface PendingElicitation {
  key: number;
  sessionId?: string;
  request: ElicitationFormRequest;
}

export type Phase = "idle" | "connecting" | "ready" | "restoring" | "reconnecting" | "error";

export interface ChatSnapshot {
  phase: Phase;
  /** Error text when `phase` is `error`, otherwise an informational message. */
  detail?: string;
  authState?: string;
  agent?: { name: string; version?: string };
  steeringSupported: boolean;
  embeddedContext: boolean;
  /** The agent accepts image blocks. */
  imageSupported: boolean;
  /** The agent accepts structured `skill` content blocks. */
  skillSupported: boolean;
  /** Skill blocks may appear anywhere and more than once in a prompt. */
  skillInline: boolean;
  /** The agent can resume an existing session after a reconnect. */
  supportsResume: boolean;
  /** The agent can list its sessions. */
  supportsSessionList: boolean;
  /** The agent can delete sessions from its history. */
  supportsDelete: boolean;
  /** The agent can fork a session at a cursor. */
  supportsFork: boolean;
  /** The agent is replaying history after a reconnect. */
  replaying: boolean;
  session?: SessionState;
  /** Transcripts of sessions that could not be resumed, kept for reference. */
  previousSessions: SessionState[];
  /** Automatic reconnect is enabled for this controller. */
  autoReconnectEnabled: boolean;
  /** An automatic reconnect is scheduled. */
  autoReconnectPending: boolean;
  /** Automatic attempts are used up; only a manual reconnect remains. */
  autoReconnectExhausted: boolean;
  /** Automatic reconnect attempts made since the last success. */
  reconnectAttempt: number;
  /** Child sessions the agent announced, with their transcripts. */
  subagents: SubagentView[];
  /** Config option currently being changed, so the UI can disable selectors. */
  configPending?: string;
  inputs: PendingInput[];
  /** Requests are answered one at a time, in arrival order. */
  permission?: PendingPermission;
  elicitation?: PendingElicitation;
  /** Total number of queued elicitation requests, including the active one. */
  elicitationCount?: number;
}

/**
 * A JSON-RPC error response proves the prompt was not inserted (v2 returns no
 * error after insertion). Transport failures leave the outcome unknown.
 */
function isDefinitePromptFailure(error: unknown): boolean {
  return typeof (error as { code?: unknown } | null)?.code === "number";
}

/** Whether foreground work is active. `unknown` (before the first state update) counts as inactive. */
export function isForegroundActive(session: SessionState | undefined): boolean {
  return session?.foreground === "running" || session?.foreground === "requires_action";
}

export interface AutoReconnectOptions {
  enabled: boolean;
  /** Total automatic attempts before giving up and waiting for the user. */
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
}

export interface ChatControllerOptions {
  createAgent(handlers: AgentHandlers): AgentApi;
  cwd: string;
  /** Absolute vault root, when the host is running on a filesystem vault. */
  vaultRoot?: string;
  /** Additional workspace roots exposed to the agent when it advertises support. */
  additionalDirectories?: string[];
  /** System-level workspace instructions appended when the agent advertises support. */
  systemPrompt?: string;
  configOptions?: Record<string, string>;
  /** Creates client ids for submissions; tests can inject deterministic values. */
  newId?: () => string;
  /** Called once when the controller is disposed. */
  onDispose?: () => void;
  /** Retries a lost connection automatically with exponential backoff. */
  autoReconnect?: Partial<AutoReconnectOptions>;
  /** Session to reopen on start instead of creating a new one. */
  restoreSessionId?: string;
  /** Called whenever the active session changes, so the caller can remember it. */
  onSessionChanged?: (sessionId: string, cwd: string) => void;
  /** Called when the remembered session could not be restored on startup. */
  onRestoreFailed?: (sessionId: string) => void;
  /** Config options this conversation may never change. */
  lockedConfig?: {
    categories?: string[];
    configIds?: string[];
  };
  /** Loads accumulated usage for a session after resume/reconnect. */
  loadUsage?: (sessionId: string) => SessionUsage | undefined;
  /** Selects allow_once permission options without asking the user. */
  autoApprovePermissions?: boolean;
  /** Stops the turn when the agent asks a question instead of waiting. */
  stopOnElicitation?: boolean;
  /** Called after a permission is approved automatically. */
  onPermissionAutoApproved?: (request: PermissionRequest, option: PermissionOption) => void;
  /** Called when auto approval cannot continue the task. */
  onAutoApprovalBlocked?: (reason: "permission" | "elicitation", detail: string) => void;
  /** Called after foreground work ends and the conversation becomes idle. */
  onTurnEnd?: () => void;
}

/**
 * Owns one conversation: the agent connection, the session state built from
 * session updates, pending user inputs and open agent questions.
 *
 * The controller has no Obsidian or DOM dependencies; it publishes an immutable
 * `ChatSnapshot` on every change and views render from that.
 */
export class ChatController {
  private snapshot: ChatSnapshot = {
    phase: "idle",
    steeringSupported: false,
    embeddedContext: false,
    imageSupported: false,
    skillSupported: false,
    skillInline: false,
    supportsResume: false,
    supportsSessionList: false,
    supportsDelete: false,
    supportsFork: false,
    replaying: false,
    subagents: [],
    previousSessions: [],
    autoReconnectEnabled: false,
    autoReconnectPending: false,
    autoReconnectExhausted: false,
    reconnectAttempt: 0,
    inputs: [],
  };
  private reconnecting = false;
  private replayCompleted = false;
  private openingSession = false;
  /** Usage in resume/replay snapshots belongs to earlier turns, not new work. */
  private suppressUsage = false;
  /** Updates that arrived before `session/new` returned the new session id. */
  private pendingSessionUpdates: { sessionId: string; update: SessionUpdate }[] = [];
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private reconnectAttempt = 0;
  private readonly autoReconnect: AutoReconnectOptions;
  private agent?: AgentApi;
  private readonly subagents = new Map<string, SubagentRecord>();
  /** Steers waiting for the adapter to echo them as user messages. */
  private pendingSteers: { inputId: string; text: string }[] = [];
  private readonly listeners = new Set<(snapshot: ChatSnapshot) => void>();
  private readonly permissionQueue: { pending: PendingPermission; resolve: (response: PermissionResponse) => void }[] = [];
  private readonly elicitationQueue: { pending: PendingElicitation; resolve: (response: ElicitationResponse) => void }[] = [];
  private key = 0;
  /** Bumped by every pushed authentication state, so a stale query result never wins. */
  private authSeq = 0;
  private flushing = false;
  private disposed = false;
  private readonly newId: () => string;

  constructor(private readonly options: ChatControllerOptions) {
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.autoReconnect = {
      enabled: false,
      maxAttempts: 6,
      initialDelayMs: 1000,
      maxDelayMs: 30_000,
      ...options.autoReconnect,
    };
    this.snapshot.autoReconnectEnabled = this.autoReconnect.enabled;
  }

  get current(): ChatSnapshot {
    return this.snapshot;
  }

  get cwd(): string {
    return this.options.cwd;
  }

  get vaultRoot(): string | undefined {
    return this.options.vaultRoot;
  }

  /** Stops a subagent's current work. Returns false when the child cannot be cancelled. */
  async cancelSubagent(sessionId: string): Promise<boolean> {
    const record = this.subagents.get(sessionId);
    const active = record?.foreground === "running" || record?.foreground === "requires_action";
    if (!record?.canCancel || !active || !this.agent) return false;
    try {
      await this.agent.cancel(sessionId);
      return true;
    } catch {
      return false;
    }
  }

  /** Requests cancellation of a listed background terminal without optimistic completion. */
  async cancelBackgroundTerminal(terminalId: string): Promise<boolean> {
    const session = this.snapshot.session;
    const terminal = session?.terminals[terminalId];
    const listed = session?.background?.some((entry) =>
      entry.type === "terminal" && entry.terminalId === terminalId);
    if (!session || !this.agent || !listed || !terminal?.canCancel || terminal.exitStatus !== undefined) {
      return false;
    }
    try {
      await this.agent.cancelTerminal(session.sessionId, terminalId);
      return true;
    } catch {
      return false;
    }
  }

  /** Requests cancellation of a listed background tool call without optimistic completion. */
  async cancelBackgroundToolCall(toolCallId: string): Promise<boolean> {
    const session = this.snapshot.session;
    if (!session || !this.agent) return false;
    const listed = session.background?.some((entry) =>
      entry.type === "tool_call" && entry.toolCallId === toolCallId);
    const tool = [...session.entities].reverse().find((entity) =>
      entity.kind === "tool_call" && entity.id === toolCallId);
    const active = tool?.kind === "tool_call"
      && (tool.status === "pending" || tool.status === "in_progress" || tool.status === "paused");
    if (!listed || !active || !tool.canCancel) return false;
    try {
      await this.agent.cancelToolCall(session.sessionId, toolCallId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reconnects after the agent process or the connection was lost and resumes
   * the current session, replaying its history. When the agent cannot resume
   * the session, a new session starts and the old transcript is kept aside.
   */
  async reconnect(options: { manual?: boolean } = {}): Promise<void> {
    if (this.disposed || this.reconnecting) return;
    if (options.manual) {
      this.cancelAutoReconnect();
      this.patch({ autoReconnectExhausted: false });
    }
    const previous = this.snapshot.session;
    if (!previous) {
      this.agent?.dispose();
      this.agent = undefined;
      await this.start();
      return;
    }
    if (this.snapshot.phase === "ready" || this.snapshot.phase === "connecting" || this.snapshot.phase === "reconnecting") return;

    this.reconnecting = true;
    this.patch({ phase: "reconnecting", detail: strings.controller.detail.reconnecting });
    this.rejectPending();
    this.agent?.dispose();
    this.agent = undefined;
    try {
      this.subagents.clear();
      this.pendingSteers = [];
      this.patch({ subagents: [] });
      const agent = this.options.createAgent(this.handlers());
      this.agent = agent;
      const info = await agent.connect();
      this.patch({
        agent: { name: info.agentName, version: info.agentVersion },
        steeringSupported: info.steeringSupported,
        embeddedContext: info.embeddedContext,
        imageSupported: info.imageSupported,
        skillSupported: info.skillSupported,
        skillInline: info.skillInline,
        supportsResume: info.supportsResume,
        supportsSessionList: info.supportsSessionList,
        supportsDelete: info.supportsDelete,
        supportsFork: info.supportsFork,
      });

      if (info.supportsResume) {
        this.replayCompleted = false;
        // Start from an empty state; the replay rebuilds the transcript.
        this.patch({ session: createSessionState(previous.sessionId, previous.cwd ?? this.options.cwd), replaying: true });
        try {
          const resumed = await agent.resumeSession({
            sessionId: previous.sessionId,
            cwd: previous.cwd ?? this.options.cwd,
            replay: true,
            additionalDirectories: this.options.additionalDirectories,
            systemPrompt: this.options.systemPrompt,
          });
          if (!this.replayCompleted) throw new Error(strings.controller.detail.replayIncomplete);
          const current = this.snapshot.session;
          if (current) this.patch({ session: { ...current, commands: resumed.commands } });
          // Unconfirmed inputs surface in the view as a resend/discard prompt.
          this.reconnectAttempt = 0;
          this.patch({ phase: "ready", replaying: false, detail: undefined, autoReconnectPending: false, autoReconnectExhausted: false, reconnectAttempt: 0 });
          if (this.snapshot.session?.foreground === "idle") void this.flushQueue();
          return;
        } catch (error) {
          this.patch({ previousSessions: [...this.snapshot.previousSessions, previous], session: undefined, replaying: false });
          this.markUnconfirmedLost();
          await this.openSession();
          this.reconnectAttempt = 0;
          this.patch({ phase: "ready", detail: strings.controller.detail.restoreFailed(describeError(error)), autoReconnectPending: false, autoReconnectExhausted: false, reconnectAttempt: 0 });
          return;
        }
      }

      this.patch({ previousSessions: [...this.snapshot.previousSessions, previous], session: undefined });
      this.markUnconfirmedLost();
      await this.openSession();
      this.reconnectAttempt = 0;
      this.patch({ phase: "ready", detail: strings.controller.detail.resumeUnsupported, autoReconnectPending: false, autoReconnectExhausted: false, reconnectAttempt: 0 });
    } catch (error) {
      this.patch({ phase: "error", detail: describeError(error) });
      this.scheduleReconnect();
    } finally {
      this.reconnecting = false;
    }
  }

  /** Lists the agent's sessions, for a history view. */
  async listSessions(params: { cwd?: string; cursor?: string } = {}): Promise<SessionPage> {
    if (!this.agent || !this.snapshot.supportsSessionList) return { sessions: [] };
    return this.agent.listSessions(params);
  }

  /**
   * Opens a session the agent already knows and replays its history. The
   * previous transcript stays visible if the session cannot be loaded.
   */
  async restoreSession(sessionId: string, cwd = this.options.cwd): Promise<boolean> {
    const agent = this.agent;
    if (!agent || this.snapshot.phase !== "ready") return false;
    const previous = this.snapshot.session;
    if (previous?.sessionId === sessionId) return true;

    this.patch({ phase: "restoring", detail: strings.controller.detail.loadingHistory });
    const restored = await this.resumeInto(sessionId, cwd, previous);
    if (!restored) {
      this.patch({ phase: "ready", detail: strings.controller.detail.historyFailed, replaying: false });
      return false;
    }
    this.rejectPending();
    this.patch({ phase: "ready", detail: undefined, replaying: false, inputs: [] });
    this.options.onSessionChanged?.(sessionId, cwd);
    if (previous) void agent.closeSession(previous.sessionId).catch(() => undefined);
    return true;
  }

  /**
   * Changes one config option for the current session. The agent answers with
   * the complete list, which replaces the local state. Only one change runs at
   * a time so responses cannot overtake each other.
   */
  async setConfigOption(configId: string, value: string | boolean): Promise<{ ok: boolean; error?: string }> {
    const agent = this.agent;
    const session = this.snapshot.session;
    if (!agent || !session || this.snapshot.phase !== "ready") return { ok: false, error: strings.controller.error.noSession };
    if (this.snapshot.replaying) return { ok: false, error: strings.controller.error.replaying };
    if (this.snapshot.configPending) return { ok: false, error: strings.controller.error.configPending };

    const option = session.configOptions.find((candidate) => candidate.configId === configId);
    if (!option) return { ok: false, error: strings.controller.error.configMissing(configId) };
    const locked = this.options.lockedConfig;
    if (
      locked
      && (
        (option.category !== undefined && locked.categories?.includes(option.category))
        || locked.configIds?.includes(option.configId)
      )
    ) {
      return { ok: false, error: strings.controller.error.configLocked };
    }
    const type = option.type === "boolean" ? "boolean" : option.type === "select" ? "id" : undefined;
    if (!type) return { ok: false, error: strings.controller.error.configUnsupported };
    if (type === "boolean" ? typeof value !== "boolean" : typeof value !== "string") {
      return { ok: false, error: strings.controller.error.configInvalid };
    }

    this.patch({ configPending: configId });
    try {
      const configOptions = await agent.setConfigOption({ sessionId: session.sessionId, configId, type, value });
      const current = this.snapshot.session;
      if (current?.sessionId === session.sessionId) {
        this.patch({ session: applySessionUpdate(current, { sessionUpdate: "config_option_update", configOptions }) });
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    } finally {
      if (this.snapshot.configPending === configId) this.patch({ configPending: undefined });
    }
  }

  /** Deletes a session from the agent's history. */
  async deleteSession(sessionId: string): Promise<boolean> {
    const agent = this.agent;
    if (!agent || this.snapshot.phase !== "ready" || !this.snapshot.supportsDelete) return false;
    const previous = this.snapshot.session;
    try {
      await agent.deleteSession(sessionId);
    } catch (error) {
      this.patch({ detail: describeError(error) });
      return false;
    }
    if (previous?.sessionId !== sessionId) return true;

    // The displayed conversation is gone; start a fresh one so the view stays usable.
    this.rejectPending();
    this.subagents.clear();
    this.pendingSteers = [];
    this.patch({ session: undefined, inputs: [], subagents: [], previousSessions: [], detail: undefined, configPending: undefined });
    await this.openSession();
    return true;
  }

  /** Copies a session (or the turns before `cursorId`) and opens the copy. */
  async forkSession(params: { sessionId: string; cwd: string; cursorId?: string }): Promise<boolean> {
    const agent = this.agent;
    if (!agent || this.snapshot.phase !== "ready" || !this.snapshot.supportsFork) return false;
    const previous = this.snapshot.session;
    this.patch({ phase: "restoring", detail: strings.controller.detail.forking });
    try {
      const forked = await agent.forkSession({
        ...params,
        additionalDirectories: this.options.additionalDirectories,
        systemPrompt: this.options.systemPrompt,
      });
      const restored = await this.resumeInto(forked.sessionId, params.cwd, previous);
      if (!restored) {
        this.patch({ phase: "ready", detail: strings.controller.detail.forkOpenFailed, replaying: false });
        return false;
      }
      this.rejectPending();
      this.patch({ phase: "ready", detail: undefined, replaying: false, inputs: [] });
      this.options.onSessionChanged?.(forked.sessionId, params.cwd);
      if (previous && previous.sessionId !== forked.sessionId) {
        void agent.closeSession(previous.sessionId).catch(() => undefined);
      }
      return true;
    } catch (error) {
      this.patch({ phase: "ready", detail: describeError(error), replaying: false });
      return false;
    }
  }

  /** Stops waiting for an automatic reconnect. */
  cancelAutoReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.reconnectAttempt = 0;
    if (this.snapshot.autoReconnectPending || this.snapshot.autoReconnectExhausted || this.snapshot.reconnectAttempt !== 0) {
      this.patch({ autoReconnectPending: false, autoReconnectExhausted: false, reconnectAttempt: 0 });
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.autoReconnect.enabled || this.reconnectTimer) return;
    if (!this.snapshot.session) return;
    if (this.snapshot.phase === "ready") return;
    if (this.reconnectAttempt >= this.autoReconnect.maxAttempts) {
      this.patch({ autoReconnectPending: false, autoReconnectExhausted: true });
      return;
    }
    this.reconnectAttempt += 1;
    const delay = Math.min(this.autoReconnect.initialDelayMs * 2 ** (this.reconnectAttempt - 1), this.autoReconnect.maxDelayMs);
    this.patch({ autoReconnectPending: true, autoReconnectExhausted: false, reconnectAttempt: this.reconnectAttempt });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.patch({ autoReconnectPending: false });
      void this.reconnect();
    }, delay);
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  subscribe(listener: (snapshot: ChatSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Connects to the agent and opens a session. Safe to call once per controller. */
  async start(options: { restore?: boolean } = {}): Promise<void> {
    if (this.agent || this.disposed) return;
    const agent = this.options.createAgent(this.handlers());
    this.agent = agent;
    this.patch({ phase: "connecting", detail: undefined });
    let info: InitializeInfo;
    try {
      info = await agent.connect();
      this.patch({
        phase: "ready",
        agent: { name: info.agentName, version: info.agentVersion },
        steeringSupported: info.steeringSupported,
        embeddedContext: info.embeddedContext,
        imageSupported: info.imageSupported,
        skillSupported: info.skillSupported,
        skillInline: info.skillInline,
        supportsResume: info.supportsResume,
        supportsSessionList: info.supportsSessionList,
        supportsDelete: info.supportsDelete,
        supportsFork: info.supportsFork,
      });
    } catch (error) {
      this.reportFatal(describeError(error));
      return;
    }
    const authSeq = this.authSeq;
    void agent
      .authStatus()
      .then((status) => {
        if (this.authSeq === authSeq) this.patch({ authState: status.state });
      })
      .catch(() => undefined);

    const restoreSessionId = options.restore === false ? undefined : this.options.restoreSessionId;
    if (restoreSessionId && info.supportsResume) {
      const restored = await this.resumeInto(restoreSessionId, this.options.cwd, undefined);
      if (restored) {
        this.options.onSessionChanged?.(restoreSessionId, this.options.cwd);
        return;
      }
      this.options.onRestoreFailed?.(restoreSessionId);
      await this.openSession();
      return;
    }
    await this.openSession();
  }

  /**
   * Sends user input. While foreground work is active the input is handed to the
   * running turn (steering); with `queue` it is held here until the agent is idle.
   */
  async send(
    text: string,
    attachments: ContentBlock[] = [],
    options: { queue?: boolean; label?: string; afterText?: ContentBlock[] } = {},
  ): Promise<void> {
    const content = text.trim();
    const afterText = options.afterText ?? [];
    if (!content && attachments.length === 0 && afterText.length === 0) return;
    const input: PendingInput = {
      localId: this.newId(),
      label: options.label ?? (content || strings.controller.attachment),
      blocks: [
        ...attachments,
        ...(content ? [{ type: "text", text: content } as ContentBlock] : []),
        ...afterText,
      ],
      state: options.queue ? "queued" : "sending",
      via: options.queue ? "queue" : "prompt",
      idempotencyKey: this.newId(),
    };
    this.patch({ inputs: [...this.snapshot.inputs, input] });
    if (!options.queue) {
      await this.deliver(input.localId);
    } else if (!isForegroundActive(this.snapshot.session)) {
      // Nothing is running, so "after the current work" means now.
      await this.flushQueue();
    }
  }

  /** Removes an input that has not been sent yet. */
  removeQueued(localId: string): void {
    const input = this.snapshot.inputs.find((candidate) => candidate.localId === localId);
    if (!input || input.state !== "queued") return;
    this.patch({ inputs: this.snapshot.inputs.filter((candidate) => candidate.localId !== localId) });
  }

  /** Stops the session's foreground work. Inputs queued in this plugin are kept. */
  async cancel(): Promise<void> {
    const session = this.snapshot.session;
    if (!session || !this.agent) return;
    // A pending permission or elicitation blocks the agent from finishing the
    // turn. Cancel those requests first so the agent can process the cancel.
    this.rejectPending();
    try {
      await this.agent.cancel(session.sessionId);
    } catch (error) {
      this.patch({ detail: describeError(error) });
    }
  }

  /** Closes the current session and opens a new one on the same connection. */
  async newSession(): Promise<void> {
    if (this.disposed) return;
    if (!this.agent || this.snapshot.phase === "error") {
      this.agent?.dispose();
      this.agent = undefined;
      await this.start({ restore: false });
      return;
    }
    if (this.snapshot.phase === "connecting" || this.snapshot.phase === "restoring" || this.snapshot.phase === "reconnecting") {
      return;
    }
    this.rejectPending();
    this.cancelAutoReconnect();
    const previous = this.snapshot.session;
    this.patch({ session: undefined, inputs: [], previousSessions: [], detail: undefined, configPending: undefined });
    if (previous) await this.agent.closeSession(previous.sessionId);
    await this.openSession();
  }

  answerPermission(optionId: string | null): void {
    const next = this.permissionQueue.shift();
    if (!next) return;
    next.resolve(optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
    this.syncPending();
  }

  answerElicitation(response: ElicitationResponse): void {
    const next = this.elicitationQueue.shift();
    if (!next) return;
    next.resolve(response);
    this.syncPending();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.rejectPending();
    this.agent?.dispose();
    this.listeners.clear();
    this.options.onDispose?.();
  }

  private handlers(): AgentHandlers {
    return {
      onStatus: (status, detail) => {
        if (status !== "error") return;
        this.handleConnectionLoss(detail ?? strings.controller.detail.connectionLost);
      },
      onAuthState: (state) => {
        this.authSeq += 1;
        this.patch({ authState: state });
      },
      onSessionUpdate: (sessionId, update) => this.applyUpdate(sessionId, update),
      requestPermission: (request, sessionId) => {
        if (this.options.autoApprovePermissions) {
          const option = request.options.find((candidate) => candidate.kind === "allow_once");
          if (option) {
            this.options.onPermissionAutoApproved?.(request, option);
            return Promise.resolve({
              outcome: { outcome: "selected", optionId: option.optionId },
            });
          }
          this.options.onAutoApprovalBlocked?.(
            "permission",
            strings.controller.error.autoApprovalUnavailable,
          );
          return Promise.resolve({ outcome: { outcome: "cancelled" } });
        }
        return new Promise((resolve) => {
          this.permissionQueue.push({ pending: { key: ++this.key, sessionId, request }, resolve });
          this.syncPending();
        });
      },
      requestElicitation: (request, sessionId) => {
        if (this.options.stopOnElicitation) {
          this.options.onAutoApprovalBlocked?.(
            "elicitation",
            strings.controller.error.elicitationStopped,
          );
          return Promise.resolve({ action: "cancel" });
        }
        return new Promise((resolve) => {
          this.elicitationQueue.push({ pending: { key: ++this.key, sessionId, request }, resolve });
          this.syncPending();
        });
      },
    };
  }

  /** Reattaches to a session and replays its history into a fresh transcript. */
  private async resumeInto(sessionId: string, cwd: string, previous: SessionState | undefined): Promise<boolean> {
    const agent = this.agent;
    if (!agent) return false;
    this.replayCompleted = false;
    this.suppressUsage = true;
    this.subagents.clear();
    this.pendingSteers = [];
    this.patch({ session: createSessionState(sessionId, cwd), subagents: [], replaying: true, configPending: undefined });
    try {
      const resumed = await agent.resumeSession({
        sessionId,
        cwd,
        replay: true,
        additionalDirectories: this.options.additionalDirectories,
        systemPrompt: this.options.systemPrompt,
      });
      if (!this.replayCompleted) throw new Error(strings.controller.detail.replayFailed);
      const current = this.snapshot.session;
      if (current) {
        const cachedUsage = this.options.loadUsage?.(sessionId);
        const usage = cachedUsage
          ? {
            ...cachedUsage,
            ...(current.usage?.used !== undefined ? { used: current.usage.used } : {}),
            ...(current.usage?.size !== undefined ? { size: current.usage.size } : {}),
            ...(current.usage?.cost ? { cost: current.usage.cost } : {}),
          }
          : current.usage;
        this.patch({
          session: { ...current, commands: resumed.commands, configOptions: resumed.configOptions, ...(usage ? { usage } : {}) },
          replaying: false,
        });
      } else {
        this.patch({ replaying: false });
      }
      this.suppressUsage = false;
      return true;
    } catch {
      this.suppressUsage = false;
      this.patch({ replaying: false, ...(previous ? { session: previous } : { session: undefined }) });
      return false;
    }
  }

  private async openSession(): Promise<void> {
    const agent = this.agent;
    if (!agent) return;
    this.subagents.clear();
    this.pendingSteers = [];
    this.suppressUsage = false;
    this.openingSession = true;
    this.pendingSessionUpdates = [];
    try {
      const { sessionId, commands, configOptions } = await agent.newSession({
        cwd: this.options.cwd,
        configOptions: this.options.configOptions,
        additionalDirectories: this.options.additionalDirectories,
        systemPrompt: this.options.systemPrompt,
      });
      this.patch({
        session: { ...createSessionState(sessionId, this.options.cwd), commands, configOptions },
        subagents: [],
        configPending: undefined,
      });
      this.openingSession = false;
      this.flushPendingSessionUpdates();
      await this.applyConfiguredConfigOptions(sessionId);
      this.options.onSessionChanged?.(sessionId, this.options.cwd);
    } catch (error) {
      this.openingSession = false;
      this.pendingSessionUpdates = [];
      // For example -32000 when the agent needs the user to sign in.
      this.patch({ detail: describeError(error) });
    }
  }

  private flushPendingSessionUpdates(): void {
    const pending = this.pendingSessionUpdates;
    this.pendingSessionUpdates = [];
    for (const { sessionId, update } of pending) this.applyUpdate(sessionId, update);
  }

  /**
   * Applies the configured new-session defaults that the agent did not apply
   * during setup. This also supports boolean values, which the settings text
   * cannot send as initial `configOptions` because their type is unknown until
   * the session exists.
   */
  private async applyConfiguredConfigOptions(sessionId: string): Promise<void> {
    const agent = this.agent;
    const configured = this.options.configOptions;
    if (!agent || !configured) return;
    for (const [configId, rawValue] of Object.entries(configured)) {
      const session = this.snapshot.session;
      if (!agent || session?.sessionId !== sessionId) return;
      const option = session.configOptions.find((candidate) => candidate.configId === configId);
      if (!option) continue;

      let type: "id" | "boolean";
      let value: string | boolean;
      if (option.type === "boolean") {
        if (rawValue !== "true" && rawValue !== "false") continue;
        type = "boolean";
        value = rawValue === "true";
      } else if (option.type === "select") {
        type = "id";
        value = rawValue;
      } else {
        continue;
      }
      if (option.currentValue === value) continue;

      try {
        const configOptions = await agent.setConfigOption({ sessionId, configId, type, value });
        const current = this.snapshot.session;
        if (current?.sessionId === sessionId) {
          this.patch({ session: applySessionUpdate(current, { sessionUpdate: "config_option_update", configOptions }) });
        }
      } catch {
        // Unknown ids and invalid values leave the agent's default in place.
      }
    }
  }

  private async deliver(localId: string): Promise<void> {
    const input = this.snapshot.inputs.find((candidate) => candidate.localId === localId);
    const session = this.snapshot.session;
    const agent = this.agent;
    if (!input || !session || !agent) {
      this.patchInputs([localId], { state: "failed", error: strings.controller.error.noSession });
      return;
    }
    const active = isForegroundActive(session);

    if (active && this.snapshot.steeringSupported) {
      this.patchInputs([localId], { via: "steer" });
      const steerText = textOf(input.blocks).trim();
      if (steerText) this.pendingSteers.push({ inputId: localId, text: steerText });
      try {
        const result = await agent.steer({ sessionId: session.sessionId, prompt: input.blocks });
        const outcome = result.outcome ?? "unknown";
        this.patchInputs([localId], { state: "accepted", steerOutcome: outcome });
        if (outcome === "promptRequired" || outcome === "failed") this.dropPendingSteer(localId);
        return;
      } catch (error) {
        this.dropPendingSteer(localId);
        // Only an agent without the extension falls back to a normal prompt.
        if ((error as { code?: unknown } | null)?.code !== -32601) {
          this.patchInputs([localId], { state: "failed", error: describeError(error) });
          return;
        }
      }
    }

    this.patchInputs([localId], { via: "prompt" });
    const idempotencyKey = input.idempotencyKey ?? this.newId();
    this.patchInputs([localId], { idempotencyKey });
    try {
      const { messageId } = await agent.prompt({ sessionId: session.sessionId, prompt: input.blocks, idempotencyKey });
      this.patchInputs([localId], { state: "accepted", messageId });
    } catch (error) {
      // A transport failure leaves it unknown whether the message was inserted.
      if (isDefinitePromptFailure(error)) this.patchInputs([localId], { state: "failed", error: describeError(error) });
      else this.patchInputs([localId], { state: "unconfirmed" });
    }
  }

  private dropPendingSteer(inputId: string): void {
    this.pendingSteers = this.pendingSteers.filter((entry) => entry.inputId !== inputId);
  }

  private matchSteerMessage(update: SessionUpdate): void {
    if (update.sessionUpdate !== "user_message_chunk" || this.pendingSteers.length === 0) return;
    const content = update.content as ContentBlock | undefined;
    const text = textOf(content ? [content] : []).trim();
    if (!text) return;
    const index = this.pendingSteers.findIndex((entry) => entry.text === text);
    if (index < 0) return;
    const [entry] = this.pendingSteers.splice(index, 1);
    if (!entry) return;
    const messageId = typeof update.messageId === "string" ? update.messageId : "steer";
    this.patchInputs([entry.inputId], { steerMessageId: messageId });
  }

  private applyUpdate(sessionId: string, update: SessionUpdate): void {
    if (this.suppressUsage && update.sessionUpdate === "state_update") {
      update = { ...update, usage: undefined };
    }
    const parent = this.snapshot.session;
    // ACP allows session updates before the setup response. Until the new
    // session id is known, hold them instead of mistaking them for subagents.
    if (!parent && this.openingSession) {
      this.pendingSessionUpdates.push({ sessionId, update });
      return;
    }

    // A parent announces its children with subagent_update on its own session.
    if (parent && sessionId === parent.sessionId && update.sessionUpdate === "subagent_update") {
      this.applySubagentUpdate(update);
      return;
    }

    if (update.sessionUpdate === "replay_complete" && sessionId === parent?.sessionId) {
      this.replayCompleted = true;
      this.patch({ replaying: false });
      return;
    }

    if (!parent || sessionId !== parent.sessionId) {
      const child = this.subagents.get(sessionId) ?? {
        sessionId,
        canCancel: false,
        foreground: "unknown" as ForegroundState,
        session: createSessionState(sessionId),
      };
      child.session = applySessionUpdate(child.session, update);
      if (update.sessionUpdate === "state_update") {
        if (typeof update.state === "string") child.foreground = update.state as ForegroundState;
        child.stopReason = typeof update.stopReason === "string" ? update.stopReason : undefined;
      }
      this.subagents.set(sessionId, child);
      if (parent?.foreground === "idle") this.clearFinishedSubagents();
      this.patch({ subagents: this.subagentViews() });
      return;
    }

    const session = applySessionUpdate(parent, update);
    this.matchSteerMessage(update);
    this.patch({ session });
    this.pruneAcceptedInputs(session);
    if (session.foreground === "idle" && parent.foreground !== "idle") {
      if (parent.foreground === "running" || parent.foreground === "requires_action") this.options.onTurnEnd?.();
      this.pendingSteers = [];
      if (this.clearFinishedSubagents()) this.patch({ subagents: this.subagentViews() });
      this.flushQueue();
    }
  }

  /**
   * Accepted inputs are only a receipt while the message is on its way. Once
   * it is visible in the transcript (or the turn has ended), the chat itself is
   * the record, so the extra chip must not carry over to later turns.
   */
  private pruneAcceptedInputs(session: SessionState): void {
    const inputs = this.snapshot.inputs;
    if (!inputs.some((input) => input.state === "accepted")) return;
    const visibleMessageIds = new Set(
      session.entities.flatMap((entity) =>
        entity.kind === "message" && entity.type === "user_message" ? [entity.id] : [],
      ),
    );
    const idle = session.foreground === "idle";
    const remaining = inputs.filter((input) => {
      if (input.state !== "accepted") return true;
      // A steered instruction has no message id on the response; keep its
      // receipt until the turn ends.
      if (input.via === "steer") return !idle;
      if (idle) return false;
      return !(input.messageId && visibleMessageIds.has(input.messageId));
    });
    if (remaining.length !== inputs.length) this.patch({ inputs: remaining });
  }

  /**
   * A child transcript is only useful while work is in progress. Once both the
   * parent and the child are idle, the panel is stale and would linger above
   * the conversation, so remove finished children.
   */
  private clearFinishedSubagents(): boolean {
    let removed = false;
    for (const [sessionId, record] of this.subagents) {
      if (record.foreground !== "idle") continue;
      this.subagents.delete(sessionId);
      removed = true;
    }
    return removed;
  }

  private applySubagentUpdate(update: SessionUpdate): void {
    const childId = typeof update.sessionId === "string" ? update.sessionId : undefined;
    if (!childId) return;
    const record = this.subagents.get(childId) ?? {
      sessionId: childId,
      canCancel: false,
      foreground: "unknown" as ForegroundState,
      session: createSessionState(childId),
    };
    // Patch semantics: omitted leaves the value, null clears it.
    if ("title" in update) record.title = typeof update.title === "string" ? update.title : undefined;
    if ("description" in update) record.description = typeof update.description === "string" ? update.description : undefined;
    if ("capabilities" in update) {
      const capabilities = update.capabilities as { cancel?: unknown } | null | undefined;
      record.canCancel = Boolean(capabilities && typeof capabilities === "object" && "cancel" in capabilities && capabilities.cancel);
    }
    const mirrored = update.state as { state?: unknown; stopReason?: unknown } | null | undefined;
    if (mirrored && typeof mirrored.state === "string") {
      record.foreground = mirrored.state as ForegroundState;
      record.stopReason = typeof mirrored.stopReason === "string" ? mirrored.stopReason : undefined;
    }
    this.subagents.set(childId, record);
    if (this.snapshot.session?.foreground === "idle") this.clearFinishedSubagents();
    this.patch({ subagents: this.subagentViews() });
  }

  private subagentViews(): SubagentView[] {
    return [...this.subagents.values()].map((record, index) => {
      // Only a child that reports itself as working has a current activity; after it
      // goes idle, an unfinished tool call is history, not something running now.
      const working = record.foreground === "running" || record.foreground === "requires_action";
      const running = working
        ? [...record.session.entities]
            .reverse()
            .find((entity) => entity.kind === "tool_call" && (entity.status === "in_progress" || entity.status === "pending" || entity.status === "paused"))
        : undefined;
      return {
        sessionId: record.sessionId,
        title: record.title ?? strings.controller.subagentTitle(index + 1),
        description: record.description,
        canCancel: record.canCancel,
        foreground: record.foreground,
        stopReason: record.stopReason,
        currentActivity: running?.kind === "tool_call" ? running.title : undefined,
        session: record.session,
      };
    });
  }

  /** Sends every queued input as one prompt once the agent is idle. */
  private async flushQueue(): Promise<void> {
    if (this.flushing) return;
    const session = this.snapshot.session;
    const queued = this.snapshot.inputs.filter((input) => input.state === "queued");
    if (!session || !this.agent || queued.length === 0 || this.snapshot.phase !== "ready") return;
    this.flushing = true;
    const ids = queued.map((input) => input.localId);
    try {
      this.patchInputs(ids, { state: "sending", via: "prompt" });
      const { messageId } = await this.agent.prompt({
        sessionId: session.sessionId,
        prompt: queued.flatMap((input) => input.blocks),
        idempotencyKey: this.newId(),
      });
      this.patchInputs(ids, { state: "accepted", messageId });
    } catch (error) {
      this.patchInputs(ids, { state: "failed", error: describeError(error) });
    } finally {
      this.flushing = false;
    }
  }

  private handleConnectionLoss(detail: string): void {
    this.rejectPending();
    const sending = new Set(this.snapshot.inputs.filter((input) => input.state === "sending").map((input) => input.localId));
    this.patch({
      inputs: this.snapshot.inputs.map((input) => {
        if (!sending.has(input.localId)) return input;
        if (input.via === "steer") {
          return { ...input, state: "failed" as const, error: strings.controller.error.steerUnconfirmed };
        }
        return { ...input, state: "unconfirmed" as const };
      }),
      phase: "error",
      detail,
    });
    this.scheduleReconnect();
  }

  /** Marks inputs that belonged to a session that could not be resumed. */
  /** Drops prompts whose delivery could not be confirmed. */
  discardUnconfirmedPrompts(): void {
    this.patchInputs(
      this.snapshot.inputs.filter((input) => input.state === "unconfirmed").map((input) => input.localId),
      { state: "failed", error: strings.controller.error.steerCancelled },
    );
    this.patch({ detail: undefined });
  }

  private markUnconfirmedLost(): void {
    this.patchInputs(
      this.snapshot.inputs.filter((input) => input.state === "unconfirmed").map((input) => input.localId),
      { state: "failed", error: strings.controller.error.steerRestoreFailed },
    );
  }

  /**
   * Retries prompts whose response was lost, reusing their idempotency keys.
   *
   * The user decides this: a resume does not prove the agent kept the keys, so
   * an automatic resend could insert the message twice.
   */
  async retryUnconfirmedPrompts(): Promise<void> {
    const agent = this.agent;
    const session = this.snapshot.session;
    if (!agent || !session) return;
    for (const input of this.snapshot.inputs.filter((candidate) => candidate.state === "unconfirmed")) {
      this.patchInputs([input.localId], { state: "sending" });
      try {
        const { messageId } = await agent.prompt({
          sessionId: session.sessionId,
          prompt: input.blocks,
          idempotencyKey: input.idempotencyKey ?? this.newId(),
        });
        this.patchInputs([input.localId], { state: "accepted", messageId });
      } catch (error) {
        // Still unknown whether it was inserted; keep it retryable.
        if (isDefinitePromptFailure(error)) this.patchInputs([input.localId], { state: "failed", error: describeError(error) });
        else this.patchInputs([input.localId], { state: "unconfirmed" });
      }
    }
  }

  private syncPending(): void {
    this.patch({
      permission: this.permissionQueue[0]?.pending,
      elicitation: this.elicitationQueue[0]?.pending,
      elicitationCount: this.elicitationQueue.length || undefined,
    });
  }

  private rejectPending(): void {
    for (const next of this.permissionQueue.splice(0)) next.resolve({ outcome: { outcome: "cancelled" } });
    for (const next of this.elicitationQueue.splice(0)) next.resolve({ action: "cancel" });
    this.patch({ permission: undefined, elicitation: undefined, elicitationCount: undefined });
  }

  private reportFatal(detail: string): void {
    this.rejectPending();
    this.patchInputs(
      this.snapshot.inputs.filter((input) => input.state === "sending").map((input) => input.localId),
      { state: "failed", error: detail },
    );
    this.patch({ phase: "error", detail });
  }

  private patchInputs(localIds: string[], changes: Partial<PendingInput>): void {
    if (localIds.length === 0) return;
    const ids = new Set(localIds);
    this.patch({
      inputs: this.snapshot.inputs.map((input) => (ids.has(input.localId) ? { ...input, ...changes } : input)),
    });
    // The acceptance can arrive after the turn already ended (the response is
    // sent after the update stream), so prune here as well.
    const session = this.snapshot.session;
    if (changes.state === "accepted" && session) this.pruneAcceptedInputs(session);
  }

  private patch(changes: Partial<ChatSnapshot>): void {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...changes };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}
