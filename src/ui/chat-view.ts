import { join } from "node:path";
import {
  Component,
  FileSystemAdapter,
  ItemView,
  MarkdownRenderer,
  Notice,
  Platform,
  TFile,
  normalizePath,
  prepareFuzzySearch,
  setIcon,
  setTooltip,
  type WorkspaceLeaf,
} from "obsidian";
import { isForegroundActive, type ChatController, type ChatSnapshot, type PendingInput } from "../chat/controller";
import type { SessionState } from "../session/state";
import { isTaskLockedConfig } from "../tasks/task";
import { ConfigPicker, type ConfigPickerSection } from "./config-picker";
import {
  collaborationChoices,
  configCurrentDisplayName,
  configCurrentName,
  configDisplayLabel,
  configSection,
  groupSessionConfig,
  isDangerousPermission,
} from "./session-config";
import type AgentBridgePlugin from "../main";
import {
  type ContentBlock,
  forkCursorBefore,
  skillEntriesOf,
  skillLabel,
  slashCommandsOf,
  type SessionConfigOption,
  type SessionEntity,
  type SlashCommand,
} from "../session/state";
import {
  MAX_IMAGES,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  imageMimeTypeFromName,
  isSupportedImageMimeType,
  prepareImage,
  type PreparedImage,
} from "../attachments/image";
import { copyText } from "./clipboard";
import {
  activityTimeline,
  disclosureKeys,
  type ActivityNode,
  type ActivityRow,
  type CallActivityRow,
  type FileActivityRow,
  type FilesActivityRow,
  type ReasoningActivityRow,
} from "./activity-presentation";
import { DisclosureState } from "./disclosure-state";
import { renderDiffBlock } from "./diff";
import { turnMarkdown } from "./transcript";
import { toolCallPresentation, toolStatusLabel } from "./tool-presentation";
import { backgroundWorkRows, subagentStatusLabel } from "./background-presentation";
import { ConfirmModal, SessionHistoryModal } from "./modals";
import { collectElicitationAnswers } from "./elicitation";
import {
  adjustScrollForAnchorChange,
  estimateElicitationFieldHeight,
  packElicitationSteps,
  resolveTranscriptScroll,
} from "./elicitation-layout";
import type { ElicitationFormRequest, ElicitationProperty, ElicitationResponse } from "../acp/connection";
import { extractImageTargets, extractWikiLinks, isInsideCode, type ImageTarget } from "../wiki/links";
import { vaultResourceUri } from "../workspace";
import { strings } from "../i18n";
import { displayTextOf } from "./message-text";

export const VIEW_TYPE_AGENT_BRIDGE = "agent-bridge-chat";

interface ImageAttachment {
  id: string;
  label: string;
  path: string;
  mimeType: string;
  data: string;
  encodedBytes: number;
  width: number;
  height: number;
}

/** Plain-text facts about the operation being approved, such as the exact command. */
function permissionDetails(subject: unknown): { label: string; value: string }[] {
  const info = subject as { type?: string; command?: string; cwd?: string; toolCall?: { rawInput?: unknown } } | null | undefined;
  if (!info) return [];
  const source: unknown = info.type === "command" ? { command: info.command, cwd: info.cwd } : info.toolCall?.rawInput;
  if (typeof source !== "object" || source === null) return [];
  return Object.entries(source as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0)
    .map(([label, value]) => ({ label, value }));
}

function inputStateLabel(input: PendingInput): string {
  switch (input.state) {
    case "queued":
      return strings.input.queued;
    case "sending":
      return strings.input.sending;
    case "failed":
      return strings.input.failed;
    case "unconfirmed":
      return strings.input.unconfirmed;
    case "accepted":
      if (input.via === "steer") {
        switch (input.steerOutcome) {
          case "injected":
            return strings.input.agentReceived;
          case "startedNewTurn":
            return strings.input.startedNewTurn;
          case "promptRequired":
            return strings.input.noRunningTurn;
          case "failed":
            return strings.input.failed;
          default:
            return strings.input.accepted;
        }
      }
      return strings.input.accepted;
    default:
      return strings.input.accepted;
  }
}

/**
 * The chat view. It renders a `ChatSnapshot` and forwards user actions to its
 * `ChatController`; all protocol and state logic lives outside this class.
 */
export class AgentBridgeChatView extends ItemView {
  private controller?: ChatController;
  private unsubscribe?: () => void;
  private taskId?: string;
  private taskTitle?: string;
  private frame = 0;
  private timer = 0;
  private pendingSnapshot?: ChatSnapshot;
  private readonly timelineEls = new Map<string, HTMLElement>();
  private readonly entityComponents = new WeakMap<HTMLElement, Component>();
  private readonly rowElCache = new WeakMap<HTMLElement, Map<string, HTMLElement>>();
  private readonly disclosures = new DisclosureState();
  private markdownSettled = false;
  private permissionKey?: number;
  private elicitationKey?: number;
  private elicitationCount = 1;
  private elicitationRequest?: ElicitationFormRequest;
  private elicitationValues = new Map<string, unknown>();
  private elicitationFields: string[] = [];
  private elicitationSteps: string[][] = [];
  private elicitationStep = 0;
  private elicitationReview = false;
  private elicitationCollapsed = false;
  private elicitationError?: string;
  private elicitationDirty = true;
  private dockObserver?: ResizeObserver;
  private dockHeight = 0;
  private lastScrollTop = 0;
  private lastScrollHeight = 0;
  private lastClientHeight = 0;
  private inputsSignature = "";
  private commandMenuSignature = "";
  private commandMenuIndex = 0;
  private commandMenuMode: "command" | "skill" | "wiki" = "command";
  private visibleCommands: SlashCommand[] = [];
  private visibleWikiFiles: TFile[] = [];
  private skillTrigger?: { start: number };
  private selectedSkills: SlashCommand[] = [];
  private lastSessionId?: string;
  private commandsSignature = "";
  private images: ImageAttachment[] = [];
  private stickToBottom = true;
  private markdownPending = 0;
  private markdownAnchor?: { el: HTMLElement; top: number; scrollTop: number };

  private rootEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private statusTextEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private interactionDockEl!: HTMLElement;
  private elicitationEl!: HTMLElement;
  private previousEl!: HTMLElement;
  private previousSignature = "";
  private backgroundEl!: HTMLElement;
  private backgroundSignature = "";
  private subagentsEl!: HTMLElement;
  private subagentsSignature = "";
  private readonly openSubagents = new Set<string>();
  private scrollerEl!: HTMLElement;
  private timelineEl!: HTMLElement;
  private permissionEl!: HTMLElement;
  private inputsEl!: HTMLElement;
  private attachmentEl!: HTMLElement;
  private skillEl!: HTMLElement;
  private configEl!: HTMLElement;
  private configSignature = "";
  private readonly configPicker = new ConfigPicker();
  private imageInputEl!: HTMLInputElement;
  private commandMenuEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private sendButton!: HTMLButtonElement;
  private queueButton!: HTMLButtonElement;
  private stopButton!: HTMLButtonElement;
  private newButton!: HTMLButtonElement;
  private historyButton!: HTMLButtonElement;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: AgentBridgePlugin,
  ) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_AGENT_BRIDGE;
  }

  override getDisplayText(): string {
    return this.taskTitle ?? this.controller?.current.session?.title ?? strings.viewTitle;
  }

  override getIcon(): string {
    return "messages-square";
  }

  override async onOpen(): Promise<void> {
    this.buildDom();

    const taskId = this.plugin.claimTaskForLeaf(this.leaf);
    const task = taskId ? this.plugin.tasks.get(taskId) : undefined;
    if (task) {
      this.taskId = task.id;
      this.taskTitle = task.request.title ?? task.request.prompt.trim().split(/\r?\n/)[0]?.slice(0, 80) ?? strings.viewTitle;
      this.newButton.style.display = "none";
      this.historyButton.style.display = "none";
      this.controller = task.controller;
      this.unsubscribe = task.controller.subscribe((snapshot) => this.scheduleRender(snapshot));
      task.attachView(this.leaf);
      if (!task.isStarted) await task.start();
      return;
    }

    const controller = this.plugin.createChatController();
    this.controller = controller;
    this.unsubscribe = controller.subscribe((snapshot) => this.scheduleRender(snapshot));
    await controller.start();
  }

  override async onClose(): Promise<void> {
    this.configPicker.close();
    if (this.frame) this.contentEl.win.cancelAnimationFrame(this.frame);
    if (this.timer) this.contentEl.win.clearTimeout(this.timer);
    this.frame = 0;
    this.timer = 0;
    this.unsubscribe?.();
    const task = this.taskId ? this.plugin.tasks.get(this.taskId) : undefined;
    if (this.taskId) this.plugin.detachTaskLeaf(this.taskId, this.leaf);
    task?.detachView(this.leaf);
    if (task?.request.presentation === "on-demand") {
      this.plugin.syncTaskNotices();
    } else {
      task?.viewClosed();
      this.controller?.dispose();
    }
    this.controller = undefined;
  }

  /** Called by plugin commands operating on the active view. */
  newSession(): Promise<void> {
    if (this.taskId) return Promise.resolve();
    return this.controller?.newSession() ?? Promise.resolve();
  }

  cancel(): Promise<void> {
    return this.controller?.cancel() ?? Promise.resolve();
  }

  /** Tries to restore the conversation after the connection was lost. */
  reconnect(): Promise<void> {
    return this.controller?.reconnect() ?? Promise.resolve();
  }

  /** Writes the current conversation to the configured vault folder. */
  async exportTranscript(): Promise<void> {
    const controller = this.controller;
    const state = controller?.current.session;
    if (!controller || !state) {
      new Notice(strings.export.empty);
      return;
    }
    try {
      const path = await this.plugin.exportTranscript(state, {
        agentName: controller.current.agent?.name,
        agentVersion: controller.current.agent?.version,
      });
      new Notice(strings.export.done(path));
    } catch (error) {
      new Notice(`${strings.export.failed} ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Shows the agent's session history and opens a chosen session. */
  openHistory(): void {
    if (this.taskId) return;
    const controller = this.controller;
    if (!controller) return;
    new SessionHistoryModal(this.app, {
      cwd: controller.cwd,
      currentSessionId: () => controller.current.session?.sessionId,
      running: () => isForegroundActive(controller.current.session),
      canFork: controller.current.supportsFork,
      canDelete: controller.current.supportsDelete,
      list: (params) => controller.listSessions(params),
      choose: (session) => controller.restoreSession(session.sessionId, session.cwd),
      delete: (session) => controller.deleteSession(session.sessionId),
      fork: (session) => controller.forkSession({ sessionId: session.sessionId, cwd: session.cwd }),
      failureDetail: () => controller.current.detail ?? strings.history.failed,
    }).open();
  }

  /** Copies the conversation up to the user message that owns `cursorId`. */
  private forkAt(cursorId: string): void {
    const controller = this.controller;
    const session = controller?.current.session;
    if (!controller || !session) return;
    const fork = async (): Promise<void> => {
      const forked = await controller.forkSession({
        sessionId: session.sessionId,
        cwd: session.cwd ?? controller.cwd,
        cursorId,
      });
      new Notice(forked ? strings.history.forked : strings.history.forkFailed);
    };
    if (!isForegroundActive(session)) {
      void fork();
      return;
    }
    new ConfirmModal(
      this.app,
      {
        title: strings.history.forkTitle,
        message: `${strings.history.forkMessage}\n\n${strings.history.forkRunning}`,
        confirmLabel: strings.history.fork,
        cancelLabel: strings.history.cancel,
      },
      (confirmed) => {
        if (confirmed) void fork();
      },
    ).open();
  }

  private buildDom(): void {
    const root = this.contentEl;
    root.empty();
    this.rootEl = root.createDiv({ cls: "agent-bridge" });

    const toolbar = this.rootEl.createDiv({ cls: "agent-bridge-toolbar" });
    this.statusEl = toolbar.createSpan({ cls: "agent-bridge-status" });
    this.statusTextEl = this.statusEl.createSpan({ cls: "agent-bridge-status-text" });
    toolbar.createSpan({ cls: "agent-bridge-toolbar-spacer" });
    this.stopButton = toolbar.createEl("button", { cls: "clickable-icon agent-bridge-toolbar-button", attr: { "aria-label": strings.action.stop } });
    setIcon(this.stopButton, "square");
    this.stopButton.addEventListener("click", () => void this.cancel());
    const exportButton = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.export.button } });
    setIcon(exportButton, "download");
    setTooltip(exportButton, strings.export.button);
    exportButton.addEventListener("click", () => void this.exportTranscript());
    this.historyButton = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.history.heading } });
    setIcon(this.historyButton, "history");
    this.historyButton.addEventListener("click", () => this.openHistory());
    this.newButton = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.action.newSession } });
    setIcon(this.newButton, "rotate-cw");
    this.newButton.addEventListener("click", () => void this.newSession());

    this.scrollerEl = this.rootEl.createDiv({ cls: "agent-bridge-scroller" });
    this.bannerEl = this.scrollerEl.createDiv({ cls: "agent-bridge-banners" });
    this.previousEl = this.scrollerEl.createDiv({ cls: "agent-bridge-previous-list" });
    this.timelineEl = this.scrollerEl.createDiv({ cls: "agent-bridge-timeline" });
    this.backgroundEl = this.scrollerEl.createDiv({ cls: "agent-bridge-background" });
    this.subagentsEl = this.scrollerEl.createDiv({ cls: "agent-bridge-subagents" });

    this.interactionDockEl = this.rootEl.createDiv({ cls: "agent-bridge-interaction-dock" });
    this.permissionEl = this.interactionDockEl.createDiv({ cls: "agent-bridge-permission" });
    this.elicitationEl = this.interactionDockEl.createDiv({ cls: "agent-bridge-elicitation" });
    this.inputsEl = this.rootEl.createDiv({ cls: "agent-bridge-inputs" });
    this.dockObserver = new ResizeObserver(() => this.syncDockScroll());
    this.dockObserver.observe(this.interactionDockEl);
    this.register(() => this.dockObserver?.disconnect());

    const composer = this.rootEl.createDiv({ cls: "agent-bridge-composer" });
    this.skillEl = composer.createDiv({ cls: "agent-bridge-skills" });
    this.attachmentEl = composer.createDiv({ cls: "agent-bridge-attachments" });
    this.commandMenuEl = composer.createDiv({
      cls: "agent-bridge-command-menu",
      attr: { role: "listbox", "aria-label": strings.input.commandMenu },
    });
    const row = composer.createDiv({ cls: "agent-bridge-composer-row" });
    this.inputEl = row.createEl("textarea", {
      cls: "agent-bridge-input",
      attr: { rows: "1", placeholder: strings.input.placeholder, "aria-label": strings.input.placeholder },
    });
    const attachImage = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.input.attachImage } });
    setIcon(attachImage, "paperclip");
    setTooltip(attachImage, strings.input.attachImage);
    this.imageInputEl = row.createEl("input", {
      cls: "agent-bridge-file-input",
      attr: {
        type: "file",
        accept: "image/png,image/jpeg,image/gif,image/webp",
        multiple: "true",
      },
    });
    this.queueButton = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.input.queue } });
    setIcon(this.queueButton, "list-plus");
    this.sendButton = row.createEl("button", { cls: "clickable-icon agent-bridge-send", attr: { "aria-label": strings.input.send } });
    setIcon(this.sendButton, "send");
    this.configEl = composer.createDiv({
      cls: "agent-bridge-config",
      attr: { role: "group", "aria-label": strings.config.heading },
    });

    this.registerDomEvent(this.inputEl, "keydown", (event) => this.onKeydown(event));
    this.registerDomEvent(this.inputEl, "input", () => this.onInput());
    this.registerDomEvent(this.inputEl, "paste", (event) => this.onPaste(event));
    this.registerDomEvent(this.inputEl, "blur", () => {
      this.contentEl.win.setTimeout(() => {
        this.skillTrigger = undefined;
        this.hideCommandMenu();
      }, 120);
    });
    this.registerDomEvent(this.scrollerEl, "scroll", () => {
      this.stickToBottom = this.scrollerEl.scrollHeight - this.scrollerEl.scrollTop - this.scrollerEl.clientHeight < 80;
      this.captureScrollState();
      if (this.markdownPending > 0) {
        this.markdownAnchor = this.stickToBottom ? undefined : this.captureVisibleAnchor();
      }
    });
    this.registerDomEvent(this.sendButton, "click", () => void this.send(false));
    this.registerDomEvent(this.queueButton, "click", () => void this.send(true));
    this.registerDomEvent(attachImage, "click", () => this.imageInputEl.click());
    this.registerDomEvent(this.imageInputEl, "change", () => {
      const files = [...(this.imageInputEl.files ?? [])];
      this.imageInputEl.value = "";
      void this.addImageFiles(files);
    });
  }

  private scheduleRender(snapshot: ChatSnapshot): void {
    this.pendingSnapshot = snapshot;
    if (this.frame || this.timer) return;
    this.frame = this.contentEl.win.requestAnimationFrame(() => this.flushRender());
    // Animation frames stop in windows that are covered or hidden; a timer keeps the view current.
    this.timer = this.contentEl.win.setTimeout(() => this.flushRender(), 120);
  }

  private flushRender(): void {
    if (this.frame) this.contentEl.win.cancelAnimationFrame(this.frame);
    if (this.timer) this.contentEl.win.clearTimeout(this.timer);
    this.frame = 0;
    this.timer = 0;
    if (this.pendingSnapshot) this.render(this.pendingSnapshot);
  }

  private render(snapshot: ChatSnapshot): void {
    this.captureScrollState();
    const sessionId = snapshot.session?.sessionId;
    if (sessionId !== this.lastSessionId) {
      this.lastSessionId = sessionId;
      this.selectedSkills = [];
      this.images = [];
      this.skillTrigger = undefined;
      this.configSignature = "";
      this.configPicker.close();
      this.hideCommandMenu();
      this.resetTimeline();
      this.renderSkills();
      this.renderImages();
    }
    if (!snapshot.skillSupported && this.selectedSkills.length > 0) {
      this.selectedSkills = [];
      this.renderSkills();
    } else if (!snapshot.skillInline && this.selectedSkills.length > 1) {
      this.selectedSkills = this.selectedSkills.slice(0, 1);
      this.renderSkills();
    }
    this.renderStatus(snapshot);
    this.renderBanners(snapshot);
    this.renderPreviousSessions(snapshot);
    this.renderTimeline(snapshot);
    this.renderBackground(snapshot);
    this.renderSubagents(snapshot);
    this.renderPermission(snapshot);
    this.renderElicitation(snapshot);
    this.renderInputs(snapshot);
    this.renderComposer(snapshot);
    this.renderConfigOptions(snapshot);
    this.updateCommandMenu();
    this.renderSkills();
    this.renderImages();
    if (this.stickToBottom) {
      this.scrollerEl.scrollTop = this.scrollerEl.scrollHeight;
      this.captureScrollState();
    }
    this.syncDockScroll();
  }

  private renderStatus(snapshot: ChatSnapshot): void {
    let text: string;
    let state: string;
    if (snapshot.phase === "error") {
      text = strings.status.disconnected;
      state = "error";
    } else if (snapshot.phase === "restoring") {
      text = strings.status.restoring;
      state = "connecting";
    } else if (snapshot.phase === "reconnecting") {
      text = strings.status.reconnecting;
      state = "connecting";
    } else if (snapshot.phase !== "ready") {
      text = strings.status.connecting;
      state = "connecting";
    } else if (snapshot.replaying) {
      text = strings.status.replaying;
      state = "running";
    } else if (!snapshot.session) {
      text = strings.status.starting;
      state = "error";
    } else {
      // Before the first state update the foreground state is unknown; show it as idle.
      state = snapshot.session.foreground === "unknown" ? "idle" : snapshot.session.foreground;
      text = state === "running"
        ? strings.status.running
        : state === "requires_action"
          ? strings.status.requiresAction
          : strings.status.idle;
    }
    const parts = [text];
    if (snapshot.agent) parts.push([snapshot.agent.name, snapshot.agent.version].filter(Boolean).join(" "));
    if (snapshot.authState === "unauthenticated") parts.push(strings.status.unauthenticated);
    const task = this.taskId ? this.plugin.tasks.get(this.taskId) : undefined;
    if (task?.state.approval === "auto") {
      parts.push(task.state.autoApprovedCount
        ? strings.status.autoApprovalCount(task.state.autoApprovedCount)
        : strings.status.autoApproval);
    }
    const statusText = parts.join(" · ");
    this.statusTextEl.textContent = statusText;
    this.statusEl.setAttr("title", statusText);
    this.statusEl.setAttr("aria-label", statusText);
    this.statusEl.dataset.state = state;

    const active = isForegroundActive(snapshot.session);
    this.stopButton.toggleClass("is-visible", Boolean(active));
  }

  private renderBanners(snapshot: ChatSnapshot): void {
    const messages: {
      text: string;
      cls: string;
      key: string;
      actions?: { label: string; run: () => void; primary?: boolean }[];
    }[] = [];
    if (snapshot.phase === "error" && snapshot.detail) {
      const status = snapshot.autoReconnectPending
        ? ` ${strings.reconnect.autoPending(snapshot.reconnectAttempt)}`
        : snapshot.autoReconnectExhausted
          ? ` ${strings.reconnect.autoExhausted}`
          : "";
      messages.push({
        text: `${snapshot.detail}${status}`,
        cls: "is-error",
        key: "error",
        actions: snapshot.session
          ? [
              { label: strings.action.reconnect, run: () => void this.controller?.reconnect({ manual: true }), primary: true },
              ...(snapshot.autoReconnectPending
                ? [{ label: strings.reconnect.stopAuto, run: () => this.controller?.cancelAutoReconnect() }]
                : []),
            ]
          : undefined,
      });
    } else if (snapshot.detail) {
      messages.push({ text: snapshot.detail, cls: "is-warning", key: "detail" });
      if (snapshot.detail.toLowerCase().includes("authentication required")) {
        messages.push({ text: strings.notice.authRequired, cls: "is-warning", key: "auth-hint" });
      }
    }
    if (snapshot.inputs.some((input) => input.state === "unconfirmed")) {
      messages.push({
        text: strings.reconnect.unconfirmed,
        cls: "is-warning",
        key: "unconfirmed",
        actions: [
          { label: strings.reconnect.resend, run: () => void this.controller?.retryUnconfirmedPrompts(), primary: true },
          { label: strings.reconnect.discard, run: () => this.controller?.discardUnconfirmedPrompts() },
        ],
      });
    }
    const session = snapshot.session;
    if (snapshot.replaying) {
      messages.push({ text: strings.status.replaying, cls: "is-muted", key: "replaying" });
    }
    if (session?.foreground === "idle" && session.stopReason === "cancelled") {
      messages.push({ text: strings.status.stopped, cls: "is-muted", key: `stopped-${session.rev}` });
    }
    if (session?.foreground === "idle" && session.stopReason === "error" && session.error) {
      messages.push({ text: session.error.message, cls: "is-error", key: `stop-${session.rev}` });
    }
    for (const notice of session?.notices.slice(-2) ?? []) {
      if (notice.severity === "error" || notice.severity === "warning") {
        messages.push({
          text: notice.description ? `${notice.title} — ${notice.description}` : notice.title,
          cls: notice.severity === "error" ? "is-error" : "is-warning",
          key: `notice-${notice.seq}`,
        });
      }
    }
    const signature = messages.map((message) => message.key).join("|");
    if (signature === this.bannerEl.dataset.signature) return;
    this.bannerEl.dataset.signature = signature;
    this.bannerEl.empty();
    for (const message of messages) {
      const banner = this.bannerEl.createDiv({ cls: `agent-bridge-banner ${message.cls}` });
      banner.createSpan({ cls: "agent-bridge-banner-text", text: message.text });
      for (const action of message.actions ?? []) {
        const button = banner.createEl("button", { cls: "agent-bridge-button", text: action.label });
        if (action.primary) button.addClass("mod-cta");
        button.addEventListener("click", action.run);
      }
    }
  }

  private renderPreviousSessions(snapshot: ChatSnapshot): void {
    const signature = snapshot.previousSessions.map((session) => session.sessionId).join("|");
    if (signature === this.previousSignature) return;
    this.previousSignature = signature;
    this.previousEl.empty();
    for (const session of snapshot.previousSessions) {
      const details = this.previousEl.createEl("details", { cls: "agent-bridge-previous" });
      details.createEl("summary", { text: strings.reconnect.lostCount(session.entities.length) });
      const body = details.createDiv({ cls: "agent-bridge-previous-body" });
      for (const entity of session.entities) {
        if (entity.kind !== "message" || (entity.type !== "user_message" && entity.type !== "agent_message")) continue;
        const row = body.createDiv({ cls: entity.type === "user_message" ? "agent-bridge-previous-user" : "agent-bridge-previous-agent" });
        row.textContent = displayTextOf(entity.content);
      }
    }
  }

  private renderBackground(snapshot: ChatSnapshot): void {
    const rows = backgroundWorkRows(snapshot.session, snapshot.subagents);
    const signature = rows
      .map((row) => [
        row.key,
        row.kind,
        row.label,
        row.status ?? "",
        row.activity ?? "",
        row.cancel ? `${row.cancel.kind}:${row.cancel.id}` : "",
      ].join("\u001f"))
      .join("\u001e");
    if (signature === this.backgroundSignature) return;
    this.backgroundSignature = signature;
    this.backgroundEl.empty();
    if (rows.length === 0) return;

    this.backgroundEl.createDiv({ cls: "agent-bridge-background-heading", text: strings.background.heading });
    for (const row of rows) {
      const rowEl = this.backgroundEl.createDiv({
        cls: "agent-bridge-background-row",
        attr: { "data-kind": row.type },
      });
      rowEl.createSpan({ cls: "agent-bridge-background-kind", text: row.kind });
      rowEl.createSpan({ cls: "agent-bridge-background-label", text: row.label });
      if (row.activity) rowEl.createSpan({ cls: "agent-bridge-background-activity", text: row.activity });
      if (row.status) rowEl.createSpan({ cls: "agent-bridge-background-status", text: row.status });
      if (row.cancel) {
        const target = row.cancel;
        const cancel = rowEl.createEl("button", {
          cls: "agent-bridge-background-cancel",
          text: strings.background.cancel,
          attr: { type: "button", "aria-label": strings.background.cancelLabel(row.label) },
        });
        cancel.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          const controller = this.controller;
          if (!controller) return;
          if (target.kind === "terminal") void controller.cancelBackgroundTerminal(target.id);
          else if (target.kind === "tool_call") void controller.cancelBackgroundToolCall(target.id);
          else void controller.cancelSubagent(target.id);
        });
      }
    }
  }

  private renderSubagents(snapshot: ChatSnapshot): void {
    const present = new Set(snapshot.subagents.map((subagent) => subagent.sessionId));
    for (const sessionId of this.openSubagents) {
      if (!present.has(sessionId)) this.openSubagents.delete(sessionId);
    }
    const signature = snapshot.subagents
      .map((subagent) => `${subagent.sessionId}:${subagent.foreground}:${subagent.stopReason ?? ""}:${subagent.title}:${subagent.canCancel}:${subagent.session.rev}`)
      .join("|");
    if (signature === this.subagentsSignature) return;
    this.subagentsSignature = signature;
    this.subagentsEl.empty();
    if (snapshot.subagents.length === 0) return;

    this.subagentsEl.createDiv({ cls: "agent-bridge-subagents-heading", text: strings.subagents.heading(snapshot.subagents.length) });
    for (const subagent of snapshot.subagents) {
      const details = this.subagentsEl.createEl("details", { cls: "agent-bridge-subagent", attr: { "data-state": subagent.foreground } });
      details.open = this.openSubagents.has(subagent.sessionId);
      details.addEventListener("toggle", () => {
        if (details.open) this.openSubagents.add(subagent.sessionId);
        else this.openSubagents.delete(subagent.sessionId);
      });

      const summary = details.createEl("summary", { cls: "agent-bridge-subagent-summary" });
      if (subagent.description) summary.setAttr("title", subagent.description);
      const status = summary.createSpan({ cls: "agent-bridge-subagent-status" });
      status.createSpan({ cls: "agent-bridge-subagent-dot" });
      status.createSpan({ text: subagentStatusLabel(subagent) });
      summary.createSpan({ cls: "agent-bridge-subagent-title", text: subagent.title });
      if (subagent.currentActivity) summary.createSpan({ cls: "agent-bridge-subagent-activity", text: subagent.currentActivity });
      if (subagent.canCancel && (subagent.foreground === "running" || subagent.foreground === "requires_action")) {
        const stop = summary.createEl("button", { cls: "agent-bridge-button agent-bridge-subagent-stop", text: strings.subagents.stop });
        stop.addEventListener("click", (event) => {
          // Do not toggle the transcript when stopping the child.
          event.preventDefault();
          event.stopPropagation();
          void this.controller?.cancelSubagent(subagent.sessionId);
        });
      }

      const body = details.createDiv({ cls: "agent-bridge-subagent-body" });
      for (const entity of subagent.session.entities.slice(-40)) {
        if (entity.kind === "message") {
          if (entity.type === "agent_thought") continue;
          const text = displayTextOf(entity.content);
          // A message whose content has not arrived yet adds an empty row; skip it.
          if (!text.trim()) continue;
          const row = body.createDiv({ cls: `agent-bridge-subagent-line is-${entity.type}` });
          const speaker = entity.type === "user_message"
            ? strings.subagents.instruction
            : entity.type === "agent_message"
              ? strings.subagents.reply
              : strings.subagents.message;
          row.createSpan({ cls: "agent-bridge-subagent-speaker", text: speaker });
          row.createSpan({ cls: "agent-bridge-subagent-text", text });
        } else if (entity.kind === "tool_call") {
          const row = body.createDiv({ cls: "agent-bridge-subagent-line is-tool" });
          row.createSpan({ cls: "agent-bridge-subagent-speaker", text: toolStatusLabel(entity.status) });
          row.createSpan({ cls: "agent-bridge-subagent-text", text: entity.title?.trim() || strings.tool.fallbackTitle });
        }
      }
      if (body.childElementCount === 0) body.createDiv({ cls: "agent-bridge-subagent-line", text: strings.subagents.empty });
    }
  }

  private resetTimeline(): void {
    for (const el of this.timelineEls.values()) {
      this.entityComponents.get(el)?.unload();
      el.remove();
    }
    this.timelineEls.clear();
    this.timelineEl.empty();
    this.disclosures.clear();
    this.markdownSettled = false;
  }

  private renderTimeline(snapshot: ChatSnapshot): void {
    const session = snapshot.session;
    const nodes = activityTimeline(session);
    const keepKeys = new Set(nodes.map((node) => node.key));
    for (const [key, el] of this.timelineEls) {
      if (keepKeys.has(key)) continue;
      this.entityComponents.get(el)?.unload();
      el.remove();
      this.timelineEls.delete(key);
    }
    this.disclosures.retain(disclosureKeys(nodes));
    const commandsSignature = (session?.commands ?? []).map((command) => `${command.type}:${command.name}`).join("|");
    const commandsChanged = commandsSignature !== this.commandsSignature;
    this.commandsSignature = commandsSignature;
    const settled = !session || session.foreground === "idle";
    const renderMarkdown = settled && !this.markdownSettled;
    const hasMarkdown = (session?.entities ?? []).some((entity) =>
      entity.kind === "message" && (entity.type === "agent_message" || entity.type === "session_message"),
    );
    const anchor = !this.stickToBottom ? this.captureVisibleAnchor() : undefined;
    if (renderMarkdown) {
      this.markdownAnchor = hasMarkdown && !this.stickToBottom ? anchor : undefined;
    }
    let previous: HTMLElement | null = null;
    for (const node of nodes) {
      let el = this.timelineEls.get(node.key);
      if (!el) {
        el = node.kind === "activity"
          ? this.createDisclosureShell(
              this.timelineEl,
              "agent-bridge-activity",
              node.key,
              "agent-bridge-activity-body",
            )
          : this.timelineEl.createDiv();
        this.timelineEls.set(node.key, el);
      }
      // Keep the timeline in first-seen order without moving unchanged elements.
      if (previous ? el.previousElementSibling !== previous : this.timelineEl.firstElementChild !== el) {
        if (previous) previous.after(el);
        else this.timelineEl.prepend(el);
      }
      if (node.kind === "entity") {
        const entity = node.entity;
        const needsMarkdown = renderMarkdown && entity.kind === "message" && (entity.type === "agent_message" || entity.type === "session_message");
        const forkable = this.forkCursorFor(snapshot, entity) !== undefined;
        const commandRefresh = commandsChanged && entity.kind === "message" && entity.type === "user_message";
        if (el.dataset.rev !== String(entity.rev) || needsMarkdown || el.dataset.forkable !== String(forkable) || commandRefresh) {
          this.renderEntity(el, entity, snapshot);
          el.dataset.rev = String(entity.rev);
          el.dataset.forkable = String(forkable);
        }
      } else {
        this.renderActivityNode(el, node, snapshot);
      }
      previous = el;
    }
    if (!this.markdownAnchor && anchor && anchor.el.isConnected && !this.stickToBottom) {
      this.restoreVisibleAnchor(anchor);
    }
    this.markdownSettled = settled;
  }

  private restoreVisibleAnchor(anchor: { el: HTMLElement; top: number; scrollTop: number }): void {
    if (!anchor.el.isConnected) return;
    const viewport = this.scrollerEl.getBoundingClientRect();
    const nextTop = anchor.el.getBoundingClientRect().top - viewport.top;
    const maxScrollTop = Math.max(0, this.scrollerEl.scrollHeight - this.scrollerEl.clientHeight);
    const nextScrollTop = adjustScrollForAnchorChange({
      scrollTop: anchor.scrollTop,
      previousAnchorTop: anchor.top,
      nextAnchorTop: nextTop,
      maxScrollTop,
    });
    if (nextScrollTop === this.scrollerEl.scrollTop) return;
    this.scrollerEl.scrollTop = nextScrollTop;
    this.captureScrollState();
  }

  private createDisclosureShell(
    parent: HTMLElement,
    cls: string,
    key: string,
    bodyClass: string,
  ): HTMLElement {
    const details = parent.createEl("details", { cls });
    this.bindDisclosure(details, key);
    const summary = details.createEl("summary", { cls: "agent-bridge-activity-summary" });
    summary.createSpan({ cls: "agent-bridge-activity-icon", attr: { "aria-hidden": "true" } });
    summary.createSpan({ cls: "agent-bridge-activity-label" });
    summary.createSpan({ cls: "agent-bridge-activity-status" });
    summary.createSpan({ cls: "agent-bridge-activity-running agent-bridge-visually-hidden" });
    details.createDiv({ cls: bodyClass });
    return details;
  }

  private bindDisclosure(details: HTMLElement, key: string): void {
    details.dataset.disclosureKey = key;
    (details as HTMLDetailsElement).open = this.disclosures.isOpen(key);
    details.addEventListener("toggle", () => {
      this.disclosures.set(key, (details as HTMLDetailsElement).open);
    });
  }

  private summaryParts(details: HTMLElement): {
    summary: HTMLElement;
    icon: HTMLElement;
    label: HTMLElement;
    status: HTMLElement;
    running: HTMLElement;
  } {
    const summary = details.firstElementChild as HTMLElement;
    return {
      summary,
      icon: summary.querySelector<HTMLElement>(".agent-bridge-activity-icon")!,
      label: summary.querySelector<HTMLElement>(".agent-bridge-activity-label")!,
      status: summary.querySelector<HTMLElement>(".agent-bridge-activity-status")!,
      running: summary.querySelector<HTMLElement>(".agent-bridge-activity-running")!,
    };
  }

  private setSummaryIcon(icon: HTMLElement, name: string): void {
    if (icon.dataset.icon === name) return;
    icon.dataset.icon = name;
    icon.empty();
    setIcon(icon, name);
  }

  private updateSummary(
    details: HTMLElement,
    options: { icon: string; label: string; status?: string; running?: boolean; accessibleLabel?: string },
  ): void {
    const { summary, icon, label, status, running } = this.summaryParts(details);
    this.setSummaryIcon(icon, options.icon);
    label.textContent = options.label;
    label.setAttr("title", options.label);
    status.textContent = options.status ?? "";
    running.textContent = options.running ? strings.activity.running : "";
    details.dataset.running = options.running ? "true" : "false";
    const accessible = options.accessibleLabel
      ?? [options.label, options.status, options.running ? strings.activity.running : ""]
        .filter((part): part is string => Boolean(part))
        .join(" · ");
    summary.setAttr("aria-label", accessible);
  }

  private renderActivityNode(el: HTMLElement, node: ActivityNode, snapshot: ChatSnapshot): void {
    const singleThought = node.thoughtsOnly && node.rows.length === 1 && node.rows[0]?.kind === "reasoning";
    this.updateSummary(el, {
      icon: node.summary.running ? "loader" : singleThought ? "sparkles" : "list",
      label: node.summary.label,
      running: node.summary.running,
      accessibleLabel: node.summary.accessibleLabel,
    });
    el.dataset.thoughtsOnly = String(node.thoughtsOnly);
    const body = el.querySelector<HTMLElement>(".agent-bridge-activity-body")!;
    if (singleThought) {
      const row = node.rows[0] as ReasoningActivityRow;
      if (body.dataset.mode !== "thoughts") {
        body.empty();
        body.dataset.mode = "thoughts";
        this.rowElCache.delete(body);
      }
      const signature = row.entities
        .map((entity) => `${entity.id}:${entity.rev}:${displayTextOf(entity.content)}`)
        .join("\u001f");
      if (body.dataset.signature === signature) return;
      body.empty();
      for (const entity of row.entities) {
        body.createDiv({
          cls: "agent-bridge-thought-text agent-bridge-activity-thought-text",
          text: displayTextOf(entity.content),
        });
      }
      body.dataset.signature = signature;
      return;
    }
    if (body.dataset.mode !== "group") {
      body.empty();
      body.dataset.mode = "group";
      this.rowElCache.delete(body);
    }
    this.renderActivityRows(body, node.rows, snapshot);
  }

  private renderActivityRows(container: HTMLElement, rows: ActivityRow[], snapshot: ChatSnapshot): void {
    let cache = this.rowElCache.get(container);
    if (!cache) {
      cache = new Map();
      this.rowElCache.set(container, cache);
    }
    const keepKeys = new Set(rows.map((row) => row.key));
    for (const [key, el] of cache) {
      if (keepKeys.has(key)) continue;
      el.remove();
      cache.delete(key);
    }
    let previous: HTMLElement | null = null;
    for (const row of rows) {
      let el = cache.get(row.key);
      if (!el) {
        if (row.kind === "reasoning") {
          el = this.createDisclosureShell(
            container,
            "agent-bridge-activity-row agent-bridge-reasoning",
            row.key,
            "agent-bridge-activity-row-body agent-bridge-reasoning-body",
          );
        } else if (row.kind === "files") {
          el = this.createDisclosureShell(
            container,
            "agent-bridge-activity-row agent-bridge-activity-files",
            row.key,
            "agent-bridge-activity-row-body agent-bridge-activity-files-body",
          );
          const body = el.querySelector<HTMLElement>(".agent-bridge-activity-files-body")!;
          body.createDiv({ cls: "agent-bridge-activity-file-list" });
          body.createDiv({ cls: "agent-bridge-activity-combined" });
        } else {
          el = this.createDisclosureShell(
            container,
            "agent-bridge-activity-row agent-bridge-activity-call",
            row.key,
            "agent-bridge-activity-row-body agent-bridge-activity-call-body",
          );
        }
        cache.set(row.key, el);
      }
      if (previous ? el.previousElementSibling !== previous : container.firstElementChild !== el) {
        if (previous) previous.after(el);
        else container.prepend(el);
      }
      if (row.kind === "reasoning") this.renderReasoningRow(el, row);
      else if (row.kind === "files") this.renderFilesRow(el, row);
      else this.renderCallRow(el, row, snapshot);
      previous = el;
    }
  }

  private renderReasoningRow(el: HTMLElement, row: ReasoningActivityRow): void {
    this.updateSummary(el, { icon: "sparkles", label: row.label });
    const body = el.querySelector<HTMLElement>(".agent-bridge-reasoning-body")!;
    const signature = row.entities
      .map((entity) => `${entity.id}:${entity.rev}:${displayTextOf(entity.content)}`)
      .join("\u001f");
    if (body.dataset.signature === signature) return;
    body.empty();
    for (const entity of row.entities) {
      body.createDiv({ cls: "agent-bridge-thought-text", text: displayTextOf(entity.content) });
    }
    body.dataset.signature = signature;
  }

  private renderFilesRow(el: HTMLElement, row: FilesActivityRow): void {
    this.updateSummary(el, { icon: "file-text", label: strings.activity.files(row.files.length) });
    const list = el.querySelector<HTMLElement>(".agent-bridge-activity-file-list")!;
    let cache = this.rowElCache.get(list);
    if (!cache) {
      cache = new Map();
      this.rowElCache.set(list, cache);
    }
    const keepKeys = new Set(row.files.map((file) => file.key));
    for (const [key, child] of cache) {
      if (keepKeys.has(key)) continue;
      child.remove();
      cache.delete(key);
    }
    let previous: HTMLElement | null = null;
    for (const file of row.files) {
      let fileEl = cache.get(file.key);
      if (!fileEl) {
        fileEl = this.createDisclosureShell(
          list,
          "agent-bridge-activity-row agent-bridge-activity-file",
          file.key,
          "agent-bridge-activity-row-body agent-bridge-activity-file-body",
        );
        cache.set(file.key, fileEl);
      }
      if (previous ? fileEl.previousElementSibling !== previous : list.firstElementChild !== fileEl) {
        if (previous) previous.after(fileEl);
        else list.prepend(fileEl);
      }
      this.renderFileRow(fileEl, file);
      previous = fileEl;
    }
    const combined = el.querySelector<HTMLElement>(".agent-bridge-activity-combined")!;
    this.renderCombinedDiffs(combined, row.combinedDiffs);
  }

  private renderFileRow(el: HTMLElement, file: FileActivityRow): void {
    this.updateSummary(el, { icon: "file-text", label: file.label });
    el.dataset.operation = file.rawOperation ?? "";
    const body = el.querySelector<HTMLElement>(".agent-bridge-activity-file-body")!;
    const signature = file.diffs
      .map((block) => JSON.stringify({ changes: block.changes ?? [], patch: block.patch?.text ?? "" }))
      .join("\u001e");
    if (body.dataset.signature === signature) return;
    body.dataset.signature = signature;
    body.empty();
    if (file.diffs.length === 0) {
      body.createDiv({ cls: "agent-bridge-activity-empty", text: strings.activity.noDetails });
      return;
    }
    for (const block of file.diffs) renderDiffBlock(body, block);
  }

  private renderCombinedDiffs(container: HTMLElement, blocks: FilesActivityRow["combinedDiffs"]): void {
    const signature = blocks
      .map((block) => JSON.stringify({ changes: block.changes ?? [], patch: block.patch?.text ?? "" }))
      .join("\u001e");
    if (container.dataset.signature === signature) return;
    container.dataset.signature = signature;
    container.empty();
    if (blocks.length === 0) return;
    container.createDiv({ cls: "agent-bridge-activity-section-label", text: strings.activity.combinedDiffLabel });
    for (const block of blocks) renderDiffBlock(container, block);
  }

  private renderCallRow(el: HTMLElement, row: CallActivityRow, snapshot: ChatSnapshot): void {
    const presentation = toolCallPresentation(row.entity, snapshot.session?.terminals);
    el.dataset.category = row.category;
    el.dataset.status = presentation.status;
    const label = row.category === "command"
      ? row.command ?? strings.activity.commandFallback
      : row.title;
    this.updateSummary(el, {
      icon: presentation.icon,
      label,
      status: presentation.statusLabel,
    });
    const body = el.querySelector<HTMLElement>(".agent-bridge-activity-call-body")!;
    const signature = JSON.stringify({
      category: row.category,
      command: row.category === "command" ? row.command : "",
      output: presentation.output,
      failure: presentation.failure ?? "",
      terminals: presentation.terminals,
      diffs: presentation.diffs,
    });
    if (body.dataset.signature === signature) return;
    body.dataset.signature = signature;
    body.empty();
    let hasContent = false;
    if (row.category === "command" && row.command) {
      hasContent = true;
      body.createDiv({ cls: "agent-bridge-activity-section-label", text: strings.activity.commandFallback });
      body.createDiv({ cls: "agent-bridge-activity-command", text: row.command });
    }
    if (presentation.output) {
      hasContent = true;
      body.createDiv({ cls: "agent-bridge-activity-section-label", text: strings.tool.outputLabel });
      body.createDiv({ cls: "agent-bridge-activity-output", text: presentation.output });
    }
    for (const terminal of presentation.terminals) {
      hasContent = true;
      body.createDiv({ cls: "agent-bridge-activity-section-label", text: strings.tool.terminalLabel });
      const block = body.createDiv({ cls: "agent-bridge-activity-terminal" });
      block.textContent = terminal.output || terminal.command || strings.tool.noOutput;
      if (terminal.exitStatus) {
        block.textContent += `\n${strings.tool.exitStatus}: ${JSON.stringify(terminal.exitStatus)}`;
      }
    }
    for (const diff of presentation.diffs) {
      hasContent = true;
      renderDiffBlock(body, diff);
    }
    if (presentation.failure) {
      hasContent = true;
      body.createDiv({ cls: "agent-bridge-activity-section-label", text: strings.tool.errorLabel });
      body.createDiv({
        cls: "agent-bridge-activity-output agent-bridge-activity-error",
        text: presentation.failure,
      });
    }
    if (!hasContent) {
      body.createDiv({ cls: "agent-bridge-activity-empty", text: strings.activity.noDetails });
    }
  }

  private renderEntity(el: HTMLElement, entity: SessionEntity, snapshot: ChatSnapshot): void {
    this.entityComponents.get(el)?.unload();
    el.empty();
    el.className = "agent-bridge-entity";

    if (entity.kind !== "message") return;
    el.addClass(`agent-bridge-entity-${entity.type.replace(/_/g, "-")}`);
    const text = displayTextOf(entity.content);
    if (entity.type === "agent_thought") {
      const details = el.createEl("details", { cls: "agent-bridge-thought" });
      details.createEl("summary", { text: strings.thought });
      details.createDiv({ cls: "agent-bridge-thought-text" }).textContent = text;
      return;
    }
    const body = el.createDiv({ cls: "agent-bridge-message-body" });
    if (entity.type === "user_message") {
      body.addClass("agent-bridge-plain");
      this.renderUserContent(body, entity, snapshot);
    } else if (entity.type === "agent_message" && snapshot.session?.foreground === "idle") {
      // Rendered by Obsidian, which sanitizes the agent's Markdown.
      const component = new Component();
      component.load();
      this.entityComponents.set(el, component);
      this.markdownPending += 1;
      void MarkdownRenderer.render(this.app, text, body, "", component)
        .then(() => this.addCodeCopyButtons(body))
        .catch(() => undefined)
        .finally(() => this.afterMarkdownRender());
    } else {
      body.addClass("agent-bridge-plain");
      body.textContent = text;
    }
    if (entity.type === "agent_message" && text.trim()) {
      const actions = el.createDiv({ cls: "agent-bridge-message-actions is-agent" });
      const copy = actions.createEl("button", { cls: "agent-bridge-action-icon", attr: { "aria-label": strings.copy.message } });
      setIcon(copy, "copy");
      setTooltip(copy, strings.copy.message);
      copy.addEventListener("click", () => void this.copyWithNotice(text, strings.copy.messageDone));
    }
    if (entity.type === "user_message") {
      const actions = el.createDiv({ cls: "agent-bridge-message-actions" });
      const copy = actions.createEl("button", { cls: "agent-bridge-action-icon", attr: { "aria-label": strings.copy.turn } });
      setIcon(copy, "copy");
      setTooltip(copy, strings.copy.turn);
      copy.addEventListener("click", () => this.copyTurn(entity.id));
      const cursorId = this.forkCursorFor(snapshot, entity);
      if (cursorId) {
        const fork = actions.createEl("button", { cls: "agent-bridge-action-icon", attr: { "aria-label": strings.history.fork } });
        setIcon(fork, "git-branch");
        setTooltip(fork, strings.history.forkAtMessage);
        fork.addEventListener("click", () => this.forkAt(cursorId));
      }
    }
  }

  /** Adds a copy control to each fenced code block that does not have one yet. */
  private addCodeCopyButtons(container: HTMLElement): void {
    for (const pre of container.querySelectorAll("pre")) {
      if (pre.querySelector("button")) continue;
      const code = pre.querySelector("code");
      if (!code) continue;
      const button = pre.createEl("button", {
        cls: "agent-bridge-code-copy",
        attr: { "aria-label": strings.copy.code },
      });
      setIcon(button, "copy");
      setTooltip(button, strings.copy.code);
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        void this.copyWithNotice(code.textContent ?? "", strings.copy.codeDone);
      });
    }
  }

  private copyTurn(messageId: string): void {
    const state = this.controller?.current.session;
    if (!state) return;
    void this.copyWithNotice(turnMarkdown(state, messageId), strings.copy.turnDone);
  }

  private async copyWithNotice(text: string, done: string): Promise<void> {
    if (!text.trim()) {
      new Notice(strings.copy.empty);
      return;
    }
    new Notice((await copyText(text)) ? done : strings.copy.failed);
  }

  /**
   * The cursor a user message can fork at. The cursor of the turn that is
   * running belongs to work that is not finished, so it is withheld until idle.
   */
  private forkCursorFor(snapshot: ChatSnapshot, entity: SessionEntity): string | undefined {
    if (entity.kind !== "message" || entity.type !== "user_message") return undefined;
    if (isForegroundActive(snapshot.session) && this.isLastUserMessage(snapshot, entity.id)) return undefined;
    return forkCursorBefore(snapshot.session, entity.id)?.cursorId;
  }

  private isLastUserMessage(snapshot: ChatSnapshot, messageId: string): boolean {
    const entities = snapshot.session?.entities ?? [];
    for (let index = entities.length - 1; index >= 0; index -= 1) {
      const entity = entities[index];
      if (!entity) continue;
      if (entity.kind === "message" && entity.type === "user_message") return entity.id === messageId;
    }
    return false;
  }

  /** User messages keep commands and skills visually distinct from their text. */
  private renderUserContent(
    body: HTMLElement,
    entity: Extract<SessionEntity, { kind: "message" }>,
    snapshot: ChatSnapshot,
  ): void {
    const commands = new Map((snapshot.session?.commands ?? []).map((command) => [command.name, command]));
    let firstBlock = true;
    for (const block of entity.content) {
      if (block.type === "image" || block.type === "resource" || block.type === "resource_link") {
        firstBlock = false;
        continue;
      }
      if (block.type === "skill") {
        const name = typeof (block as unknown as { name?: unknown }).name === "string"
          ? String((block as unknown as { name: string }).name)
          : "";
        if (name) {
          const label = name.startsWith("$") ? name : `$${name}`;
          this.renderSkillToken(body, label, commands.get(name)?.description);
        }
        firstBlock = false;
        continue;
      }
      if (block.type === "text") {
        const text = block.text ?? "";
        if (firstBlock && text.startsWith("/")) {
          const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text);
          const name = match?.[1];
          const command = name ? commands.get(name) : undefined;
          if (match && name && command) {
            if (name.startsWith("$")) this.renderSkillToken(body, name, command.description);
            else this.renderCommandToken(body, `/${name}`, command.description);
            const args = match[2] ?? "";
            if (args) body.createSpan({ cls: "agent-bridge-message-text", text: ` ${args}` });
            firstBlock = false;
            continue;
          }
        }
        if (text) body.createSpan({ cls: "agent-bridge-message-text", text });
        firstBlock = false;
        continue;
      }
      const fallback = displayTextOf([block]);
      if (fallback) body.createSpan({ cls: "agent-bridge-message-text", text: fallback });
      firstBlock = false;
    }
  }

  private renderCommandToken(container: HTMLElement, label: string, description?: string): void {
    const token = container.createSpan({ cls: "agent-bridge-command-token", text: label });
    if (description) setTooltip(token, description);
  }

  private renderSkillToken(container: HTMLElement, label: string, description?: string): void {
    const token = container.createSpan({ cls: "agent-bridge-skill-token", text: label });
    if (description) setTooltip(token, description);
  }

  /**
   * The first entity visible below the top of the transcript. It is the anchor
   * used to keep the reader's place when a Markdown re-render changes heights.
   */
  private captureVisibleAnchor(): { el: HTMLElement; top: number; scrollTop: number } | undefined {
    if (!this.scrollerEl) return undefined;
    const viewport = this.scrollerEl.getBoundingClientRect();
    for (const child of Array.from(this.timelineEl.children) as HTMLElement[]) {
      const rect = child.getBoundingClientRect();
      if (rect.bottom <= viewport.top) continue;
      if (rect.top >= viewport.bottom) break;
      return { el: child, top: rect.top - viewport.top, scrollTop: this.scrollerEl.scrollTop };
    }
    return undefined;
  }

  private afterMarkdownRender(): void {
    this.markdownPending = Math.max(0, this.markdownPending - 1);
    if (this.markdownPending > 0) return;
    const anchor = this.markdownAnchor;
    this.markdownAnchor = undefined;
    if (!this.scrollerEl) return;
    if (this.stickToBottom) {
      this.scrollerEl.scrollTop = this.scrollerEl.scrollHeight;
      this.captureScrollState();
      return;
    }
    if (!anchor || !anchor.el.isConnected) {
      this.captureScrollState();
      return;
    }
    const viewport = this.scrollerEl.getBoundingClientRect();
    const nextTop = anchor.el.getBoundingClientRect().top - viewport.top;
    const maxScrollTop = Math.max(0, this.scrollerEl.scrollHeight - this.scrollerEl.clientHeight);
    this.scrollerEl.scrollTop = adjustScrollForAnchorChange({
      scrollTop: anchor.scrollTop,
      previousAnchorTop: anchor.top,
      nextAnchorTop: nextTop,
      maxScrollTop,
    });
    this.captureScrollState();
  }

  private captureScrollState(): void {
    if (!this.scrollerEl) return;
    this.lastScrollTop = this.scrollerEl.scrollTop;
    this.lastScrollHeight = this.scrollerEl.scrollHeight;
    this.lastClientHeight = this.scrollerEl.clientHeight;
  }

  private syncDockScroll(): void {
    if (!this.scrollerEl || !this.interactionDockEl) return;
    const nextHeight = this.interactionDockEl.offsetHeight;
    if (nextHeight === this.dockHeight) return;
    const nextTop = resolveTranscriptScroll({
      followBottom: this.stickToBottom,
      scrollTop: this.lastScrollTop,
      previousScrollHeight: this.lastScrollHeight,
      previousClientHeight: this.lastClientHeight,
      nextScrollHeight: this.scrollerEl.scrollHeight,
      nextClientHeight: this.scrollerEl.clientHeight,
    });
    this.dockHeight = nextHeight;
    this.scrollerEl.scrollTop = nextTop;
    this.captureScrollState();
  }

  private renderElicitation(snapshot: ChatSnapshot): void {
    const pending = snapshot.elicitation;
    const count = snapshot.elicitationCount ?? (pending ? 1 : 0);
    if (!pending) {
      if (this.elicitationKey !== undefined) this.resetElicitation();
      return;
    }
    if (pending.key !== this.elicitationKey || count !== this.elicitationCount) {
      this.startElicitation(pending.request, pending.key, count);
      return;
    }
    this.elicitationCount = count;
    if (this.elicitationDirty) this.drawElicitation();
  }

  private startElicitation(request: ElicitationFormRequest, key: number, count: number): void {
    this.elicitationKey = key;
    this.elicitationCount = count;
    this.elicitationRequest = request;
    this.elicitationFields = Object.keys(request.properties);
    this.elicitationValues = new Map();
    for (const name of this.elicitationFields) {
      const property = request.properties[name] as ElicitationProperty;
      const choices = this.choiceValues(property);
      if (property.type === "boolean") {
        this.elicitationValues.set(name, Boolean(property.default));
      } else if (choices && this.isMulti(property)) {
        this.elicitationValues.set(name, Array.isArray(property.default) ? property.default : []);
      } else if (choices) {
        this.elicitationValues.set(name, property.default === undefined ? "" : String(property.default));
      } else {
        this.elicitationValues.set(name, property.default === undefined ? "" : String(property.default));
      }
    }
    this.elicitationStep = 0;
    this.elicitationReview = false;
    this.elicitationCollapsed = false;
    this.elicitationError = undefined;
    this.elicitationDirty = true;
    this.planElicitation();
  }

  private resetElicitation(): void {
    this.elicitationEl.empty();
    this.elicitationEl.removeClass("is-visible");
    this.elicitationKey = undefined;
    this.elicitationRequest = undefined;
    this.elicitationValues.clear();
    this.elicitationFields = [];
    this.elicitationSteps = [];
    this.elicitationStep = 0;
    this.elicitationReview = false;
    this.elicitationCollapsed = false;
    this.elicitationError = undefined;
    this.elicitationDirty = true;
  }

  private planElicitation(): void {
    const request = this.elicitationRequest;
    if (!request) return;
    const heights = new Map<string, number>();
    let total = 0;
    for (const name of this.elicitationFields) {
      const property = request.properties[name] as ElicitationProperty;
      const height = estimateElicitationFieldHeight(property) + 8;
      heights.set(name, height);
      total += height;
    }
    const viewport = this.contentEl.win.innerHeight || 800;
    const target = viewport * 0.28;
    const max = viewport * 0.5;
    this.elicitationSteps = total <= max
      ? [this.elicitationFields]
      : packElicitationSteps(this.elicitationFields, (name) => heights.get(name) ?? 0, target);
    if (this.elicitationSteps.length === 0) this.elicitationSteps = [[]];
    this.elicitationStep = 0;
    this.elicitationReview = false;
    this.elicitationDirty = true;
    this.drawElicitation();
  }

  private drawElicitation(): void {
    const request = this.elicitationRequest;
    if (!request) return;
    this.elicitationEl.empty();
    this.elicitationEl.addClass("is-visible");
    const card = this.elicitationEl.createDiv({ cls: "agent-bridge-elicitation-card" });
    const header = card.createDiv({ cls: "agent-bridge-elicitation-header" });
    header.createSpan({ cls: "agent-bridge-elicitation-title", text: strings.elicitation.heading });
    const meta: string[] = [];
    if (this.elicitationCount > 1) meta.push(`1 / ${this.elicitationCount}`);
    if (this.elicitationSteps.length > 1) {
      meta.push(this.elicitationReview ? strings.elicitation.review : strings.elicitation.step(this.elicitationStep + 1, this.elicitationSteps.length));
    }
    if (meta.length > 0) header.createSpan({ cls: "agent-bridge-elicitation-progress", text: meta.join(" · ") });
    const toggle = header.createEl("button", {
      cls: "agent-bridge-elicitation-toggle",
      text: this.elicitationCollapsed ? strings.elicitation.open : strings.elicitation.collapse,
    });
    toggle.addEventListener("click", () => {
      this.elicitationCollapsed = !this.elicitationCollapsed;
      this.elicitationDirty = true;
      this.drawElicitation();
      this.syncDockScroll();
    });

    if (this.elicitationCollapsed) {
      const current = this.currentStepFields()[0];
      if (current) {
        card.createDiv({
          cls: "agent-bridge-elicitation-collapsed",
          text: `${this.fieldLabel(current)} · ${strings.elicitation.answered(this.answeredCount())}`,
        });
      }
      return;
    }

    if (request.message) {
      card.createDiv({ cls: "agent-bridge-elicitation-message", text: request.message });
    }
    if (this.elicitationError) {
      card.createDiv({ cls: "agent-bridge-elicitation-error", text: this.elicitationError });
    }

    const body = card.createDiv({ cls: "agent-bridge-elicitation-body" });
    if (this.elicitationReview) {
      const summary = body.createDiv({ cls: "agent-bridge-elicitation-summary" });
      for (const name of this.elicitationFields) {
        const row = summary.createDiv({ cls: "agent-bridge-elicitation-summary-row" });
        row.createSpan({ cls: "agent-bridge-elicitation-summary-label", text: this.fieldLabel(name) });
        row.createSpan({ cls: "agent-bridge-elicitation-summary-value", text: this.fieldValueLabel(name) });
      }
    } else {
      for (const name of this.currentStepFields()) {
        const property = request.properties[name] as ElicitationProperty;
        this.createElicitationField(body, name, property);
      }
    }

    const footer = card.createDiv({ cls: "agent-bridge-elicitation-actions" });
    if (this.elicitationReview) {
      this.addElicitationButton(footer, strings.elicitation.back, () => {
        this.elicitationReview = false;
        this.elicitationError = undefined;
        this.elicitationDirty = true;
        this.drawElicitation();
        this.syncDockScroll();
      });
      this.addElicitationButton(footer, strings.elicitation.submit, () => this.submitElicitation(), true);
    } else if (this.elicitationSteps.length > 1) {
      if (this.elicitationStep > 0) {
        this.addElicitationButton(footer, strings.elicitation.back, () => {
          this.elicitationStep -= 1;
          this.elicitationError = undefined;
          this.elicitationDirty = true;
          this.drawElicitation();
          this.syncDockScroll();
        });
      }
      this.addElicitationButton(
        footer,
        this.elicitationStep >= this.elicitationSteps.length - 1 ? strings.elicitation.review : strings.elicitation.next,
        () => this.nextElicitationStep(),
        true,
      );
    } else {
      this.addElicitationButton(footer, strings.elicitation.submit, () => this.submitElicitation(), true);
    }
    this.addElicitationButton(footer, strings.elicitation.decline, () => this.finishElicitation({ action: "decline" }));
    this.addElicitationButton(footer, strings.elicitation.cancel, () => this.finishElicitation({ action: "cancel" }));
    this.elicitationDirty = false;
  }

  private addElicitationButton(
    container: HTMLElement,
    label: string,
    action: () => void,
    primary = false,
  ): void {
    const button = container.createEl("button", {
      cls: `agent-bridge-button${primary ? " mod-cta" : ""}`,
      text: label,
    });
    button.addEventListener("click", action);
  }

  private currentStepFields(): string[] {
    return this.elicitationSteps[this.elicitationStep] ?? [];
  }

  private nextElicitationStep(): void {
    const missing = this.missingFields(this.currentStepFields());
    if (missing.length > 0) {
      this.elicitationError = strings.elicitation.required(missing.join("、"));
      this.elicitationDirty = true;
      this.drawElicitation();
      this.syncDockScroll();
      return;
    }
    if (this.elicitationStep >= this.elicitationSteps.length - 1) {
      this.elicitationReview = true;
    } else {
      this.elicitationStep += 1;
    }
    this.elicitationError = undefined;
    this.elicitationDirty = true;
    this.drawElicitation();
    this.syncDockScroll();
  }

  private submitElicitation(): void {
    const request = this.elicitationRequest;
    if (!request) return;
    const { content, missing } = collectElicitationAnswers(request, this.elicitationValues);
    if (missing.length > 0) {
      const missingFields = this.elicitationFields.filter((name) => missing.includes(this.fieldLabel(name)));
      const field = missingFields[0];
      const index = field ? this.elicitationSteps.findIndex((step) => step.includes(field)) : -1;
      if (index >= 0) this.elicitationStep = index;
      this.elicitationReview = false;
      this.elicitationError = strings.elicitation.required(missing.join("、"));
      this.elicitationDirty = true;
      this.drawElicitation();
      this.syncDockScroll();
      return;
    }
    this.finishElicitation({ action: "accept", content });
  }

  private finishElicitation(response: ElicitationResponse): void {
    this.controller?.answerElicitation(response);
    this.resetElicitation();
  }

  private missingFields(fields: string[]): string[] {
    const request = this.elicitationRequest;
    if (!request) return [];
    const { missing } = collectElicitationAnswers(request, this.elicitationValues);
    return fields
      .filter((name) => missing.includes(this.fieldLabel(name)))
      .map((name) => this.fieldLabel(name));
  }

  private answeredCount(): number {
    const request = this.elicitationRequest;
    if (!request) return 0;
    return this.elicitationFields.filter((name) => {
      const value = this.elicitationValues.get(name);
      return value !== "" && value !== undefined && value !== null && (!Array.isArray(value) || value.length > 0);
    }).length;
  }

  private fieldLabel(name: string): string {
    const property = this.elicitationRequest?.properties[name] as ElicitationProperty | undefined;
    return property?.title?.trim() || name;
  }

  private fieldValueLabel(name: string): string {
    const value = this.elicitationValues.get(name);
    if (Array.isArray(value)) return value.length ? value.join(", ") : strings.elicitation.unanswered;
    if (typeof value === "boolean") return value ? strings.elicitation.yes : strings.elicitation.no;
    return value === undefined || value === "" ? strings.elicitation.unanswered : String(value);
  }

  private choiceValues(property: ElicitationProperty): { value: unknown; label: string }[] | null {
    const choices = [...(property.anyOf ?? []), ...(property.oneOf ?? [])].filter((option) => option.const !== undefined);
    const fromEnum = (property.enum ?? []).map((value) => ({ value, label: String(value) }));
    if (choices.length > 0) {
      return choices.map((option) => ({ value: option.const, label: option.title ?? String(option.const) }));
    }
    return fromEnum.length > 0 ? fromEnum : null;
  }

  private isMulti(property: ElicitationProperty): boolean {
    return property.type !== "string" && this.choiceValues(property) !== null;
  }

  private createElicitationField(container: HTMLElement, name: string, property: ElicitationProperty): HTMLElement {
    const field = container.createDiv({ cls: "agent-bridge-elicitation-field" });
    const label = field.createDiv({ cls: "agent-bridge-elicitation-label" });
    label.createSpan({ text: property.title?.trim() || name });
    if (this.elicitationRequest?.required.includes(name)) label.createSpan({ cls: "agent-bridge-required", text: " *" });
    const choices = this.choiceValues(property);

    if (property.type === "boolean") {
      const input = field.createEl("input", { type: "checkbox" });
      input.checked = Boolean(this.elicitationValues.get(name));
      input.addEventListener("change", () => this.elicitationValues.set(name, input.checked));
    } else if (choices && this.isMulti(property)) {
      const group = field.createDiv({ cls: "agent-bridge-elicitation-options" });
      const selected = new Set((this.elicitationValues.get(name) as unknown[]) ?? []);
      for (const choice of choices) {
        const row = group.createDiv({ cls: "agent-bridge-elicitation-option" });
        const input = row.createEl("input", { type: "checkbox" });
        input.checked = selected.has(choice.value);
        input.addEventListener("change", () => {
          if (input.checked) selected.add(choice.value);
          else selected.delete(choice.value);
          this.elicitationValues.set(name, [...selected]);
        });
        row.createSpan({ text: choice.label });
      }
    } else if (choices) {
      const select = field.createEl("select", { cls: "dropdown" });
      select.createEl("option", { value: "", text: strings.elicitation.selectPlaceholder });
      for (const choice of choices) {
        select.createEl("option", { value: String(choice.value), text: choice.label });
      }
      select.value = String(this.elicitationValues.get(name) ?? "");
      select.addEventListener("change", () => this.elicitationValues.set(name, select.value));
    } else {
      const input = field.createEl("input", {
        type: property.type === "number" || property.type === "integer" ? "number" : "text",
      });
      input.value = String(this.elicitationValues.get(name) ?? "");
      input.addEventListener("input", () => this.elicitationValues.set(name, input.value));
    }
    return field;
  }

  private renderPermission(snapshot: ChatSnapshot): void {
    const pending = snapshot.permission;
    this.permissionEl.toggleClass("is-visible", Boolean(pending));
    if (!pending) {
      this.permissionEl.empty();
      this.permissionKey = undefined;
      return;
    }
    if (pending.key === this.permissionKey) return;
    this.permissionKey = pending.key;
    this.permissionEl.empty();

    const card = this.permissionEl.createDiv({ cls: "agent-bridge-permission-card" });
    card.createDiv({ cls: "agent-bridge-permission-heading", text: strings.permission.heading });
    card.createDiv({ cls: "agent-bridge-permission-title" }).textContent = pending.request.title;
    if (pending.request.description) {
      const description = card.createDiv({ cls: "agent-bridge-permission-description" });
      const component = new Component();
      component.load();
      this.entityComponents.set(card, component);
      void MarkdownRenderer.render(this.app, pending.request.description, description, "", component);
    }
    const details = permissionDetails(pending.request.subject);
    if (details.length > 0) {
      const list = card.createDiv({ cls: "agent-bridge-permission-details" });
      for (const detail of details) {
        const row = list.createDiv({ cls: "agent-bridge-permission-row" });
        row.createSpan({ cls: "agent-bridge-permission-label", text: detail.label });
        row.createEl("code", { cls: "agent-bridge-permission-value", text: detail.value });
      }
    }
    const actions = card.createDiv({ cls: "agent-bridge-permission-actions" });
    actions.createEl("button", { cls: "agent-bridge-button", text: strings.permission.cancel }).addEventListener("click", () => this.controller?.answerPermission(null));
    // Agent-authored option names are shown as given; allow options get the primary style.
    for (const option of [...pending.request.options].reverse()) {
      const button = actions.createEl("button", { cls: "agent-bridge-button", text: option.name });
      if (option.kind.startsWith("allow")) button.addClass("mod-cta");
      button.addEventListener("click", () => this.controller?.answerPermission(option.optionId));
    }
  }

  private renderInputs(snapshot: ChatSnapshot): void {
    const active = isForegroundActive(snapshot.session);
    const visible = snapshot.inputs.filter((input) => {
      if (input.via === "steer" && input.steerMessageId) return false;
      return input.state !== "accepted" || active;
    });
    const signature = visible.map((input) => `${input.localId}:${input.state}:${input.via}:${input.steerOutcome ?? ""}:${input.error ?? ""}`).join("|");
    if (signature === this.inputsSignature) return;
    this.inputsSignature = signature;
    this.inputsEl.empty();
    if (visible.length > 0) {
      this.inputsEl.createDiv({
        cls: "agent-bridge-inputs-heading",
        text: strings.input.unreflected(visible.length),
      });
    }
    for (const input of visible) {
      const chip = this.inputsEl.createDiv({ cls: "agent-bridge-chip", attr: { "data-state": input.state } });
      chip.createSpan({ cls: "agent-bridge-chip-label", text: input.label });
      chip.createSpan({ cls: "agent-bridge-chip-state", text: inputStateLabel(input) });
      if (input.error) setTooltip(chip, input.error);
      else if (input.state === "accepted" && input.via !== "steer" && active) {
        setTooltip(chip, strings.input.receivedTooltip);
      }
      if (input.state === "queued") {
        const remove = chip.createEl("button", { cls: "agent-bridge-chip-remove", attr: { "aria-label": strings.input.removeQueued } });
        setIcon(remove, "x");
        remove.addEventListener("click", () => this.controller?.removeQueued(input.localId));
      }
    }
  }

  private renderComposer(snapshot: ChatSnapshot): void {
    const active = isForegroundActive(snapshot.session);
    this.sendButton.toggleClass("is-visible", !active);
    this.queueButton.toggleClass("is-visible", active);
    const ready = snapshot.phase === "ready" && Boolean(snapshot.session);
    const configBusy = snapshot.configPending !== undefined;
    this.sendButton.disabled = !ready || configBusy;
    this.queueButton.disabled = !ready || configBusy;
    this.inputEl.disabled = !ready && snapshot.phase !== "connecting";
  }

  private renderConfigOptions(snapshot: ChatSnapshot): void {
    const session = snapshot.session;
    const options = (session?.configOptions ?? []).filter(
      (option) => option.type === "boolean" || (option.type === "select" && option.options.length > 0),
    );
    const signature = JSON.stringify({
      sessionId: session?.sessionId ?? "",
      phase: snapshot.phase,
      replaying: snapshot.replaying,
      pending: snapshot.configPending ?? "",
      options: options.map((option) => ({
        configId: option.configId,
        name: option.name,
        description: option.description,
        category: option.category,
        type: option.type,
        currentValue: option.currentValue,
        options: option.options,
      })),
    });
    if (signature === this.configSignature) return;
    this.configSignature = signature;
    this.configEl.empty();
    this.configEl.toggleClass("is-visible", options.length > 0);
    if (options.length === 0) return;

    const disabled = snapshot.phase !== "ready" || snapshot.replaying || snapshot.configPending !== undefined;
    const groups = groupSessionConfig(options);
    this.renderModelReasoningControls(groups, disabled, snapshot.configPending);
    this.renderPermissionControl(groups.permission, disabled, snapshot.configPending);
    this.renderCollaborationControl(groups.collaboration, disabled, snapshot.configPending);
    for (const option of groups.others) {
      const pending = snapshot.configPending === option.configId;
      const locked = Boolean(this.taskId) && isTaskLockedConfig(option);
      if (option.type === "boolean") {
        const item = this.configEl.createEl("label", { cls: "agent-bridge-config-item" });
        item.toggleClass("is-pending", pending);
        item.toggleClass("is-locked", locked);
        if (option.description || locked) {
          setTooltip(item, [option.description, locked ? strings.buttonBlock.taskLockedConfig : undefined].filter(Boolean).join("\n\n"));
        }
        const input = item.createEl("input", { type: "checkbox" });
        input.checked = option.currentValue === true;
        input.disabled = disabled || locked;
        item.createSpan({ cls: "agent-bridge-config-label", text: option.name });
        input.addEventListener("change", () => {
          void this.changeConfigOption(option, input.checked);
        });
        continue;
      }

      const selected = this.findConfigChoice(option, String(option.currentValue));
      const description = [option.description, selected?.description].filter(Boolean).join("\n\n");
      const item = this.configEl.createDiv({ cls: "agent-bridge-config-item" });
      item.toggleClass("is-pending", pending);
      item.toggleClass("is-locked", locked);
      if (option.category) item.dataset.category = option.category;
      if (description || locked) {
        setTooltip(item, [description, locked ? strings.buttonBlock.taskLockedConfig : undefined].filter(Boolean).join("\n\n"));
      }
      item.createSpan({ cls: "agent-bridge-config-label", text: option.name });
      const select = item.createEl("select", {
        cls: "dropdown agent-bridge-config-select",
        attr: { "aria-label": option.name },
      });
      select.disabled = disabled || locked;
      let found = false;
      for (const choice of option.options) {
        if ("groupId" in choice) {
          const group = select.createEl("optgroup", { attr: { label: choice.name } });
          for (const value of choice.options) {
            const rendered = group.createEl("option", { value: value.value, text: value.name });
            if (value.description) rendered.title = value.description;
            if (value.value === option.currentValue) {
              rendered.selected = true;
              found = true;
            }
          }
          continue;
        }
        const rendered = select.createEl("option", { value: choice.value, text: choice.name });
        if (choice.description) rendered.title = choice.description;
        if (choice.value === option.currentValue) {
          rendered.selected = true;
          found = true;
        }
      }
      if (!found && typeof option.currentValue === "string") {
        select.createEl("option", { value: option.currentValue, text: option.currentValue }).selected = true;
      }
      select.addEventListener("change", () => {
        void this.changeConfigOption(option, select.value);
      });
    }
  }

  private renderModelReasoningControls(
    groups: ReturnType<typeof groupSessionConfig>,
    disabled: boolean,
    pendingId?: string,
  ): void {
    if (groups.model) this.renderConfigControl(groups.model, disabled, pendingId, true);
    if (groups.reasoning) this.renderConfigControl(groups.reasoning, disabled, pendingId, false);
  }

  private renderPermissionControl(
    option: SessionConfigOption | undefined,
    disabled: boolean,
    pendingId?: string,
  ): void {
    if (!option) return;
    if (this.taskId && isTaskLockedConfig(option)) {
      this.renderLockedControl(option);
      return;
    }
    const item = this.configEl.createDiv({ cls: "agent-bridge-config-item agent-bridge-config-permission" });
    item.toggleClass("is-pending", option.configId === pendingId);
    const label = configCurrentName(option);
    const selected = this.findConfigChoice(option, String(option.currentValue));
    const description = [option.description, selected?.description].filter(Boolean).join("\n\n");
    if (description) setTooltip(item, description);
    const button = item.createEl("button", {
      cls: "agent-bridge-config-permission-button",
      attr: {
        type: "button",
        title: `${strings.config.permissions}: ${label}`,
        "aria-label": `${strings.config.permissions}: ${label}`,
      },
    });
    button.disabled = disabled;
    const icon = button.createSpan({ cls: "agent-bridge-config-shield" });
    setIcon(icon, "shield");
    button.createSpan({ cls: "agent-bridge-config-trigger-value", text: label });
    button.createSpan({ cls: "agent-bridge-config-trigger-caret", text: "▾" });
    button.addEventListener("click", () => this.openPermissionPicker(option, button));
  }

  private openPermissionPicker(option: SessionConfigOption, anchor: HTMLElement): void {
    const section = configSection(option);
    this.configPicker.open(anchor, [{
      id: option.configId,
      title: strings.config.permissions,
      items: section.items.map((item) => ({
        ...item,
        danger: isDangerousPermission(item.value, item.label),
      })),
    }], (_section, item) => {
      void this.changeConfigOption(option, item.value);
    });
  }

  private renderCollaborationControl(
    option: SessionConfigOption | undefined,
    disabled: boolean,
    pendingId?: string,
  ): void {
    if (!option) return;
    if (this.taskId && isTaskLockedConfig(option)) {
      this.renderLockedControl(option);
      return;
    }
    const choices = collaborationChoices(option);
    const item = this.configEl.createDiv({ cls: "agent-bridge-config-item agent-bridge-config-collaboration" });
    item.toggleClass("is-pending", option.configId === pendingId);
    if (choices.length > 0 && choices.length <= 3) {
      const group = item.createDiv({
        cls: "agent-bridge-config-segments",
        attr: { role: "group", "aria-label": strings.config.buildPlan },
      });
      for (const choice of choices) {
        const button = group.createEl("button", {
          cls: "agent-bridge-config-segment",
          text: choice.label,
          attr: { type: "button", "aria-pressed": String(choice.selected) },
        });
        button.toggleClass("is-selected", choice.selected);
        button.disabled = disabled;
        button.addEventListener("click", () => {
          void this.changeConfigOption(option, choice.value);
        });
      }
      return;
    }
    const label = configCurrentName(option);
    const button = item.createEl("button", {
      cls: "agent-bridge-config-trigger-button",
      attr: { type: "button", title: label, "aria-label": `${option.name}: ${label}` },
    });
    button.disabled = disabled;
    button.createSpan({ cls: "agent-bridge-config-trigger-value", text: label });
    button.createSpan({ cls: "agent-bridge-config-trigger-caret", text: "▾" });
    button.addEventListener("click", () => this.openCollaborationPicker(option, button, choices));
  }

  private openCollaborationPicker(
    option: SessionConfigOption,
    anchor: HTMLElement,
    choices: ReturnType<typeof collaborationChoices>,
  ): void {
    this.configPicker.open(anchor, [{
      id: option.configId,
      title: strings.config.buildPlan,
      items: choices.map((choice) => ({
        value: choice.value,
        label: choice.label,
        selected: choice.selected,
        ...(choice.description ? { description: choice.description } : {}),
        ...(choice.group ? { group: choice.group } : {}),
      })),
    }], (_section, item) => {
      void this.changeConfigOption(option, item.value);
    });
  }

  private renderLockedControl(option: SessionConfigOption): void {
    const item = this.configEl.createDiv({ cls: "agent-bridge-config-item is-locked" });
    setTooltip(item, [strings.buttonBlock.taskLockedConfig, option.description].filter(Boolean).join("\n\n"));
    const lock = item.createSpan({ cls: "agent-bridge-config-lock" });
    setIcon(lock, "lock");
    item.createSpan({
      cls: "agent-bridge-config-label",
      text: configDisplayLabel(option, {
        permission: strings.config.permissions,
        collaboration: strings.config.buildPlan,
      }),
    });
    item.createSpan({ cls: "agent-bridge-config-trigger-value", text: configCurrentDisplayName(option) });
  }

  private renderConfigControl(
    option: SessionConfigOption,
    disabled: boolean,
    pendingId: string | undefined,
    searchable: boolean,
  ): void {
    const pending = option.configId === pendingId;
    const item = this.configEl.createDiv({
      cls: `agent-bridge-config-item agent-bridge-config-picker-trigger ${searchable ? "is-model" : "is-reasoning"}`,
    });
    item.toggleClass("is-pending", pending);
    const selected = this.findConfigChoice(option, String(option.currentValue));
    const description = [option.description, selected?.description].filter(Boolean).join("\n\n");
    if (description) setTooltip(item, description);
    const label = configCurrentName(option);
    const button = item.createEl("button", {
      cls: "agent-bridge-config-trigger-button",
      attr: { type: "button", title: label, "aria-label": `${option.name}: ${label}` },
    });
    button.disabled = disabled;
    button.createSpan({ cls: "agent-bridge-config-trigger-value", text: label });
    button.createSpan({ cls: "agent-bridge-config-trigger-caret", text: "▾" });
    button.addEventListener("click", () => this.openOptionPicker(option, button, searchable));
  }

  private openOptionPicker(
    option: SessionConfigOption,
    anchor: HTMLElement,
    searchable: boolean,
  ): void {
    const section = configSection(option);
    const pickerSection: ConfigPickerSection = {
      id: option.configId,
      title: section.title,
      items: section.items,
      ...(searchable
        ? {
          searchable: true,
          searchPlaceholder: strings.config.searchModels,
          emptyText: strings.config.noMatches,
        }
        : {}),
    };
    this.configPicker.open(anchor, [pickerSection], (_section, item) => {
      if (searchable) {
        void this.changeModelAndMaybeReason(option, item.value);
      } else {
        void this.changeConfigOption(option, item.value);
      }
    });
  }

  private findConfigChoice(option: SessionConfigOption, value: string) {
    for (const choice of option.options) {
      if ("groupId" in choice) {
        const match = choice.options.find((candidate) => candidate.value === value);
        if (match) return match;
      } else if (choice.value === value) {
        return choice;
      }
    }
    return undefined;
  }

  private async changeConfigOption(option: SessionConfigOption, value: string | boolean): Promise<boolean> {
    const controller = this.controller;
    if (!controller) return false;
    const result = await controller.setConfigOption(option.configId, value);
    if (result.ok) return true;
    new Notice(`${strings.config.failed}${result.error ? `: ${result.error}` : ""}`);
    this.configSignature = "";
    this.scheduleRender(controller.current);
    return false;
  }

  private async changeModelAndMaybeReason(option: SessionConfigOption, value: string): Promise<void> {
    if (!await this.changeConfigOption(option, value)) return;
    const controller = this.controller;
    if (!controller) return;
    const reasoning = groupSessionConfig(controller.current.session?.configOptions ?? []).reasoning;
    if (!reasoning) return;
    const items = configSection(reasoning).items;
    if (items.length === 0) return;
    if (items.length === 1) {
      const only = items[0];
      if (only && only.value !== String(reasoning.currentValue)) {
        await this.changeConfigOption(reasoning, only.value);
      }
      return;
    }
    const anchor = this.configEl.querySelector<HTMLElement>(
      ".agent-bridge-config-picker-trigger.is-model .agent-bridge-config-trigger-button",
    );
    if (!anchor) return;
    this.configPicker.open(anchor, [{
      id: reasoning.configId,
      title: reasoning.name,
      items,
    }], (_section, item) => {
      void this.changeConfigOption(reasoning, item.value);
    });
  }

  private renderSkills(): void {
    this.skillEl.empty();
    for (const skill of this.selectedSkills) {
      const chip = this.skillEl.createDiv({ cls: "agent-bridge-chip is-skill" });
      chip.createSpan({ cls: "agent-bridge-chip-label", text: skillLabel(skill) });
      if (skill.description) setTooltip(chip, skill.description);
      const remove = chip.createEl("button", { cls: "agent-bridge-chip-remove", attr: { "aria-label": strings.skills.remove } });
      setIcon(remove, "x");
      remove.addEventListener("click", () => {
        this.selectedSkills = this.selectedSkills.filter((candidate) => candidate.name !== skill.name);
        this.renderSkills();
      });
    }
  }

  private addSkill(skill: SlashCommand): void {
    if (!this.controller?.current.skillSupported) {
      new Notice(strings.skills.unsupported);
      return;
    }
    if (this.selectedSkills.some((candidate) => candidate.name === skill.name)) return;
    if (!this.controller.current.skillInline && this.selectedSkills.length > 0) {
      new Notice(strings.skills.singleOnly);
      return;
    }
    this.selectedSkills = [...this.selectedSkills, skill];
    this.renderSkills();
  }

  private renderImages(): void {
    this.attachmentEl.empty();
    for (const image of this.images) {
      const chip = this.attachmentEl.createDiv({ cls: "agent-bridge-chip is-image" });
      const file = this.app.vault.getAbstractFileByPath(image.path);
      if (file instanceof TFile) {
        const thumb = chip.createEl("img", { cls: "agent-bridge-image-thumb" });
        thumb.src = this.app.vault.getResourcePath(file);
        thumb.alt = image.label;
      }
      chip.createSpan({ cls: "agent-bridge-chip-label", text: image.label });
      setTooltip(chip, image.path);
      const remove = chip.createEl("button", { cls: "agent-bridge-chip-remove", attr: { "aria-label": strings.input.removeAttachment } });
      setIcon(remove, "x");
      remove.addEventListener("click", () => {
        this.images = this.images.filter((candidate) => candidate.id !== image.id);
        this.renderImages();
      });
    }
  }

  private async addImageFiles(files: File[]): Promise<void> {
    if (!this.controller?.current.imageSupported) {
      new Notice(strings.input.imagesUnsupported);
      return;
    }
    const images = files.filter((file) => {
      const mime = file.type || imageMimeTypeFromName(file.name) || "";
      return isSupportedImageMimeType(mime);
    });
    if (images.length === 0) {
      if (files.length > 0) new Notice(strings.input.imageOnly);
      return;
    }
    for (const file of images) {
      if (this.images.length >= MAX_IMAGES) {
        new Notice(strings.input.imageLimit(MAX_IMAGES));
        break;
      }
      try {
        await this.addImageFile(file);
      } catch (error) {
        new Notice(`${strings.input.imageFailed} ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async addImageFile(file: File): Promise<void> {
    const mimeType = file.type || imageMimeTypeFromName(file.name) || "";
    if (!isSupportedImageMimeType(mimeType)) throw new Error(strings.input.imageOnly);
    if (file.size > MAX_SOURCE_IMAGE_BYTES) throw new Error(strings.input.imageTooLarge);

    const existing = this.existingVaultImage(file);
    const blob = existing
      ? new Blob([await this.app.vault.readBinary(existing)], { type: mimeType })
      : file;
    const prepared = await prepareImage(blob, mimeType);
    const encodedBytes = this.images.reduce((sum, image) => sum + image.encodedBytes, 0);
    if (encodedBytes + prepared.encodedBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new Error(strings.input.imageLimitBytes);
    }

    let path: string;
    if (existing) {
      path = existing.path;
    } else {
      const filename = this.imageFileName(file, prepared.mimeType);
      path = await this.app.fileManager.getAvailablePathForAttachment(filename, this.activeSourcePath());
      await this.ensureVaultFolder(path);
      await this.app.vault.createBinary(path, await file.arrayBuffer());
    }
    if (this.images.some((image) => image.path === path)) return;

    this.images.push({
      id: `image-${Date.now()}-${this.images.length}`,
      label: existing?.basename ?? this.imageLabel(file.name, prepared.mimeType),
      path,
      mimeType: prepared.mimeType,
      data: prepared.data,
      encodedBytes: prepared.encodedBytes,
      width: prepared.width,
      height: prepared.height,
    });
    this.renderImages();
  }

  private existingVaultImage(file: File): TFile | undefined {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return undefined;
    const absolute = (file as File & { path?: string }).path;
    if (!absolute) return undefined;
    const root = adapter.getBasePath();
    const prefix = root.endsWith("/") ? root : `${root}/`;
    if (!absolute.startsWith(prefix)) return undefined;
    const relative = normalizePath(absolute.slice(prefix.length));
    const found = this.app.vault.getAbstractFileByPath(relative);
    return found instanceof TFile ? found : undefined;
  }

  private imageFileName(file: File, mimeType: string): string {
    const extension = imageMimeTypeFromName(file.name) ? "" : `.${mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1]}`;
    const name = (file.name || `Pasted image ${new Date().toISOString().replace(/[:.]/g, "-")}`)
      .split(/[\\/]/)
      .pop() ?? "image.png";
    return name.includes(".") ? name : `${name}${extension || ".png"}`;
  }

  private imageLabel(name: string, mimeType: string): string {
    return name || `image.${mimeType.split("/")[1] ?? "png"}`;
  }

  private activeSourcePath(): string {
    return this.app.workspace.getActiveFile()?.path ?? "";
  }

  private async ensureVaultFolder(filePath: string): Promise<void> {
    const parts = filePath.split("/").slice(0, -1);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        if (!this.app.vault.getAbstractFileByPath(current)) throw error;
      }
    }
  }

  private onPaste(event: ClipboardEvent): void {
    const files: File[] = [...(event.clipboardData?.files ?? [])];
    for (const item of [...(event.clipboardData?.items ?? [])]) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    const images = files.filter((file) => isSupportedImageMimeType(file.type || imageMimeTypeFromName(file.name) || ""));
    if (images.length === 0) {
      if (files.length > 0) new Notice(strings.input.imageOnly);
      return;
    }
    event.preventDefault();
    void this.addImageFiles(images);
  }

  private async send(queue: boolean): Promise<void> {
    const controller = this.controller;
    if (!controller) return;
    if (controller.current.replaying) return;
    if (controller.current.configPending) {
      new Notice(strings.config.pending);
      return;
    }
    const text = this.inputEl.value;
    const hadText = text.trim().length > 0;
    const skills = this.selectedSkills;
    const images = this.images;
    if (!hadText && skills.length === 0 && images.length === 0) return;

    this.inputEl.value = "";
    this.hideCommandMenu();
    this.skillTrigger = undefined;
    this.resizeInput();
    this.selectedSkills = [];
    this.images = [];
    this.renderSkills();
    this.renderImages();
    this.stickToBottom = true;

    const skillBlocks = skills.map((skill) => ({ type: "skill", name: skill.name } as ContentBlock));
    const afterText: ContentBlock[] = [];
    let promptText = text;
    if (images.length > 0) {
      if (controller.current.imageSupported) {
        for (const image of images) {
          afterText.push({ type: "image", mimeType: image.mimeType, data: image.data });
        }
        const links = images.map((image) => `![[${image.path}]]`).join("\n");
        promptText = [promptText.trimEnd(), links].filter(Boolean).join("\n\n");
      } else {
        new Notice(strings.input.imagesUnsupported);
      }
    }

    let references: { blocks: ContentBlock[]; warnings: string[] } = { blocks: [], warnings: [] };
    try {
      references = await this.buildNoteReferences(promptText, images);
    } catch (error) {
      references.warnings.push(strings.references.failed(error instanceof Error ? error.message : String(error)));
    }
    afterText.push(...references.blocks);
    this.notifyWarnings(references.warnings);
    if (!promptText.trim() && skillBlocks.length === 0 && afterText.length === 0) return;

    const label = hadText
      ? undefined
      : [
          ...skills.map((skill) => skillLabel(skill)),
          ...images.map((image) => image.label),
        ].join(" ");
    await controller.send(promptText, skillBlocks, { queue, ...(label ? { label } : {}), afterText });
  }

  private async buildNoteReferences(
    text: string,
    directImages: ImageAttachment[],
  ): Promise<{ blocks: ContentBlock[]; warnings: string[] }> {
    const controller = this.controller;
    const blocks: ContentBlock[] = [];
    const warnings: string[] = [];
    if (!controller) return { blocks, warnings };
    const links = extractWikiLinks(text);
    if (links.length === 0) return { blocks, warnings };
    if (!controller.current.embeddedContext) {
      warnings.push(strings.references.unsupported);
      return { blocks, warnings };
    }

    const notes = new Map<string, TFile>();
    for (const link of links) {
      if (link.subpath) {
        warnings.push(strings.references.subpath(link.raw));
        continue;
      }
      const file = this.app.metadataCache.getFirstLinkpathDest(link.target, this.activeSourcePath());
      if (!file || file.extension !== "md") {
        warnings.push(strings.references.unresolved(link.target));
        continue;
      }
      notes.set(file.path, file);
    }

    let imageCount = directImages.length;
    let imageBytes = directImages.reduce((sum, image) => sum + image.encodedBytes, 0);
    let imageLimitWarned = false;
    const seenImages = new Set(directImages.map((image) => image.path));
    for (const note of notes.values()) {
      const content = await this.app.vault.cachedRead(note);
      blocks.push({
        type: "resource",
        resource: {
          uri: vaultResourceUri(controller.vaultRoot, note.path),
          mimeType: "text/markdown",
          text: content,
        },
      });
      if (!controller.current.imageSupported) {
        if (!imageLimitWarned && extractImageTargets(content).length > 0) {
          warnings.push(strings.references.imagesUnsupported);
          imageLimitWarned = true;
        }
        continue;
      }
      for (const target of extractImageTargets(content)) {
        const imageFile = this.resolveNoteImage(target, note);
        if (!imageFile) {
          warnings.push(strings.references.imageMissing(target.target));
          continue;
        }
        if (seenImages.has(imageFile.path)) continue;
        if (imageCount >= MAX_IMAGES) {
          if (!imageLimitWarned) {
            warnings.push(strings.references.imageLimit);
            imageLimitWarned = true;
          }
          break;
        }
        try {
          const mimeType = imageMimeTypeFromName(imageFile.name) ?? "";
          if (!isSupportedImageMimeType(mimeType)) {
            warnings.push(strings.references.imageUnsupported(imageFile.name));
            continue;
          }
          const bytes = await this.app.vault.readBinary(imageFile);
          const prepared = await prepareImage(new Blob([bytes], { type: mimeType }), mimeType);
          if (imageBytes + prepared.encodedBytes > MAX_TOTAL_IMAGE_BYTES) {
            warnings.push(strings.references.imageLimit);
            imageLimitWarned = true;
            continue;
          }
          imageCount += 1;
          imageBytes += prepared.encodedBytes;
          seenImages.add(imageFile.path);
          blocks.push({
            type: "image",
            mimeType: prepared.mimeType,
            data: prepared.data,
            uri: `obsidian://vault/${encodeURI(imageFile.path)}`,
          });
        } catch (error) {
          warnings.push(strings.references.imageFailed(imageFile.name));
        }
      }
    }
    return { blocks, warnings };
  }

  private resolveNoteImage(target: ImageTarget, note: TFile): TFile | undefined {
    const direct = this.app.metadataCache.getFirstLinkpathDest(target.target, note.path);
    if (direct instanceof TFile && imageMimeTypeFromName(direct.name)) return direct;
    if (target.kind !== "markdown") return undefined;
    try {
      const decoded = decodeURIComponent(target.target.split(/[?#]/)[0] ?? "");
      const relative = normalizePath(join(note.path, "..", decoded)).replace(/^\/+/, "");
      const found = this.app.vault.getAbstractFileByPath(relative);
      return found instanceof TFile && imageMimeTypeFromName(found.name) ? found : undefined;
    } catch {
      return undefined;
    }
  }

  private notifyWarnings(warnings: string[]): void {
    const unique = [...new Set(warnings)];
    if (unique.length === 0) return;
    const shown = unique.slice(0, 3).join("\n");
    new Notice(unique.length > 3 ? strings.notice.tooManyFiles(shown, unique.length - 3) : shown);
  }

  private onInput(): void {
    this.resizeInput();
    this.updateSkillTrigger();
    this.updateCommandMenu();
  }

  private updateSkillTrigger(): void {
    const value = this.inputEl.value;
    const position = this.inputEl.selectionStart ?? value.length;
    if (this.skillTrigger) {
      const segment = value.slice(this.skillTrigger.start, position);
      if (position <= this.skillTrigger.start || position !== this.inputEl.selectionEnd || !segment.startsWith("$") || /\s/.test(segment)) {
        this.skillTrigger = undefined;
      }
      return;
    }
    if (position !== this.inputEl.selectionEnd || position === 0 || value[position - 1] !== "$") return;
    const before = position >= 2 ? value[position - 2] : "";
    if (before && !/\s/.test(before)) return;
    this.skillTrigger = { start: position - 1 };
  }

  private onKeydown(event: KeyboardEvent): void {
    // Leave composition (for example Japanese IME) alone.
    if (event.isComposing || event.keyCode === 229) return;
    const itemCount = this.commandMenuMode === "wiki" ? this.visibleWikiFiles.length : this.visibleCommands.length;
    if (this.commandMenuEl.classList.contains("is-visible") && itemCount > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        this.commandMenuIndex = (this.commandMenuIndex + delta + itemCount) % itemCount;
        this.commandMenuSignature = "";
        this.updateCommandMenu();
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        this.chooseVisible(this.commandMenuIndex);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        this.skillTrigger = undefined;
        this.hideCommandMenu();
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    const command = Platform.isMacOS ? event.metaKey : event.ctrlKey;
    void this.send(command);
  }

  private commandQuery(): string | undefined {
    if (!this.inputEl.value.startsWith("/")) return undefined;
    const match = /^\/([^\s]*)$/.exec(this.inputEl.value);
    return match ? match[1] ?? "" : undefined;
  }

  private skillQuery(): string | undefined {
    if (!this.skillTrigger) return undefined;
    const position = this.inputEl.selectionStart ?? this.inputEl.value.length;
    const segment = this.inputEl.value.slice(this.skillTrigger.start, position);
    if (!segment.startsWith("$") || /\s/.test(segment)) return undefined;
    return segment.slice(1);
  }

  private wikiQuery(): { start: number; query: string } | undefined {
    const value = this.inputEl.value;
    const position = this.inputEl.selectionStart ?? value.length;
    if (position !== this.inputEl.selectionEnd) return undefined;
    const open = value.lastIndexOf("[[", position);
    if (open < 0) return undefined;
    const close = value.indexOf("]]", open + 2);
    if (close !== -1 && close < position) return undefined;
    const query = value.slice(open + 2, position);
    if (!query && close === -1 && position !== open + 2) return undefined;
    if (/\n|\|/.test(query)) return undefined;
    if (isInsideCode(value, open)) return undefined;
    return { start: open, query };
  }

  private updateCommandMenu(): void {
    const state = this.controller?.current.session;
    const commandQuery = this.commandQuery();
    const skillQuery = this.skillQuery();
    const wiki = this.wikiQuery();
    const mode = commandQuery !== undefined
      ? "command"
      : skillQuery !== undefined
        ? "skill"
        : wiki
          ? "wiki"
          : undefined;
    if (mode === undefined || (mode !== "wiki" && !state)) {
      this.hideCommandMenu();
      return;
    }

    if (mode === "wiki" && wiki) {
      let files = this.app.vault.getMarkdownFiles();
      if (wiki.query.trim()) {
        const fuzzy = prepareFuzzySearch(wiki.query.trim());
        files = files
          .map((file) => ({ file, match: fuzzy(`${file.basename} ${file.path}`) }))
          .filter((entry): entry is { file: TFile; match: NonNullable<typeof entry.match> } => Boolean(entry.match))
          .sort((left, right) => right.match.score - left.match.score)
          .map((entry) => entry.file)
          .slice(0, 8);
      } else {
        files = files.sort((left, right) => right.stat.mtime - left.stat.mtime).slice(0, 8);
      }
      if (files.length === 0) {
        this.hideCommandMenu();
        return;
      }
      this.commandMenuMode = "wiki";
      this.visibleWikiFiles = files;
      this.visibleCommands = [];
      this.commandMenuEl.setAttr("aria-label", strings.wiki.menu);
      if (this.commandMenuIndex >= files.length) this.commandMenuIndex = 0;
      const signature = `wiki|${wiki.query}|${files.map((file) => file.path).join(",")}|${this.commandMenuIndex}`;
      if (signature === this.commandMenuSignature) return;
      this.commandMenuSignature = signature;
      this.commandMenuEl.empty();
      files.forEach((file, index) => {
        const selected = index === this.commandMenuIndex;
        const item = this.commandMenuEl.createDiv({
          cls: `agent-bridge-command-item${selected ? " is-selected" : ""}`,
          attr: { role: "option", "aria-selected": String(selected) },
        });
        const head = item.createDiv({ cls: "agent-bridge-command-head" });
        head.createSpan({ cls: "agent-bridge-command-name", text: file.basename });
        const folder = file.parent?.path;
        if (folder) head.createSpan({ cls: "agent-bridge-command-hint", text: folder });
        item.createDiv({ cls: "agent-bridge-command-description", text: file.path });
        item.addEventListener("mousedown", (event) => {
          event.preventDefault();
          this.chooseVisible(index);
        });
      });
      this.commandMenuEl.addClass("is-visible");
      return;
    }

    const query = (mode === "command" ? commandQuery : skillQuery) ?? "";
    const source = mode === "command"
      ? slashCommandsOf(state!)
      : skillEntriesOf(state!).filter((command) => command.type === "command" || this.controller?.current.skillSupported);
    const searchName = (command: SlashCommand) =>
      mode === "skill" && command.name.startsWith("$") ? command.name.slice(1) : command.name;
    const commands = source
      .filter((command) => searchName(command).toLowerCase().startsWith(query.toLowerCase()))
      .slice(0, 8);
    if (commands.length === 0) {
      this.hideCommandMenu();
      return;
    }
    this.commandMenuMode = mode;
    this.visibleCommands = commands;
    this.visibleWikiFiles = [];
    this.commandMenuEl.setAttr("aria-label", mode === "skill" ? strings.skills.menu : strings.input.commandMenu);
    if (this.commandMenuIndex >= commands.length) this.commandMenuIndex = 0;
    const signature = `${mode}|${query}|${commands.map((command) => command.name).join(",")}|${this.commandMenuIndex}`;
    if (signature === this.commandMenuSignature) return;
    this.commandMenuSignature = signature;
    this.commandMenuEl.empty();
    commands.forEach((command, index) => {
      const selected = index === this.commandMenuIndex;
      const item = this.commandMenuEl.createDiv({
        cls: `agent-bridge-command-item${selected ? " is-selected" : ""}`,
        attr: { role: "option", "aria-selected": String(selected) },
      });
      const head = item.createDiv({ cls: "agent-bridge-command-head" });
      head.createSpan({
        cls: "agent-bridge-command-name",
        text: mode === "skill" ? skillLabel(command) : `/${command.name}`,
      });
      if (command.input?.hint) {
        head.createSpan({ cls: "agent-bridge-command-hint", text: command.input.hint });
      }
      item.createDiv({ cls: "agent-bridge-command-description", text: command.description });
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        this.chooseVisible(index);
      });
    });
    this.commandMenuEl.addClass("is-visible");
  }

  private hideCommandMenu(): void {
    this.commandMenuEl.removeClass("is-visible");
    this.commandMenuEl.empty();
    this.commandMenuSignature = "";
    this.commandMenuIndex = 0;
    this.visibleCommands = [];
    this.visibleWikiFiles = [];
  }

  private chooseVisible(index: number): void {
    if (this.commandMenuMode === "wiki") {
      const file = this.visibleWikiFiles[index];
      if (file) this.chooseWiki(file);
      return;
    }
    const command = this.visibleCommands[index];
    if (!command) return;
    if (this.commandMenuMode === "skill") this.chooseSkill(command);
    else this.chooseCommand(command);
  }

  private chooseWiki(file: TFile): void {
    const trigger = this.wikiQuery();
    const value = this.inputEl.value;
    const start = trigger?.start ?? value.lastIndexOf("[[");
    if (start < 0) return;
    const position = this.inputEl.selectionStart ?? value.length;
    const linktext = this.app.metadataCache.fileToLinktext(file, this.activeSourcePath(), true);
    const close = value.slice(position, position + 2) === "]]" ? position + 2 : position;
    this.inputEl.value = `${value.slice(0, start)}[[${linktext}]]${value.slice(close)}`;
    this.hideCommandMenu();
    this.inputEl.focus();
    const cursor = start + linktext.length + 4;
    this.inputEl.setSelectionRange(cursor, cursor);
    this.resizeInput();
  }

  private chooseSkill(command: SlashCommand): void {
    if (command.type === "command") {
      this.insertSkillCommand(command);
      return;
    }
    this.addSkill(command);
    this.removeSkillTriggerText();
    this.hideCommandMenu();
    this.inputEl.focus();
  }

  private insertSkillCommand(command: SlashCommand): void {
    const start = this.skillTrigger?.start ?? 0;
    const end = this.inputEl.selectionStart ?? this.inputEl.value.length;
    const value = this.inputEl.value;
    const rest = `${value.slice(0, start)}${value.slice(end)}`.trim();
    this.skillTrigger = undefined;
    this.inputEl.value = `/${command.name}${rest ? ` ${rest}` : " "}`;
    this.hideCommandMenu();
    this.inputEl.focus();
    const position = this.inputEl.value.length;
    this.inputEl.setSelectionRange(position, position);
    this.resizeInput();
  }

  private removeSkillTriggerText(): void {
    const trigger = this.skillTrigger;
    this.skillTrigger = undefined;
    if (!trigger) return;
    const position = this.inputEl.selectionStart ?? this.inputEl.value.length;
    const value = this.inputEl.value;
    if (position > trigger.start && value.slice(trigger.start, position).startsWith("$")) {
      this.inputEl.value = value.slice(0, trigger.start) + value.slice(position);
      this.inputEl.setSelectionRange(trigger.start, trigger.start);
      this.resizeInput();
    }
  }

  private chooseCommand(command: SlashCommand): void {
    const rest = /^\/[^\s]*\s*([\s\S]*)$/.exec(this.inputEl.value)?.[1] ?? "";
    this.inputEl.value = `/${command.name} ${rest}`;
    this.skillTrigger = undefined;
    this.hideCommandMenu();
    this.inputEl.focus();
    const position = command.name.length + 2;
    this.inputEl.setSelectionRange(position, position);
    this.resizeInput();
  }

  private resizeInput(): void {
    this.inputEl.style.removeProperty("height");
    this.inputEl.style.height = `${this.inputEl.scrollHeight}px`;
  }
}

