import type AgentBridgePlugin from "../main";
import type { AgentTask, TaskSnapshot, TaskResult } from "../tasks/task";
import { AgentBridgeApiError } from "./error";
import type {
  AgentBridgeApi,
  AgentBridgeApiCapabilities,
  AgentBridgePluginIdentity,
  AgentBridgeScopedApi,
  AgentBridgeTaskHandle,
  AgentBridgeTaskRequest,
  AgentBridgeTaskResult,
  AgentBridgeTaskState,
} from "./types";
import { validateTaskRequest } from "./validate";
import { AGENT_BRIDGE_API_VERSION } from "./version";

const CAPABILITIES: AgentBridgeApiCapabilities = {
  tasks: true,
  progress: true,
  permissionsInChat: true,
  workspaceOverride: true,
  taskConfig: true,
  multipleTasks: true,
  onDemandTasks: true,
  autoApproval: true,
  failureReasons: true,
  terminalNotifications: true,
  pluginScopedTasks: true,
};

/** Versioned root API exposed on the Agent Bridge plugin instance. */
export class AgentBridgeApiHost implements AgentBridgeApi {
  readonly version = AGENT_BRIDGE_API_VERSION;
  readonly capabilities = CAPABILITIES;
  private readonly handles = new Map<string, AgentBridgeTaskHandle>();

  constructor(private readonly plugin: AgentBridgePlugin) {}

  /** Returns task operations isolated to the plugin's manifest id. */
  forPlugin(plugin: AgentBridgePluginIdentity): AgentBridgeScopedApi {
    const id = (plugin as { manifest?: { id?: unknown } } | null | undefined)?.manifest?.id;
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new AgentBridgeApiError("invalid-request", "plugin.manifest.id must be a non-empty string.");
    }
    return new PluginScopedApi(this.plugin, id, this.handles);
  }
}

/** Task operations scoped to one plugin's manifest-id owner. */
class PluginScopedApi implements AgentBridgeScopedApi {
  readonly version = AGENT_BRIDGE_API_VERSION;
  readonly capabilities = CAPABILITIES;

  constructor(
    private readonly plugin: AgentBridgePlugin,
    private readonly owner: string,
    private readonly handles: Map<string, AgentBridgeTaskHandle>,
  ) {}

  async runTask(request: AgentBridgeTaskRequest): Promise<AgentBridgeTaskHandle> {
    const error = validateTaskRequest(request);
    if (error) throw new AgentBridgeApiError("invalid-request", error);
    try {
      const task = this.plugin.runTask({
        prompt: request.prompt.trim(),
        owner: this.owner,
        ...(request.title !== undefined ? { title: request.title } : {}),
        ...(request.presentation !== undefined ? { presentation: request.presentation } : {}),
        ...(request.notify !== undefined ? { notify: request.notify } : {}),
        ...(request.terminalNotify !== undefined ? { terminalNotify: request.terminalNotify } : {}),
        ...(request.approval !== undefined ? { approval: request.approval } : {}),
        ...(request.workspace !== undefined ? { workspace: request.workspace } : {}),
        ...(request.config !== undefined ? { config: request.config } : {}),
      });
      return this.handleFor(task, request.metadata);
    } catch (cause) {
      throw new AgentBridgeApiError("failed", cause instanceof Error ? cause.message : String(cause));
    }
  }

  getTask(taskId: string): AgentBridgeTaskHandle | undefined {
    const task = this.ownedTask(taskId);
    return task ? this.handleFor(task) : undefined;
  }

  listTasks(): AgentBridgeTaskHandle[] {
    return [...this.plugin.tasks.values()]
      .filter((task) => task.request.owner === this.owner)
      .map((task) => this.handleFor(task));
  }

  async cancelTask(taskId: string): Promise<void> {
    const task = this.ownedTask(taskId);
    if (!task) throw new AgentBridgeApiError("not-found", `Task ${taskId} does not exist.`);
    await task.cancel();
  }

  async cancelAll(): Promise<void> {
    await this.plugin.cancelTasksByOwner(this.owner);
  }

  private ownedTask(taskId: string): AgentTask | undefined {
    const task = this.plugin.tasks.get(taskId);
    return task?.request.owner === this.owner ? task : undefined;
  }

  private handleFor(task: AgentTask, metadata?: Record<string, unknown>): AgentBridgeTaskHandle {
    const existing = this.handles.get(task.id);
    if (existing) return existing;
    const handle = new PublicTaskHandle(task, metadata);
    this.handles.set(task.id, handle);
    return handle;
  }
}

class PublicTaskHandle implements AgentBridgeTaskHandle {
  readonly result: Promise<AgentBridgeTaskResult>;

  constructor(
    private readonly task: AgentTask,
    readonly metadata?: Record<string, unknown>,
  ) {
    this.result = task.result.then((result) => mapResult(result, metadata));
  }

  get id(): string {
    return this.task.id;
  }

  getState(): AgentBridgeTaskState {
    return mapState(this.task.state);
  }

  subscribe(listener: (state: AgentBridgeTaskState) => void): () => void {
    return this.task.subscribe((state) => listener(mapState(state)));
  }

  focus(): Promise<void> {
    return this.task.focus();
  }

  cancel(): Promise<void> {
    return this.task.cancel();
  }
}

function mapState(state: TaskSnapshot): AgentBridgeTaskState {
  return {
    taskId: state.id,
    ...(state.title !== undefined ? { title: state.title } : {}),
    ...(state.owner !== undefined ? { owner: state.owner } : {}),
    presentation: state.presentation,
    approval: state.approval,
    status: state.status,
    ...(state.sessionId !== undefined ? { sessionId: state.sessionId } : {}),
    ...(state.currentTool !== undefined ? { currentTool: state.currentTool } : {}),
    ...(state.pending !== undefined ? { pending: state.pending } : {}),
    ...(state.autoApprovedCount !== undefined ? { autoApprovedCount: state.autoApprovedCount } : {}),
    ...(state.failureReason !== undefined ? { failureReason: state.failureReason } : {}),
    ...(state.error !== undefined ? { error: state.error } : {}),
  };
}

function mapResult(result: TaskResult, metadata?: Record<string, unknown>): AgentBridgeTaskResult {
  return {
    taskId: result.id,
    status: result.status,
    ...(result.sessionId !== undefined ? { sessionId: result.sessionId } : {}),
    ...(result.stopReason !== undefined ? { stopReason: result.stopReason } : {}),
    text: result.text,
    ...(result.failureReason !== undefined ? { failureReason: result.failureReason } : {}),
    ...(result.error !== undefined ? { error: result.error } : {}),
    ...(result.autoApproved !== undefined ? { autoApproved: result.autoApproved } : {}),
    ...(result.config !== undefined ? { config: result.config } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}
