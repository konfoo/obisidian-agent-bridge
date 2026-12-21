export type AgentBridgeTaskConfigValue = string | boolean;
export type AgentBridgeTaskPresentation = "tab" | "on-demand";
export type AgentBridgeTaskNotifyMode = "always" | "when-hidden" | "none";
export type AgentBridgeTaskApproval = "manual" | "auto";
export type AgentBridgeTaskFailureReason =
  | "needs-input"
  | "permission-unavailable"
  | "agent-error"
  | "connection-lost"
  | "unknown";

export interface AgentBridgeTaskRequest {
  /** The instruction for the agent. Required and non-empty. */
  prompt: string;
  /** Display name for the task and its chat tab. */
  title?: string;
  /** tab (default) opens a chat tab; on-demand starts without a tab. */
  presentation?: AgentBridgeTaskPresentation;
  /** Controls Agent Bridge's waiting notices. Default: when-hidden. */
  notify?: AgentBridgeTaskNotifyMode;
  /** Controls completion and failure notices. Default: none. */
  terminalNotify?: AgentBridgeTaskNotifyMode;
  /**
   * manual (default) waits for permission prompts. auto selects allow_once
   * permission options without prompting. API only.
   */
  approval?: AgentBridgeTaskApproval;
  /**
   * configured: use Agent Bridge's workspace settings.
   * vault: use the vault root.
   * { cwd }: use this absolute directory.
   */
  workspace?: "configured" | "vault" | { cwd: string };
  /**
   * ACP configOptions overrides. mode and collaboration_mode are rejected for
   * tasks; use the plugin defaults for those.
   */
  config?: Record<string, AgentBridgeTaskConfigValue>;
  /** Caller-owned data returned unchanged on the handle and result. */
  metadata?: Record<string, unknown>;
}

export type AgentBridgeTaskStatus =
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "cancelled"
  | "error";

export interface AgentBridgeTaskPendingAction {
  kind: "permission" | "elicitation";
  title?: string;
  message?: string;
}

export interface AgentBridgeTaskToolState {
  id: string;
  title: string;
  kind?: string;
  status?: string;
}

export interface AgentBridgeAutoApprovedPermission {
  title: string;
  option: string;
}

export interface AgentBridgeTaskState {
  taskId: string;
  title?: string;
  /** Manifest id of the plugin that started the task, when it has an owner. */
  owner?: string;
  presentation: AgentBridgeTaskPresentation;
  approval: AgentBridgeTaskApproval;
  status: AgentBridgeTaskStatus;
  sessionId?: string;
  currentTool?: AgentBridgeTaskToolState;
  pending?: AgentBridgeTaskPendingAction;
  autoApprovedCount?: number;
  failureReason?: AgentBridgeTaskFailureReason;
  error?: string;
}

export interface AgentBridgeTaskConfigResult {
  requested: Record<string, AgentBridgeTaskConfigValue>;
  applied: Record<string, AgentBridgeTaskConfigValue>;
  ignored: string[];
}

export interface AgentBridgeTaskResult {
  taskId: string;
  status: Exclude<AgentBridgeTaskStatus, "starting" | "running" | "waiting">;
  sessionId?: string;
  stopReason?: string;
  /** The last assistant message. */
  text: string;
  failureReason?: AgentBridgeTaskFailureReason;
  error?: string;
  autoApproved?: AgentBridgeAutoApprovedPermission[];
  config?: AgentBridgeTaskConfigResult;
  metadata?: Record<string, unknown>;
}

export interface AgentBridgeTaskHandle {
  readonly id: string;
  readonly metadata?: Record<string, unknown>;
  readonly result: Promise<AgentBridgeTaskResult>;
  getState(): AgentBridgeTaskState;
  subscribe(listener: (state: AgentBridgeTaskState) => void): () => void;
  /** Reveal and focus the task's chat tab. */
  focus(): Promise<void>;
  cancel(): Promise<void>;
}

export interface AgentBridgeApiCapabilities {
  tasks: true;
  progress: true;
  permissionsInChat: true;
  workspaceOverride: true;
  taskConfig: true;
  multipleTasks: true;
  onDemandTasks: true;
  autoApproval: true;
  failureReasons: true;
  terminalNotifications: true;
  pluginScopedTasks: true;
}

/** Identifies the plugin that owns tasks started through an API scope. */
export interface AgentBridgePluginIdentity {
  readonly manifest: {
    /** Plugin manifest id, also used as the task owner. */
    readonly id: string;
  };
}

/** Task operations restricted to one plugin's manifest id. */
export interface AgentBridgeScopedApi {
  readonly version: 1;
  readonly capabilities: AgentBridgeApiCapabilities;
  runTask(request: AgentBridgeTaskRequest): Promise<AgentBridgeTaskHandle>;
  getTask(taskId: string): AgentBridgeTaskHandle | undefined;
  listTasks(): AgentBridgeTaskHandle[];
  cancelTask(taskId: string): Promise<void>;
  cancelAll(): Promise<void>;
}

/** Root API; obtain plugin-scoped task operations with forPlugin(). */
export interface AgentBridgeApi {
  readonly version: 1;
  readonly capabilities: AgentBridgeApiCapabilities;
  forPlugin(plugin: AgentBridgePluginIdentity): AgentBridgeScopedApi;
}

export type AgentBridgeApiErrorCode =
  | "unavailable"
  | "invalid-request"
  | "not-found"
  | "failed";

export interface AgentBridgeApiError extends Error {
  readonly name: "AgentBridgeApiError";
  readonly code: AgentBridgeApiErrorCode;
}
