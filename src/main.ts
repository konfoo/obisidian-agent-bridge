import {
  ButtonComponent,
  FileSystemAdapter,
  MarkdownRenderChild,
  Notice,
  Plugin,
  TFile,
  getLanguage,
  moment,
  parseYaml,
  type App,
  type MarkdownPostProcessorContext,
  type PluginManifest,
  type WorkspaceLeaf,
} from "obsidian";
import { lstatSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  AgentConnection,
  type PermissionOption,
  type PermissionRequest,
} from "./acp/connection";
import { AgentBridgeApiHost } from "./api/host";
import type { AgentBridgeApi } from "./api/types";
import { parseButtonBlockConfig } from "./button-block";
import { formatButtonBlockError } from "./ui/button-block-text";
import { ChatController } from "./chat/controller";
import { AgentTask, autoApprovalFailureReason, TASK_LOCKED_CONFIG, type TaskRequest, type TaskSnapshot } from "./tasks/task";
import { TerminalNoticeGate } from "./tasks/terminal-notice";
import { runSelfTest } from "./dev/self-test";
import { DiagnosticLog } from "./log/diagnostic-log";
import {
  AgentBridgeSettingTab,
  DEFAULT_SETTINGS,
  type AgentBridgeSettings,
} from "./settings";
import { parseKeyValue, parseLines } from "./settings-parsers";
import { type SessionState, type SessionUsage } from "./session/state";
import { type MomentLike, resolveExportDestination } from "./export-template";
import { resolveVaultPathCandidate } from "./export-paths";
import { sessionToMarkdown, type TranscriptMeta } from "./ui/transcript";
import { noteLinkPath, replaceWikiLinks } from "./wiki/links";
import { AgentBridgeChatView, VIEW_TYPE_AGENT_BRIDGE } from "./ui/chat-view";
import { TaskButtonModal } from "./ui/task-button-modal";
import { resolveLanguage, setLanguage, strings } from "./i18n";
import {
  migrateWorkspaceSettings,
  resolveTaskWorkingFolder,
  resolveWorkspaceFolder,
  vaultAdditionalDirectories,
  workspaceSystemPrompt,
} from "./workspace";

/** The title used by `{{session}}`; falls back to the first user message. */
function exportSessionName(state: SessionState): string {
  const title = state.title?.trim();
  if (title) return title;
  const firstUser = state.entities.find(
    (entity) => entity.kind === "message" && entity.type === "user_message",
  );
  const text = firstUser && firstUser.kind === "message"
    ? firstUser.content
      .filter((block) => typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("")
      .trim()
    : "";
  return text.slice(0, 60) || state.sessionId;
}

/** Adds ` 2`, ` 3`, ... before the extension. */
function withNumericSuffix(path: string, suffix: number): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  if (dot <= slash) return `${path} ${suffix}`;
  return `${path.slice(0, dot)} ${suffix}${path.slice(dot)}`;
}

/** Vault folder containing `path`, or an empty string for a root-level file. */
function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash) : "";
}

function isTerminalTask(status: string): boolean {
  return status === "completed" || status === "cancelled" || status === "error";
}

export default class AgentBridgePlugin extends Plugin {
  override settings: AgentBridgeSettings = DEFAULT_SETTINGS;
  /** Only written when the user enables the diagnostic log. */
  readonly diagnostic: DiagnosticLog;
  /** Versioned API for other plugins and scripts. */
  readonly api: AgentBridgeApi;
  /** Tasks started from agent-bridge button blocks. */
  readonly tasks = new Map<string, AgentTask>();
  private readonly blockTasks = new Map<string, AgentTask>();
  private readonly taskLeaves = new Map<string, WorkspaceLeaf>();
  private readonly pendingTaskLeaves = new WeakMap<WorkspaceLeaf, string>();
  private readonly taskNotices = new Map<string, Notice>();
  private readonly taskNoticeSignatures = new Map<string, string>();
  private readonly terminalNotices = new TerminalNoticeGate();

  private readonly controllers = new Set<ChatController>();
  private ownerWatchTimer?: number;
  private ownerWatcherRegistered = false;
  private autoExporting = false;
  private readonly autoExportQueue = new Set<ChatController>();

  constructor(app: App, manifest: PluginManifest) {
    super(app, manifest);
    this.diagnostic = new DiagnosticLog(join(this.pluginDirectory(), "diagnostic.log"));
    this.api = new AgentBridgeApiHost(this);
  }

  override async onload(): Promise<void> {
    setLanguage(resolveLanguage(getLanguage()));
    await this.loadSettings();
    if (this.settings.diagnosticLog) await this.openDiagnostics();

    const globalApi = window as unknown as { agentBridgeApi?: AgentBridgeApi };
    globalApi.agentBridgeApi = this.api;
    this.register(() => {
      if (globalApi.agentBridgeApi === this.api) delete globalApi.agentBridgeApi;
    });

    this.registerView(VIEW_TYPE_AGENT_BRIDGE, (leaf: WorkspaceLeaf) => new AgentBridgeChatView(leaf, this));
    this.registerMarkdownCodeBlockProcessor("agent-bridge", (source, el, ctx) => this.renderButtonBlock(source, el, ctx));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.syncTaskNotices()));

    this.addRibbonIcon("messages-square", strings.viewTitle, () => void this.activateView());
    this.addCommand({ id: "open-chat", name: strings.commands.openChat, callback: () => void this.activateView() });
    this.addCommand({
      id: "insert-task-button",
      name: strings.taskButton.command,
      editorCallback: (editor) => {
        new TaskButtonModal(this.app, {
          defaultPrompt: editor.getSelection(),
          onSubmit: (block) => {
            const cursor = editor.getCursor("to");
            const before = editor.getRange({ line: 0, ch: 0 }, cursor);
            const prefix = before.length === 0 || before.endsWith("\n\n")
              ? ""
              : before.endsWith("\n")
                ? "\n"
                : "\n\n";
            editor.replaceRange(`${prefix}${block}\n\n`, cursor);
          },
        }).open();
      },
    });
    this.addCommand({
      id: "new-session",
      name: strings.commands.newSession,
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.newSession()),
    });
    this.addCommand({
      id: "history",
      name: strings.commands.history,
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.openHistory()),
    });
    this.addCommand({
      id: "export-transcript",
      name: strings.commands.export,
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.exportTranscript()),
    });
    this.addCommand({
      id: "reconnect",
      name: strings.commands.reconnect,
      checkCallback: (checking) =>
        this.withActiveView(checking, (view) => void view.reconnect()),
    });
    this.addCommand({
      id: "stop",
      name: strings.commands.stop,
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.cancel()),
    });
    this.addSettingTab(new AgentBridgeSettingTab(this.app, this));

    if (this.settings.selfTestOnLoad) {
      const timer = window.setTimeout(() => void runSelfTest(this), 1500);
      this.register(() => window.clearTimeout(timer));
    }
  }

  override onunload(): void {
    for (const notice of this.taskNotices.values()) notice.hide();
    this.taskNotices.clear();
    this.taskNoticeSignatures.clear();
    this.terminalNotices.clear();
    for (const controller of this.controllers) controller.dispose();
    this.controllers.clear();
    this.blockTasks.clear();
    void this.diagnostic.close();
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_AGENT_BRIDGE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_AGENT_BRIDGE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  /** Creates a conversation controller that uses the configured agent and working directory. */
  createChatController(options: {
    cwd?: string;
    restoreSession?: boolean;
    rememberSession?: boolean;
    autoExport?: boolean;
    lockedConfig?: { categories?: string[]; configIds?: string[] };
    autoApprovePermissions?: boolean;
    stopOnElicitation?: boolean;
    onPermissionAutoApproved?: (request: PermissionRequest, option: PermissionOption) => void;
    onAutoApprovalBlocked?: (reason: "permission" | "elicitation", detail: string) => void;
  } = {}): ChatController {
    const logging = this.settings.diagnosticLog;
    if (logging && !this.diagnostic.isOpen) void this.openDiagnostics();
    const clientInfo = { name: "agent-bridge", version: this.manifest.version };
    const cwd = options.cwd ?? this.resolveWorkspaceDir();
    const vaultRoot = this.resolveVaultRoot();
    const additionalDirectories = vaultRoot ? vaultAdditionalDirectories(vaultRoot, cwd) : [];
    const systemPrompt = vaultRoot ? workspaceSystemPrompt(vaultRoot, cwd) : undefined;
    const last = this.settings.lastSession;
    const restoreSessionId = options.restoreSession === false
      ? undefined
      : this.settings.restoreLastSession && last?.cwd === cwd
        ? last.id
        : undefined;
    const controller = new ChatController({
      cwd,
      vaultRoot,
      additionalDirectories,
      systemPrompt,
      restoreSessionId,
      onSessionChanged: (sessionId, sessionCwd) => {
        if (options.rememberSession === false) return;
        const state = controller.current.session;
        if (!state || state.sessionId !== sessionId) return;
        const hasUserMessage = state.entities.some(
          (entity) => entity.kind === "message" && entity.type === "user_message",
        );
        if (!hasUserMessage) return;
        this.rememberLastSession(sessionId, sessionCwd);
      },
      onRestoreFailed: (sessionId) => {
        if (this.settings.lastSession?.id !== sessionId) return;
        this.settings.lastSession = undefined;
        void this.saveData(this.settings);
      },
      loadUsage: (sessionId) => this.settings.sessionUsage?.[sessionId],
      lockedConfig: options.lockedConfig,
      configOptions: parseKeyValue(this.settings.sessionOptions),
      autoApprovePermissions: options.autoApprovePermissions,
      stopOnElicitation: options.stopOnElicitation,
      onPermissionAutoApproved: options.onPermissionAutoApproved,
      onAutoApprovalBlocked: options.onAutoApprovalBlocked,
      autoReconnect: {
        enabled: this.settings.autoReconnect,
        maxAttempts: this.settings.autoReconnectMaxAttempts,
        initialDelayMs: 1000,
        maxDelayMs: 30_000,
      },
      createAgent: (handlers) =>
        new AgentConnection(
          {
            command: this.settings.agentCommand,
            args: parseLines(this.settings.agentArgs),
            env: { ...process.env, ...parseKeyValue(this.settings.agentEnv) },
          },
          {
            ...handlers,
            onRawMessage: logging ? (direction, message) => this.diagnostic.write({ dir: direction, message }) : undefined,
          },
          clientInfo,
        ),
      onTurnEnd: () => {
        const state = controller.current.session;
        if (state) this.rememberLastSession(state.sessionId, state.cwd ?? cwd);
        this.rememberSessionUsage(controller);
        if (options.autoExport !== false) void this.autoExportTranscript(controller);
      },
      onDispose: () => this.controllers.delete(controller),
    });
    this.controllers.add(controller);
    return controller;
  }

  /** Starts a task, either in a chat tab or headless (on-demand). */
  runTask(request: TaskRequest): AgentTask {
    const id = crypto.randomUUID();
    let task: AgentTask | undefined;
    const controller = this.createChatController({
      cwd: this.resolveTaskWorkspace(request.workspace),
      restoreSession: false,
      rememberSession: false,
      autoExport: false,
      lockedConfig: TASK_LOCKED_CONFIG,
      autoApprovePermissions: request.approval === "auto",
      stopOnElicitation: request.approval === "auto",
      onPermissionAutoApproved: (permission, option) => task?.recordAutoApproved(permission, option),
      onAutoApprovalBlocked: (reason, detail) => {
        void task?.failAndStop(detail, autoApprovalFailureReason(reason));
      },
    });
    task = new AgentTask(id, request, controller, (taskId) => this.openTaskView(taskId));
    this.tasks.set(id, task);
    task.subscribe((state) => this.syncTaskNotice(task, state));
    if ((request.presentation ?? "tab") === "on-demand") {
      void task.start();
    } else {
      void this.openTaskView(id).catch((error) => {
        task.fail(error instanceof Error ? error.message : String(error));
        controller.dispose();
      });
    }
    this.watchOwner(request.owner);
    return task;
  }

  async cancelTasksByOwner(owner: string): Promise<void> {
    const tasks = [...this.tasks.values()].filter(
      (task) => task.request.owner === owner && !isTerminalTask(task.state.status),
    );
    await Promise.all(tasks.map((task) => task.cancel()));
  }

  private watchOwner(owner: string | undefined): void {
    if (!owner) return;
    const plugins = this.pluginRegistry();
    // Only watch owners that are plugins. Console and script callers may use
    // arbitrary IDs, which must not be treated as unloaded plugins.
    if (!plugins || !(owner in plugins)) return;
    if (!this.ownerWatcherRegistered) {
      this.ownerWatcherRegistered = true;
      this.register(() => {
        if (this.ownerWatchTimer !== undefined) window.clearInterval(this.ownerWatchTimer);
        this.ownerWatchTimer = undefined;
      });
    }
    this.startOwnerWatcher();
  }

  private pluginRegistry(): Record<string, unknown> | undefined {
    return (this.app as unknown as {
      plugins?: { plugins?: Record<string, unknown> };
    }).plugins?.plugins;
  }

  /**
   * Obsidian has no public unload event for other plugins, so check the plugin
   * registry while owner-scoped tasks exist. This keeps a broken or disabled
   * caller from leaving tasks running with no UI.
   */
  private startOwnerWatcher(): void {
    if (this.ownerWatchTimer !== undefined) return;
    this.ownerWatchTimer = window.setInterval(() => this.checkOwners(), 2000);
  }

  private checkOwners(): void {
    const plugins = this.pluginRegistry() ?? {};
    const owners = new Set(
      [...this.tasks.values()]
        .map((task) => task.request.owner)
        .filter((owner): owner is string => typeof owner === "string" && owner.length > 0),
    );
    if (owners.size === 0) {
      if (this.ownerWatchTimer !== undefined) window.clearInterval(this.ownerWatchTimer);
      this.ownerWatchTimer = undefined;
      return;
    }
    for (const owner of owners) {
      if (!(owner in plugins)) void this.cancelTasksByOwner(owner);
    }
  }

  /** The view calls this once during onOpen when it was opened for a task. */
  claimTaskForLeaf(leaf: WorkspaceLeaf): string | undefined {
    const taskId = this.pendingTaskLeaves.get(leaf);
    this.pendingTaskLeaves.delete(leaf);
    return taskId;
  }

  /** Called by a task view when it closes, so focus() can open a new tab. */
  detachTaskLeaf(taskId: string, leaf: WorkspaceLeaf): void {
    if (this.taskLeaves.get(taskId) === leaf) this.taskLeaves.delete(taskId);
  }

  private async openTaskView(taskId: string): Promise<void> {
    const existing = this.taskLeaves.get(taskId);
    if (existing) {
      const open = this.app.workspace
        .getLeavesOfType(VIEW_TYPE_AGENT_BRIDGE)
        .includes(existing);
      if (open) {
        await this.app.workspace.revealLeaf(existing);
        this.app.workspace.setActiveLeaf(existing, { focus: true });
        return;
      }
      this.taskLeaves.delete(taskId);
    }
    // Task chats live in the right sidebar, alongside the normal chat, so they
    // do not take over the editor tabs. split=false opens a new tab in the
    // existing right sidebar group.
    const leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf("tab");
    this.taskLeaves.set(taskId, leaf);
    this.pendingTaskLeaves.set(leaf, taskId);
    try {
      await leaf.setViewState({
        type: VIEW_TYPE_AGENT_BRIDGE,
        active: true,
      });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) {
      this.detachTaskLeaf(taskId, leaf);
      throw error;
    }
  }

  private resolveTaskWorkspace(workspace: TaskRequest["workspace"]): string {
    const vaultRoot = this.resolveVaultRoot();
    if (workspace === "vault" && !vaultRoot) throw new Error(strings.notices.vaultPath);
    const cwd = resolveTaskWorkingFolder(workspace, this.resolveWorkspaceDir(), vaultRoot ?? "");
    if (workspace && typeof workspace === "object") mkdirSync(cwd, { recursive: true });
    return cwd;
  }

  private renderButtonBlock(
    source: string,
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext,
  ): void {
    let parsed: unknown;
    try {
      parsed = parseYaml(source);
    } catch (error) {
      this.renderButtonBlockError(el, strings.notices.yamlParse(String(error)));
      return;
    }
    const result = parseButtonBlockConfig(parsed);
    if ("error" in result) {
      this.renderButtonBlockError(el, formatButtonBlockError(result.error));
      return;
    }
    const config = result.config;
    const section = ctx.getSectionInfo(el);
    const blockKey = config.id
      ? `${ctx.sourcePath}\u0000${config.id}`
      : `${ctx.sourcePath}\u0000${source}\u0000${section?.lineStart ?? 0}`;
    const root = el.createDiv({ cls: "agent-bridge-button-block" });
    const button = new ButtonComponent(root).setButtonText(config.text).setCta();
    const statusEl = root.createDiv({ cls: "agent-bridge-button-block-status" });
    const component = new MarkdownRenderChild(root);
    ctx.addChild(component);

    let task = this.blockTasks.get(blockKey);
    let unsubscribe: (() => void) | undefined;
    let finished = task ? isTerminalTask(task.state.status) : true;

    const render = (): void => {
      if (!task) {
        statusEl.textContent = "";
        button.setDisabled(false);
        return;
      }
      const state = task.state;
      switch (state.status) {
        case "starting":
          statusEl.textContent = strings.buttonBlock.starting;
          button.setDisabled(true);
          break;
        case "running":
          statusEl.textContent = strings.buttonBlock.running;
          button.setDisabled(true);
          break;
        case "waiting":
          statusEl.textContent = strings.buttonBlock.waiting;
          button.setDisabled(false);
          break;
        case "completed":
          statusEl.textContent = strings.buttonBlock.completed;
          button.setDisabled(false);
          break;
        case "cancelled":
          statusEl.textContent = strings.buttonBlock.cancelled;
          button.setDisabled(false);
          break;
        case "error":
          statusEl.textContent = `${strings.buttonBlock.failed}${state.error ? `: ${state.error}` : ""}`;
          button.setDisabled(false);
          break;
      }
    };

    const attach = (next: AgentTask): void => {
      unsubscribe?.();
      task = next;
      finished = isTerminalTask(next.state.status);
      unsubscribe = next.subscribe(() => {
        if (task === next) render();
      });
      void next.result.then(() => {
        if (task === next) {
          finished = true;
          render();
        }
      });
    };

    button.onClick(() => {
      void (async () => {
        if (task && !finished) {
          if (task.state.status === "waiting") await task.focus();
          return;
        }
        unsubscribe?.();
        unsubscribe = undefined;
        finished = false;
        button.setDisabled(true);
        statusEl.textContent = strings.buttonBlock.starting;

        let context: TaskRequest["context"];
        if (config.context === "hosting" && ctx.sourcePath) {
          const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
          if (file instanceof TFile) {
            try {
              context = { path: file.path, text: await this.app.vault.cachedRead(file) };
            } catch (error) {
              finished = true;
              statusEl.textContent = `${strings.buttonBlock.contextFailed}: ${String(error)}`;
              button.setDisabled(false);
              return;
            }
          }
        }

        try {
          const next = this.runTask({
            prompt: config.prompt,
            title: config.title ?? config.text,
            workspace: config.workspace,
            ...(config.config ? { config: config.config } : {}),
            ...(context ? { context } : {}),
          });
          this.blockTasks.set(blockKey, next);
          attach(next);
        } catch (error) {
          finished = true;
          task = undefined;
          statusEl.textContent = `${strings.buttonBlock.failed}: ${error instanceof Error ? error.message : String(error)}`;
          button.setDisabled(false);
        }
      })();
    });

    component.register(() => {
      unsubscribe?.();
      unsubscribe = undefined;
    });
    if (task) attach(task);
    else render();
  }

  private renderButtonBlockError(el: HTMLElement, message: string): void {
    el.createDiv({ cls: "agent-bridge-button-block is-error", text: message });
  }

  syncTaskNotices(): void {
    for (const task of this.tasks.values()) this.syncTaskNotice(task, task.state);
  }

  private syncTaskNotice(task: AgentTask, state: TaskSnapshot): void {
    const existing = this.taskNotices.get(task.id);
    const notify = task.request.notify ?? "when-hidden";
    if (
      state.status === "waiting"
      && notify !== "none"
      && (notify === "always" || !task.isActive())
    ) {
      const signature = [
        state.pending?.kind ?? "",
        state.pending?.title ?? "",
        state.pending?.message ?? "",
      ].join("\u0000");
      if (
        existing
        && existing.containerEl.isConnected
        && this.taskNoticeSignatures.get(task.id) === signature
      ) {
        return;
      }
      existing?.hide();
      this.taskNotices.delete(task.id);

      const content = document.createElement("div");
      content.addClass("agent-bridge-task-notice");
      content.createDiv({
        cls: "agent-bridge-task-notice-title",
        text: `${task.request.title ?? strings.buttonBlock.taskFallback}: ${strings.buttonBlock.actionRequired}`,
      });
      if (state.pending?.title) {
        content.createDiv({ cls: "agent-bridge-task-notice-message", text: state.pending.title });
      }
      if (state.pending?.message) {
        content.createDiv({ cls: "agent-bridge-task-notice-message", text: state.pending.message });
      }
      let notice: Notice;
      const open = content.createEl("button", {
        cls: "agent-bridge-task-notice-button",
        text: strings.buttonBlock.openTask,
      });
      open.addEventListener("click", () => {
        notice.hide();
        this.taskNotices.delete(task.id);
        this.taskNoticeSignatures.delete(task.id);
        if (task.state.status === "waiting") void task.focus();
      });

      const fragment = document.createDocumentFragment();
      fragment.append(content);
      notice = new Notice(fragment, 0);
      this.taskNotices.set(task.id, notice);
      this.taskNoticeSignatures.set(task.id, signature);
      return;
    }

    existing?.hide();
    this.taskNotices.delete(task.id);
    this.taskNoticeSignatures.delete(task.id);

    const terminal = this.terminalNotices.take({
      taskId: task.id,
      title: task.request.title,
      status: state.status,
      failureReason: state.failureReason,
      terminalNotify: task.request.terminalNotify,
      isActive: task.isActive(),
    });
    if (terminal) new Notice(terminal.text, 8_000);
  }

  /** Absolute path of this plugin's data folder. `manifest.dir` is relative to the vault. */
  pluginDirectory(): string {
    const adapter = this.app.vault.adapter;
    const vaultRoot = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
    return join(vaultRoot, this.manifest.dir ?? "");
  }

  /** The title of the conversation in this plugin's views, for settings previews. */
  currentSessionTitle(): string | undefined {
    for (const controller of this.controllers) {
      const state = controller.current.session;
      if (state) return exportSessionName(state);
    }
    return undefined;
  }

  /** Writes the conversation as a Markdown note in the configured vault folder. */
  async exportTranscript(
    state: SessionState,
    meta: TranscriptMeta = {},
    options: { auto?: boolean } = {},
  ): Promise<string> {
    const auto = options.auto === true;
    this.settings.exportedSessions ??= {};
    const cached = this.settings.exportedSessions[state.sessionId];
    const now = new Date();
    const cachedStarted = cached?.started ? new Date(cached.started) : undefined;
    const hasCachedStarted = Boolean(cachedStarted && !Number.isNaN(cachedStarted.getTime()));
    const startedAt = hasCachedStarted && cachedStarted ? cachedStarted : now;

    const context = {
      date: now,
      session: exportSessionName(state),
      moment: (value: Date): MomentLike => (moment as unknown as (input: Date) => MomentLike)(value),
    };
    const destination = resolveExportDestination(this.settings.exportFolder, this.settings.exportFilename, context);
    if (destination.errors.length > 0) throw new Error(destination.errors.join(" "));

    const linkBase = cached?.path ?? destination.path;
    const normalizeLinks = (text: string) =>
      replaceWikiLinks(text, (target) => {
        const file = this.app.metadataCache.getFirstLinkpathDest(target, linkBase);
        return file ? noteLinkPath(file.path) : null;
      });
    const vaultRoot = this.resolveVaultRoot();
    const resolvePath = (reportedPath: string): { kind: "note" | "other"; linkPath?: string } => {
      if (!vaultRoot) return { kind: "other" };
      const candidate = resolveVaultPathCandidate(reportedPath, vaultRoot, state.cwd);
      if (!candidate) return { kind: "other" };
      try {
        const stats = lstatSync(candidate.absolutePath);
        if (stats.isSymbolicLink() || !stats.isFile()) return { kind: "other" };
      } catch {
        return { kind: "other" };
      }
      const file = this.app.vault.getAbstractFileByPath(candidate.vaultPath);
      if (!(file instanceof TFile)) return { kind: "other" };
      if (file.extension.toLowerCase() !== "md") return { kind: "other" };
      return { kind: "note", linkPath: noteLinkPath(file.path) };
    };
    const markdown = sessionToMarkdown(state, {
      ...meta,
      startedAt,
      exportedAt: now,
      normalizeLinks,
      resolvePath,
    });

    let path: string;
    if (cached) {
      // One note per session: both manual and automatic exports update it.
      path = cached.path;
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, markdown);
      } else {
        await this.ensureVaultFolder(folderOf(path));
        await this.app.vault.create(path, markdown);
      }
    } else {
      await this.ensureVaultFolder(destination.folder);
      path = destination.path;
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (auto) {
        if (existing instanceof TFile) await this.app.vault.modify(existing, markdown);
        else await this.app.vault.create(path, markdown);
      } else {
        for (let suffix = 2; this.app.vault.getAbstractFileByPath(path); suffix += 1) {
          path = withNumericSuffix(destination.path, suffix);
        }
        await this.app.vault.create(path, markdown);
      }
    }

    this.settings.exportedSessions[state.sessionId] = {
      path,
      folder: cached?.folder ?? this.settings.exportFolder,
      filename: cached?.filename ?? this.settings.exportFilename,
      started: hasCachedStarted ? cached?.started : startedAt.toISOString(),
    };
    const keys = Object.keys(this.settings.exportedSessions);
    for (const key of keys.slice(0, Math.max(0, keys.length - 200))) delete this.settings.exportedSessions[key];
    if (state.usage) this.storeSessionUsage(state.sessionId, state.usage);
    await this.saveData(this.settings);
    return path;
  }

  private rememberLastSession(sessionId: string, cwd: string): void {
    if (this.settings.lastSession?.id === sessionId && this.settings.lastSession.cwd === cwd) return;
    this.settings.lastSession = { id: sessionId, cwd };
    void this.saveData(this.settings);
  }

  /** Keeps accumulated token usage across reconnects and plugin reloads. */
  private rememberSessionUsage(controller: ChatController): void {
    const state = controller.current.session;
    if (!state?.usage) return;
    this.storeSessionUsage(state.sessionId, state.usage);
    void this.saveData(this.settings);
  }

  private storeSessionUsage(sessionId: string, usage: SessionUsage): void {
    this.settings.sessionUsage ??= {};
    this.settings.sessionUsage[sessionId] = usage;
    const keys = Object.keys(this.settings.sessionUsage);
    for (const key of keys.slice(0, Math.max(0, keys.length - 200))) delete this.settings.sessionUsage[key];
  }

  /** Auto-exports after a turn, updating one note per session. */
  async autoExportTranscript(controller: ChatController): Promise<void> {
    if (!this.settings.exportAuto) return;
    const state = controller.current.session;
    if (!state) return;
    if (this.autoExporting) {
      this.autoExportQueue.add(controller);
      return;
    }
    this.autoExporting = true;
    try {
      await this.exportTranscript(
        state,
        { agentName: controller.current.agent?.name, agentVersion: controller.current.agent?.version },
        { auto: true },
      );
    } catch (error) {
      new Notice(`${strings.export.failed} ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.autoExporting = false;
      const [next] = this.autoExportQueue;
      if (next) {
        this.autoExportQueue.delete(next);
        void this.autoExportTranscript(next);
      }
    }
  }

  private async ensureVaultFolder(path: string): Promise<void> {
    if (!path) return;
    let current = "";
    for (const part of path.split("/")) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        // A concurrent creation is fine; anything else (for example a file
        // occupying the path) will fail the subsequent create.
        if (!this.app.vault.getAbstractFileByPath(current)) throw error;
      }
    }
  }

  private resolveVaultRoot(): string | undefined {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? resolve(adapter.getBasePath()) : undefined;
  }

  /** The folder the agent works in: the vault root or the configured folder template. */
  resolveWorkspaceDir(): string {
    const vaultRoot = this.resolveVaultRoot();
    if (this.settings.workspaceMode === "vault") {
      if (!vaultRoot) throw new Error(strings.notices.vaultPath);
      return vaultRoot;
    }
    const directory = resolveWorkspaceFolder(this.settings.workspaceDir, this.app.vault.getName());
    try {
      mkdirSync(directory, { recursive: true });
    } catch (error) {
      console.error(`Agent Bridge: could not create the working directory ${directory}`, error);
    }
    return directory;
  }

  private withActiveView(checking: boolean, action: (view: AgentBridgeChatView) => void): boolean {
    const view = this.app.workspace.getActiveViewOfType(AgentBridgeChatView);
    if (!view) return false;
    if (!checking) action(view);
    return true;
  }

  private async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as
      | (Partial<AgentBridgeSettings> & { useVaultAsWorkspace?: boolean })
      | null;
    const migrated = migrateWorkspaceSettings(data);
    const rest = { ...(data ?? {}) } as Partial<AgentBridgeSettings> & { useVaultAsWorkspace?: boolean };
    delete rest.useVaultAsWorkspace;
    this.settings = {
      ...DEFAULT_SETTINGS,
      exportedSessions: {},
      ...rest,
      workspaceMode: migrated.workspaceMode,
      workspaceDir: migrated.workspaceDir,
    };
  }

  private async openDiagnostics(): Promise<void> {
    await this.diagnostic.open();
    this.diagnostic.write({ event: "load", version: this.manifest.version });
  }
}
