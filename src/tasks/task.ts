import type { WorkspaceLeaf } from "obsidian";
import type { ChatController, ChatSnapshot } from "../chat/controller";
import {
  describeError,
  type PermissionOption,
  type PermissionRequest,
} from "../acp/connection";
import { textOf, type ContentBlock, type SessionState } from "../session/state";
import { vaultResourceUri } from "../workspace";
import { strings } from "../i18n";

export type TaskStatus = "starting" | "running" | "waiting" | "completed" | "cancelled" | "error";
export type TaskFailureReason =
  | "needs-input"
  | "permission-unavailable"
  | "agent-error"
  | "connection-lost"
  | "unknown";

export function autoApprovalFailureReason(
  reason: "permission" | "elicitation",
): TaskFailureReason {
  return reason === "elicitation" ? "needs-input" : "permission-unavailable";
}

export type TaskPresentation = "tab" | "on-demand";
export type TaskNotifyMode = "always" | "when-hidden" | "none";
export type TaskApproval = "manual" | "auto";

export interface TaskRequest {
  prompt: string;
  title?: string;
  owner?: string;
  presentation?: TaskPresentation;
  notify?: TaskNotifyMode;
  terminalNotify?: TaskNotifyMode;
  approval?: TaskApproval;
  workspace?: "configured" | "vault" | { cwd: string };
  /** The note hosting the button, captured when the task is requested. */
  context?: { path: string; text: string };
  /** ACP config options overridden for this task only. */
  config?: Record<string, string | boolean>;
}

/** Config options that a task may never change from the configured defaults. */
export const TASK_LOCKED_CONFIG = {
  categories: ["mode", "collaboration_mode"],
  configIds: ["collaboration_mode"],
};

export function isTaskLockedConfig(option: {
  configId: string;
  category?: string;
}): boolean {
  return option.category === "mode"
    || option.category === "collaboration_mode"
    || option.configId === "collaboration_mode";
}

export interface TaskPendingAction {
  kind: "permission" | "elicitation";
  title?: string;
  message?: string;
}

export interface TaskToolState {
  id: string;
  title: string;
  kind?: string;
  status?: string;
}

export interface AutoApprovedPermission {
  title: string;
  option: string;
}

export interface TaskSnapshot {
  id: string;
  title?: string;
  owner?: string;
  presentation: TaskPresentation;
  approval: TaskApproval;
  status: TaskStatus;
  sessionId?: string;
  currentTool?: TaskToolState;
  pending?: TaskPendingAction;
  autoApprovedCount?: number;
  failureReason?: TaskFailureReason;
  error?: string;
}

export interface TaskResult {
  id: string;
  status: Exclude<TaskStatus, "starting" | "running" | "waiting">;
  sessionId?: string;
  stopReason?: string;
  text: string;
  failureReason?: TaskFailureReason;
  error?: string;
  autoApproved?: AutoApprovedPermission[];
  config?: {
    requested: Record<string, string | boolean>;
    applied: Record<string, string | boolean>;
    ignored: string[];
  };
}

/** One agent task rendered in its own chat view. */
export class AgentTask {
  readonly result: Promise<TaskResult>;
  private snapshot: TaskSnapshot;
  private readonly listeners = new Set<(snapshot: TaskSnapshot) => void>();
  private unsubscribe?: () => void;
  private leaf?: WorkspaceLeaf;
  private openingView?: Promise<void>;
  private started = false;
  private sent = false;
  private turnStarted = false;
  private finished = false;
  private cancelRequested = false;
  private readonly autoApproved: AutoApprovedPermission[] = [];
  private readonly configApplied: Record<string, string | boolean> = {};
  private readonly configIgnored: string[] = [];
  private resolveResult!: (result: TaskResult) => void;

  constructor(
    readonly id: string,
    readonly request: TaskRequest,
    readonly controller: ChatController,
    private readonly openView?: (taskId: string) => Promise<void>,
  ) {
    this.snapshot = {
      id,
      title: request.title,
      ...(request.owner ? { owner: request.owner } : {}),
      presentation: request.presentation ?? "tab",
      approval: request.approval ?? "manual",
      status: "starting",
    };
    this.result = new Promise((resolve) => {
      this.resolveResult = resolve;
    });
    this.unsubscribe = this.controller.subscribe((snapshot) => this.onSnapshot(snapshot));
  }

  get isStarted(): boolean {
    return this.started;
  }

  get state(): TaskSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: TaskSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  attachView(leaf: WorkspaceLeaf): void {
    this.leaf = leaf;
  }

  detachView(leaf: WorkspaceLeaf): void {
    if (this.leaf === leaf) this.leaf = undefined;
  }

  /** Whether the task's chat tab is the one the user is looking at. */
  isActive(): boolean {
    return this.leaf ? this.leaf.view.app.workspace.activeLeaf === this.leaf : false;
  }

  async start(): Promise<void> {
    if (this.started || this.finished || this.controller.isDisposed) return;
    this.started = true;
    try {
      await this.controller.start();
      const configError = await this.applyConfig();
      if (configError) {
        this.finish("error", configError);
        return;
      }
      const blocks: ContentBlock[] = [];
      let prompt = this.request.prompt;
      if (this.request.context) {
        if (this.controller.current.embeddedContext) {
          blocks.push({
            type: "resource",
            resource: {
              uri: vaultResourceUri(this.controller.vaultRoot, this.request.context.path),
              mimeType: "text/markdown",
              text: this.request.context.text,
            },
          });
        } else {
          prompt = `${prompt}\n\n---\n# ${this.request.context.path}\n\n${this.request.context.text}`;
        }
      }
      // Set this before sending: a very fast turn can finish before the send
      // promise resolves, and the idle snapshot must still be recognized.
      this.sent = true;
      await this.controller.send(prompt, blocks, { label: this.request.title ?? strings.controller.taskLabel });
      if (!this.finished && this.snapshot.status === "starting") this.update({ status: "running" });
    } catch (error) {
      this.finish("error", describeError(error), "connection-lost");
    }
  }

  async focus(): Promise<void> {
    if (this.controller.isDisposed) return;
    if (this.leaf) {
      const workspace = this.leaf.view.app.workspace;
      await workspace.revealLeaf(this.leaf);
      workspace.setActiveLeaf(this.leaf, { focus: true });
      return;
    }
    if (!this.openView) return;
    if (!this.openingView) {
      this.openingView = this.openView(this.id).finally(() => {
        this.openingView = undefined;
      });
    }
    await this.openingView;
  }

  async cancel(): Promise<void> {
    if (this.finished) return;
    this.cancelRequested = true;
    try {
      await this.controller.cancel();
    } catch (error) {
      this.finish("error", describeError(error), "connection-lost");
    } finally {
      // An explicit cancel ends the task even if the agent does not report an
      // idle state. Without a view there is nobody left to use the session.
      if (!this.finished) this.finish("cancelled");
      if (!this.leaf) this.controller.dispose();
    }
  }

  /** Called by the view when the user closes the task tab. */
  viewClosed(): void {
    if (this.finished) return;
    this.finish("cancelled", "The chat view was closed.");
  }

  fail(error: string, failureReason: TaskFailureReason = "unknown"): void {
    this.finish("error", error, failureReason);
  }

  /** Records a permission that was approved without a user prompt. */
  recordAutoApproved(request: PermissionRequest, option: PermissionOption): void {
    if (this.finished) return;
    const title = request.title.trim()
      || request.description?.trim()
      || "Permission";
    this.autoApproved.push({
      title,
      option: option.name.trim() || option.optionId,
    });
    this.update({ autoApprovedCount: this.autoApproved.length });
  }

  /** Ends an auto-approval task with an error and stops the agent turn. */
  async failAndStop(error: string, failureReason: TaskFailureReason = "unknown"): Promise<void> {
    if (this.finished) return;
    this.finish("error", error, failureReason);
    try {
      await this.controller.cancel();
    } catch {
      // The task is already finished; cancellation is best effort.
    }
    if (!this.leaf) this.controller.dispose();
  }

  private async applyConfig(): Promise<string | undefined> {
    const requested = this.request.config;
    if (!requested) return undefined;
    const options = this.controller.current.session?.configOptions ?? [];
    for (const [configId, raw] of Object.entries(requested)) {
      const option = options.find((candidate) => candidate.configId === configId);
      if (!option) {
        this.configIgnored.push(configId);
        return `Configuration ${configId} is not available.`;
      }
      if (isTaskLockedConfig(option)) {
        return `Configuration ${configId} cannot be changed in a task.`;
      }

      let value: string | boolean;
      if (option.type === "boolean") {
        if (typeof raw === "boolean") value = raw;
        else if (raw === "true" || raw === "false") value = raw === "true";
        else return `The value for configuration ${configId} is invalid.`;
      } else if (option.type === "select") {
        if (typeof raw !== "string") return `The value for configuration ${configId} is invalid.`;
        value = raw;
      } else {
        return `Configuration ${configId} cannot be changed.`;
      }

      const result = await this.controller.setConfigOption(configId, value);
      if (!result.ok) {
        this.configIgnored.push(configId);
        return `Could not change configuration ${configId}.`;
      }
      this.configApplied[configId] = raw;
    }
    return undefined;
  }

  private onSnapshot(snapshot: ChatSnapshot): void {
    if (this.finished) return;
    if (snapshot.phase === "error" && (!snapshot.autoReconnectEnabled || snapshot.autoReconnectExhausted)) {
      this.finish("error", snapshot.detail, "connection-lost");
      return;
    }
    const pending: TaskPendingAction | undefined = snapshot.permission
      ? {
        kind: "permission",
        ...(snapshot.permission.request.title ? { title: snapshot.permission.request.title } : {}),
        ...(snapshot.permission.request.description ? { message: snapshot.permission.request.description } : {}),
      }
      : snapshot.elicitation
        ? {
          kind: "elicitation",
          ...(snapshot.elicitation.request.message ? { message: snapshot.elicitation.request.message } : {}),
        }
        : snapshot.session?.foreground === "requires_action"
          ? { kind: "permission" }
          : undefined;
    const currentTool = toolOf(snapshot.session);

    if (pending) {
      const changed = this.snapshot.status !== "waiting"
        || JSON.stringify(this.snapshot.pending) !== JSON.stringify(pending)
        || JSON.stringify(this.snapshot.currentTool) !== JSON.stringify(currentTool);
      if (changed) {
        this.update({
          status: "waiting",
          sessionId: snapshot.session?.sessionId,
          currentTool,
          pending,
        });
      }
      return;
    }
    if (snapshot.session?.foreground === "running") {
      this.turnStarted = true;
      const changed = this.snapshot.status !== "running"
        || JSON.stringify(this.snapshot.currentTool) !== JSON.stringify(currentTool);
      if (changed) {
        this.update({
          status: "running",
          sessionId: snapshot.session.sessionId,
          currentTool,
          pending: undefined,
        });
      }
      return;
    }
    if (snapshot.session?.foreground === "idle" && this.sent && (this.turnStarted || snapshot.session.stopReason)) {
      const stopReason = snapshot.session.stopReason;
      const status = this.cancelRequested
        ? "cancelled"
        : stopReason === "cancelled" ? "cancelled" : stopReason === "error" ? "error" : "completed";
      this.finish(status, snapshot.session.error?.message, status === "error" ? "agent-error" : undefined);
      return;
    }
    if (this.snapshot.currentTool && JSON.stringify(this.snapshot.currentTool) !== JSON.stringify(currentTool)) {
      this.update({ currentTool });
    }
  }

  private update(changes: Partial<TaskSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...changes };
    for (const listener of this.listeners) listener(this.snapshot);
  }

  private finish(status: TaskResult["status"], error?: string, failureReason?: TaskFailureReason): void {
    if (this.finished) return;
    this.finished = true;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const session = this.controller.current.session;
    const reason = status === "error" ? failureReason ?? "unknown" : undefined;
    const result: TaskResult = {
      id: this.id,
      status,
      ...(session ? { sessionId: session.sessionId } : {}),
      ...(session?.stopReason ? { stopReason: session.stopReason } : {}),
      text: finalAssistantText(session),
      ...(reason ? { failureReason: reason } : {}),
      ...(error ? { error } : {}),
      ...(this.autoApproved.length ? { autoApproved: [...this.autoApproved] } : {}),
      ...(this.request.config
        ? {
          config: {
            requested: this.request.config,
            applied: { ...this.configApplied },
            ignored: [...this.configIgnored],
          },
        }
        : {}),
    };
    this.update({
      status,
      pending: undefined,
      currentTool: undefined,
      ...(result.sessionId ? { sessionId: result.sessionId } : {}),
      ...(reason ? { failureReason: reason } : {}),
      ...(error ? { error } : {}),
    });
    this.resolveResult(result);
  }
}

function finalAssistantText(session: SessionState | undefined): string {
  if (!session) return "";
  const messages = session.entities.filter(
    (entity) => entity.kind === "message" && entity.type === "agent_message",
  );
  const last = messages[messages.length - 1];
  return last && last.kind === "message" ? textOf(last.content).trim() : "";
}

function toolOf(session: SessionState | undefined): TaskToolState | undefined {
  if (!session) return undefined;
  const backgroundTools = new Set(
    (session.background ?? []).flatMap((entry) =>
      entry.type === "tool_call" && typeof entry.toolCallId === "string" ? [entry.toolCallId] : []),
  );
  const active = [...session.entities].reverse().find(
    (entity) =>
      entity.kind === "tool_call"
      && !backgroundTools.has(entity.id)
      && (entity.status === "pending" || entity.status === "in_progress"),
  );
  if (!active || active.kind !== "tool_call") return undefined;
  return {
    id: active.id,
    title: active.title?.trim() || "Tool",
    ...(active.toolKind ? { kind: active.toolKind } : {}),
    ...(active.status ? { status: active.status } : {}),
  };
}
