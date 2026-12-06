import { getToolUiResourceUri } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Component, ItemView, MarkdownRenderer, Notice, Platform, TFile, setIcon, setTooltip, type WorkspaceLeaf } from "obsidian";
import { DEMO_SERVER_NAME, DEMO_TOOL_NAME } from "../apps/demo-server";
import { type AppHostHooks, type AppInstance, type AppMountRequest, mountApp } from "../apps/host";
import { uiResourceFromReadResult } from "../apps/sandbox";
import { isForegroundActive, type ChatController, type ChatSnapshot, type PendingInput } from "../chat/controller";
import type { SessionState } from "../session/state";
import type AgentBridgePlugin from "../main";
import type { AgentToolCall } from "../mcp/bridge";
import {
  type ContentBlock,
  entityKey,
  forkCursorBefore,
  skillEntriesOf,
  skillLabel,
  slashCommandsOf,
  textOf,
  type SessionEntity,
  type SlashCommand,
} from "../session/state";
import { copyText } from "./clipboard";
import { isDiffBlock, renderDiffBlock } from "./diff";
import { turnMarkdown } from "./transcript";
import { ConfirmModal, ConsentModal, type ConsentRequest, ElicitationModal, FileAttachmentModal, SessionHistoryModal } from "./modals";
import { strings } from "./strings";

export const VIEW_TYPE_AGENT_BRIDGE = "agent-bridge-chat";

interface Attachment {
  id: string;
  label: string;
  block: ContentBlock;
}

function iconForToolStatus(status: string | undefined): string {
  switch (status) {
    case "in_progress":
      return "loader";
    case "completed":
      return "check";
    case "failed":
      return "x";
    case "cancelled":
      return "minus";
    default:
      return "circle";
  }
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

function subagentStatusLabel(subagent: { foreground: string; stopReason?: string }): string {
  if (subagent.foreground === "running") return strings.subagents.running;
  if (subagent.foreground === "requires_action") return strings.subagents.requiresAction;
  if (subagent.foreground === "idle") return subagent.stopReason === "error" ? strings.subagents.error : strings.subagents.finished;
  return strings.subagents.unknown;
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
            return "実行中の処理に追加済み";
          case "startedNewTurn":
            return "新しい処理として送信済み";
          case "promptRequired":
            return "実行中の処理はありません";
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
  private frame = 0;
  private timer = 0;
  private pendingSnapshot?: ChatSnapshot;
  private readonly entityEls = new Map<string, HTMLElement>();
  private readonly entityComponents = new WeakMap<HTMLElement, Component>();
  private markdownSettled = false;
  private permissionKey?: number;
  private shownElicitationKey?: number;
  private inputsSignature = "";
  private mentionOpen = false;
  private commandMenuSignature = "";
  private commandMenuIndex = 0;
  private commandMenuMode: "command" | "skill" = "command";
  private visibleCommands: SlashCommand[] = [];
  private skillTrigger?: { start: number };
  private selectedSkills: SlashCommand[] = [];
  private lastSessionId?: string;
  private commandsSignature = "";
  private attachments: Attachment[] = [];
  private stickToBottom = true;
  /** Tool calls whose App should be shown, keyed by tool call id. */
  private readonly appRequests = new Map<string, AppMountRequest>();
  private readonly appInstances = new Map<string, AppInstance>();
  private readonly mountingApps = new Set<string>();
  private localToolCallSeq = 0;
  /** Tool calls the user approved for the rest of this conversation. */
  private readonly allowedTools = new Set<string>();

  private rootEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private previousEl!: HTMLElement;
  private previousSignature = "";
  private subagentsEl!: HTMLElement;
  private subagentsSignature = "";
  private readonly openSubagents = new Set<string>();
  private scrollerEl!: HTMLElement;
  private timelineEl!: HTMLElement;
  private permissionEl!: HTMLElement;
  private inputsEl!: HTMLElement;
  private attachmentEl!: HTMLElement;
  private skillEl!: HTMLElement;
  private commandMenuEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private sendButton!: HTMLButtonElement;
  private queueButton!: HTMLButtonElement;
  private stopButton!: HTMLButtonElement;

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
    return this.controller?.current.session?.title ?? strings.viewTitle;
  }

  override getIcon(): string {
    return "messages-square";
  }

  override async onOpen(): Promise<void> {
    this.buildDom();

    const controller = this.plugin.createChatController();
    this.controller = controller;
    this.unsubscribe = controller.subscribe((snapshot) => this.scheduleRender(snapshot));
    if (controller.bridge) controller.bridge.onAgentToolCall = (call) => void this.onAgentToolCall(call);
    await controller.start();
  }

  override async onClose(): Promise<void> {
    if (this.frame) this.contentEl.win.cancelAnimationFrame(this.frame);
    if (this.timer) this.contentEl.win.clearTimeout(this.timer);
    this.frame = 0;
    this.timer = 0;
    this.unsubscribe?.();
    for (const instance of this.appInstances.values()) instance.dispose();
    this.appInstances.clear();
    this.controller?.dispose();
    this.controller = undefined;
  }

  /** Shows the bundled demo App in this conversation. Returns false when the demo server is off. */
  showDemoApp(): boolean {
    const controller = this.controller;
    if (!controller?.bridge?.serverNames().includes(DEMO_SERVER_NAME)) {
      new Notice(strings.notice.demoUnavailable);
      return false;
    }
    const args = { message: "Obsidian から表示" };
    const id = controller.recordHostToolCall(`${DEMO_SERVER_NAME}: ${DEMO_TOOL_NAME}`);
    this.appRequests.set(id, {
      serverName: DEMO_SERVER_NAME,
      toolName: DEMO_TOOL_NAME,
      args,
      result: controller.bridge.callToolAsHost(DEMO_SERVER_NAME, DEMO_TOOL_NAME, args),
    });
    this.stickToBottom = true;
    this.scheduleRender(controller.current);
    return true;
  }

  /** Called by plugin commands operating on the active view. */
  newSession(): Promise<void> {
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
    toolbar.createSpan({ cls: "agent-bridge-toolbar-spacer" });
    this.stopButton = toolbar.createEl("button", { cls: "clickable-icon agent-bridge-toolbar-button", attr: { "aria-label": strings.action.stop } });
    setIcon(this.stopButton, "square");
    this.stopButton.addEventListener("click", () => void this.cancel());
    const exportButton = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.export.button } });
    setIcon(exportButton, "download");
    setTooltip(exportButton, strings.export.button);
    exportButton.addEventListener("click", () => void this.exportTranscript());
    const historyButton = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.history.heading } });
    setIcon(historyButton, "history");
    historyButton.addEventListener("click", () => this.openHistory());
    const newButton = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.action.newSession } });
    setIcon(newButton, "rotate-cw");
    newButton.addEventListener("click", () => void this.newSession());

    this.scrollerEl = this.rootEl.createDiv({ cls: "agent-bridge-scroller" });
    this.bannerEl = this.scrollerEl.createDiv({ cls: "agent-bridge-banners" });
    this.previousEl = this.scrollerEl.createDiv({ cls: "agent-bridge-previous-list" });
    this.timelineEl = this.scrollerEl.createDiv({ cls: "agent-bridge-timeline" });
    this.subagentsEl = this.scrollerEl.createDiv({ cls: "agent-bridge-subagents" });

    this.permissionEl = this.rootEl.createDiv({ cls: "agent-bridge-permission" });
    this.inputsEl = this.rootEl.createDiv({ cls: "agent-bridge-inputs" });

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
    this.queueButton = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": strings.input.queue } });
    setIcon(this.queueButton, "list-plus");
    this.sendButton = row.createEl("button", { cls: "clickable-icon agent-bridge-send", attr: { "aria-label": strings.input.send } });
    setIcon(this.sendButton, "send");
    const actions = composer.createDiv({ cls: "agent-bridge-composer-actions" });
    const attachNote = actions.createEl("button", { cls: "agent-bridge-button", text: strings.input.attachNote });
    setTooltip(attachNote, strings.input.attachHint);
    const attachSelection = actions.createEl("button", { cls: "agent-bridge-button", text: strings.input.attachSelection });

    this.registerDomEvent(this.inputEl, "keydown", (event) => this.onKeydown(event));
    this.registerDomEvent(this.inputEl, "input", () => this.onInput());
    this.registerDomEvent(this.inputEl, "blur", () => {
      this.contentEl.win.setTimeout(() => {
        this.skillTrigger = undefined;
        this.hideCommandMenu();
      }, 120);
    });
    this.registerDomEvent(this.scrollerEl, "scroll", () => {
      this.stickToBottom = this.scrollerEl.scrollHeight - this.scrollerEl.scrollTop - this.scrollerEl.clientHeight < 80;
    });
    this.registerDomEvent(this.sendButton, "click", () => void this.send(false));
    this.registerDomEvent(this.queueButton, "click", () => void this.send(true));
    this.registerDomEvent(attachNote, "click", () => void this.attachActiveNote());
    this.registerDomEvent(attachSelection, "click", () => void this.attachSelection());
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
    const sessionId = snapshot.session?.sessionId;
    if (sessionId !== this.lastSessionId) {
      this.lastSessionId = sessionId;
      this.selectedSkills = [];
      this.skillTrigger = undefined;
      this.hideCommandMenu();
      this.renderSkills();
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
    this.renderSubagents(snapshot);
    this.renderPermission(snapshot);
    this.renderInputs(snapshot);
    this.renderComposer(snapshot);
    this.updateCommandMenu();
    this.renderSkills();
    this.renderAttachments();
    if (this.stickToBottom) this.scrollerEl.scrollTop = this.scrollerEl.scrollHeight;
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
    this.statusEl.textContent = parts.join(" · ");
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
      details.createEl("summary", { text: `${strings.reconnect.lost}（${session.entities.length} 件）` });
      const body = details.createDiv({ cls: "agent-bridge-previous-body" });
      for (const entity of session.entities) {
        if (entity.kind !== "message" || (entity.type !== "user_message" && entity.type !== "agent_message")) continue;
        const row = body.createDiv({ cls: entity.type === "user_message" ? "agent-bridge-previous-user" : "agent-bridge-previous-agent" });
        row.textContent = textOf(entity.content);
      }
    }
  }

  private renderSubagents(snapshot: ChatSnapshot): void {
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
          const text = textOf(entity.content);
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
          row.createSpan({ cls: "agent-bridge-subagent-speaker", text: strings.tool.status[entity.status as keyof typeof strings.tool.status] ?? entity.status ?? "" });
          row.createSpan({ cls: "agent-bridge-subagent-text", text: entity.title?.trim() || strings.tool.fallbackTitle });
        }
      }
      if (body.childElementCount === 0) body.createDiv({ cls: "agent-bridge-subagent-line", text: strings.subagents.empty });
    }
  }

  private renderTimeline(snapshot: ChatSnapshot): void {
    const entities = snapshot.session?.entities ?? [];
    const keys = new Set(entities.map(entityKey));
    for (const [key, el] of this.entityEls) {
      if (!keys.has(key)) {
        el.remove();
        this.entityEls.delete(key);
      }
    }
    const toolCallIds = new Set(
      entities.flatMap((entity) => (entity.kind === "tool_call" ? [entity.id] : [])),
    );
    for (const [key, instance] of this.appInstances) {
      if (!toolCallIds.has(key)) {
        instance.dispose();
        this.appInstances.delete(key);
        this.appRequests.delete(key);
      }
    }

    const commandsSignature = (snapshot.session?.commands ?? []).map((command) => `${command.type}:${command.name}`).join("|");
    const commandsChanged = commandsSignature !== this.commandsSignature;
    this.commandsSignature = commandsSignature;
    const settled = !snapshot.session || snapshot.session.foreground === "idle";
    const renderMarkdown = settled && !this.markdownSettled;
    let previous: HTMLElement | null = null;
    for (const entity of entities) {
      const key = entityKey(entity);
      let el = this.entityEls.get(key);
      if (!el) {
        el = this.timelineEl.createDiv();
        this.entityEls.set(key, el);
      }
      // Keep the timeline in first-seen order without moving unchanged elements.
      if (previous ? el.previousElementSibling !== previous : this.timelineEl.firstElementChild !== el) {
        if (previous) previous.after(el);
        else this.timelineEl.prepend(el);
      }
      const needsMarkdown = renderMarkdown && entity.kind === "message" && (entity.type === "agent_message" || entity.type === "session_message");
      const forkable = this.forkCursorFor(snapshot, entity) !== undefined;
      const commandRefresh = commandsChanged && entity.kind === "message" && entity.type === "user_message";
      if (el.dataset.rev !== String(entity.rev) || needsMarkdown || el.dataset.forkable !== String(forkable) || commandRefresh) {
        this.renderEntity(el, entity, snapshot);
        el.dataset.rev = String(entity.rev);
        el.dataset.forkable = String(forkable);
      }
      previous = el;
    }
    this.markdownSettled = settled;
  }

  private renderEntity(el: HTMLElement, entity: SessionEntity, snapshot: ChatSnapshot): void {
    this.entityComponents.get(el)?.unload();
    el.empty();
    el.className = "agent-bridge-entity";

    if (entity.kind === "tool_call") {
      // Only the summary card is rebuilt on updates. A mounted App keeps its
      // frame, because moving or re-creating an iframe would reload the App.
      this.renderToolCall(el, entity, snapshot);
      return;
    }

    if (entity.kind === "unknown") return;

    el.addClass(`agent-bridge-entity-${entity.type.replace(/_/g, "-")}`);
    const text = textOf(entity.content);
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
      void MarkdownRenderer.render(this.app, text, body, "", component).then(() => this.addCodeCopyButtons(body));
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
      const fallback = textOf([block]);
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

  private renderToolCall(el: HTMLElement, entity: Extract<SessionEntity, { kind: "tool_call" }>, snapshot: ChatSnapshot): void {
    el.className = "agent-bridge-entity agent-bridge-entity-tool";
    const card = el.ownerDocument.createElement("div");
    card.className = "agent-bridge-tool";
    card.dataset.status = entity.status ?? "pending";
    const head = card.createDiv({ cls: "agent-bridge-tool-head" });
    const icon = head.createSpan({ cls: "agent-bridge-tool-icon" });
    setIcon(icon, iconForToolStatus(entity.status));
    head.createSpan({ cls: "agent-bridge-tool-title", text: entity.title?.trim() || strings.tool.fallbackTitle });
    head.createSpan({
      cls: "agent-bridge-tool-status",
      text: strings.tool.status[entity.status as keyof typeof strings.tool.status] ?? entity.status ?? "",
    });
    const diffs = entity.content.filter(isDiffBlock);
    const terminals = entity.content.filter((block) => block.type === "terminal");
    const output = textOf(entity.content.filter((block) => !isDiffBlock(block) && block.type !== "terminal"));
    if (output) {
      const details = card.createEl("details", { cls: "agent-bridge-tool-output" });
      details.createEl("summary", { text: strings.tool.outputLabel });
      details.createEl("pre").textContent = output;
    }
    for (const terminalBlock of terminals) {
      const terminal = snapshot.session?.terminals[String(terminalBlock.terminalId)];
      const details = card.createEl("details", { cls: "agent-bridge-tool-output" });
      details.open = Boolean(terminal?.output);
      details.createEl("summary", { text: strings.tool.terminalLabel });
      const pre = details.createEl("pre");
      pre.textContent = terminal?.output || (terminal?.command ?? "") || "(出力なし)";
      if (terminal?.exitStatus) {
        pre.textContent += `\n${strings.tool.exitStatus}: ${JSON.stringify(terminal.exitStatus)}`;
      }
    }
    for (const diff of diffs) renderDiffBlock(card, diff);
    const previous = el.firstElementChild;
    if (previous) previous.replaceWith(card);
    else el.appendChild(card);

    if (this.appRequests.has(entity.id)) {
      const instance = this.appInstances.get(entity.id);
      if (instance) {
        if (instance.iframe.parentElement !== el) el.appendChild(instance.iframe);
      } else if (!this.mountingApps.has(entity.id)) {
        const container = el.createDiv({ cls: "agent-bridge-app-host" });
        void this.mountApp(entity.id, container);
      }
    }
  }

  /** Decides whether a tool call has an App, and schedules it to be shown with the call. */
  private async onAgentToolCall(call: AgentToolCall): Promise<void> {
    const bridge = this.controller?.bridge;
    if (!bridge) return;
    const tool = await bridge.tool(call.serverName, call.toolName);
    const resourceUri = tool ? getToolUiResourceUri(tool as never) : undefined;
    if (!resourceUri) return;

    let key = call.toolCallId;
    if (!key) {
      // Without attribution the App is attached to a tool call recorded by Agent Bridge.
      key = this.controller?.recordHostToolCall(`${call.serverName}: ${call.toolName}`) ?? "";
    }
    this.appRequests.set(key, { serverName: call.serverName, toolName: call.toolName, args: call.args, result: call.result });
    if (this.controller) this.scheduleRender(this.controller.current);
  }

  private async mountApp(key: string, container: HTMLElement): Promise<void> {
    const request = this.appRequests.get(key);
    const bridge = this.controller?.bridge;
    if (!request || !bridge) return;
    this.mountingApps.add(key);
    try {
      const tool = await bridge.tool(request.serverName, request.toolName);
      const resourceUri = tool ? getToolUiResourceUri(tool as never) : undefined;
      if (!resourceUri) return;
      const instance = await mountApp(this.contentEl.doc, container, resourceUri, request, this.appHooks(), {
        name: "agent-bridge",
        version: this.plugin.manifest.version,
      });
      if (!this.controller) {
        // The view closed while the App was starting.
        instance.dispose();
        return;
      }
      this.appInstances.set(key, instance);
      this.plugin.diagnostic.write({ event: "app-mounted", server: request.serverName, tool: request.toolName });
    } catch (error) {
      container.empty();
      container.createDiv({ cls: "agent-bridge-banner is-error" }).textContent = `${strings.apps.failed}: ${String(error)}`;
    } finally {
      this.mountingApps.delete(key);
    }
  }

  private appHooks(): AppHostHooks {
    const ask = (request: ConsentRequest): Promise<boolean> =>
      new Promise((resolve) => new ConsentModal(this.app, request, (approved) => resolve(approved)).open());
    return {
      readResource: async (serverName, uri) => uiResourceFromReadResult(await this.controller?.bridge?.readResource(serverName, uri)),
      callTool: (serverName, toolName, args) => {
        const bridge = this.controller?.bridge;
        if (!bridge) throw new Error("The conversation was closed.");
        return bridge.callToolAsHost(serverName, toolName, args);
      },
      requestToolConsent: (info) => {
        const key = `${info.serverName}\u0000${info.toolName}`;
        const remembered = this.allowedTools.has(key);
        this.plugin.diagnostic.write({ event: "tool-consent-request", server: info.serverName, tool: info.toolName, remembered });
        if (remembered) return Promise.resolve(true);
        return new Promise((resolve) =>
          new ConsentModal(
            this.app,
            {
              title: strings.apps.toolConsentTitle,
              lines: [
                { label: strings.apps.server, value: info.serverName },
                { label: strings.apps.tool, value: info.toolName },
                { label: strings.apps.arguments, value: JSON.stringify(info.args ?? {}, null, 2) },
              ],
              approveLabel: strings.apps.approve,
              declineLabel: strings.apps.decline,
              rememberLabel: strings.apps.rememberTool,
            },
            (approved, remember) => {
              if (remember) this.allowedTools.add(key);
              this.plugin.diagnostic.write({ event: "tool-consent-decision", server: info.serverName, tool: info.toolName, approved, remember });
              resolve(approved);
            },
          ).open(),
        );
      },
      requestOpenLink: (url) =>
        ask({
          title: strings.apps.linkConsentTitle,
          lines: [{ label: strings.apps.url, value: url }],
          approveLabel: strings.apps.approve,
          declineLabel: strings.apps.decline,
        }),
      onMessage: (_serverName, text) => {
        // Messages from an App go to the composer; the user decides whether to send them.
        this.inputEl.value = text;
        this.resizeInput();
        this.inputEl.focus();
        new Notice(strings.notice.messageInserted);
      },
      onProbe: (probe) => this.plugin.diagnostic.write({ event: "app-probe", ...probe }),
    };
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
    const visible = snapshot.inputs.filter((input) => input.state !== "accepted" || active);
    const signature = visible.map((input) => `${input.localId}:${input.state}:${input.via}:${input.steerOutcome ?? ""}:${input.error ?? ""}`).join("|");
    if (signature === this.inputsSignature) return;
    this.inputsSignature = signature;
    this.inputsEl.empty();
    for (const input of visible) {
      const chip = this.inputsEl.createDiv({ cls: "agent-bridge-chip", attr: { "data-state": input.state } });
      chip.createSpan({ cls: "agent-bridge-chip-label", text: input.label });
      chip.createSpan({ cls: "agent-bridge-chip-state", text: inputStateLabel(input) });
      if (input.error) setTooltip(chip, input.error);
      else if (input.state === "accepted" && input.via !== "steer" && active) {
        setTooltip(chip, "受付済みです。実行中の処理に反映されたかは、以降の出力でご確認ください。");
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
    this.sendButton.disabled = !ready;
    this.queueButton.disabled = !ready;
    this.inputEl.disabled = !ready && snapshot.phase !== "connecting";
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

  private renderAttachments(): void {
    this.attachmentEl.empty();
    for (const attachment of this.attachments) {
      const chip = this.attachmentEl.createDiv({ cls: "agent-bridge-chip is-attachment" });
      chip.createSpan({ cls: "agent-bridge-chip-label", text: attachment.label });
      const remove = chip.createEl("button", { cls: "agent-bridge-chip-remove", attr: { "aria-label": strings.input.removeAttachment } });
      setIcon(remove, "x");
      remove.addEventListener("click", () => {
        this.attachments = this.attachments.filter((candidate) => candidate.id !== attachment.id);
        this.renderAttachments();
      });
    }
  }

  private async send(queue: boolean): Promise<void> {
    const controller = this.controller;
    if (!controller) return;
    const text = this.inputEl.value;
    const attachments = this.attachments.map((attachment) => attachment.block);
    const skills = this.selectedSkills;
    const skillBlocks = skills.map((skill) => ({ type: "skill", name: skill.name } as ContentBlock));
    if (!text.trim() && attachments.length === 0 && skillBlocks.length === 0) return;
    this.inputEl.value = "";
    this.hideCommandMenu();
    this.skillTrigger = undefined;
    this.resizeInput();
    this.attachments = [];
    this.selectedSkills = [];
    this.renderAttachments();
    this.renderSkills();
    this.stickToBottom = true;
    const label = text.trim() ? undefined : skills.map((skill) => skillLabel(skill)).join(" ");
    await controller.send(text, [...skillBlocks, ...attachments], { queue, ...(label ? { label } : {}) });
  }

  private async attachActiveNote(): Promise<void> {
    if (!this.controller?.current.embeddedContext) {
      new Notice(strings.input.attachmentsUnsupported);
      return;
    }
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice(strings.input.noActiveNote);
      return;
    }
    await this.attachFile(file);
  }

  private async attachFile(file: TFile): Promise<void> {
    try {
      const text = await this.app.vault.cachedRead(file);
      this.addAttachment(file.basename, file.path, text);
      this.inputEl.focus();
    } catch (error) {
      new Notice(`${strings.input.attachmentFailed} ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private onInput(): void {
    this.resizeInput();
    this.updateSkillTrigger();
    this.updateCommandMenu();
    if (this.mentionOpen || this.skillTrigger) return;
    const position = this.inputEl.selectionStart ?? this.inputEl.value.length;
    if (position !== this.inputEl.selectionEnd) return;
    if (position <= 0 || this.inputEl.value[position - 1] !== "@") return;
    this.openFileMention(position - 1, position);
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

  private openFileMention(start: number, end: number): void {
    if (!this.controller?.current.embeddedContext) {
      new Notice(strings.input.attachmentsUnsupported);
      return;
    }
    this.mentionOpen = true;
    const removeTrigger = () => {
      const value = this.inputEl.value;
      if (value.slice(start, end) === "@") {
        this.inputEl.value = value.slice(0, start) + value.slice(end);
        this.inputEl.setSelectionRange(start, start);
      }
      this.resizeInput();
      this.mentionOpen = false;
    };
    new FileAttachmentModal(
      this.app,
      (file) => {
        removeTrigger();
        void this.attachFile(file);
      },
      removeTrigger,
    ).open();
  }

  private async attachSelection(): Promise<void> {
    if (!this.controller?.current.embeddedContext) {
      new Notice(strings.input.attachmentsUnsupported);
      return;
    }
    const editor = this.app.workspace.activeEditor?.editor;
    const selection = editor?.getSelection();
    if (!editor || !selection) {
      new Notice(strings.input.noSelection);
      return;
    }
    const file = this.app.workspace.activeEditor?.file;
    const from = editor.offsetToPos(editor.posToOffset(editor.getCursor("from")));
    const label = file ? `${file.basename}:${from.line + 1}` : strings.input.attachment;
    this.addAttachment(label, file?.path ?? "selection.md", selection);
  }

  private addAttachment(label: string, path: string, text: string): void {
    this.attachments.push({
      id: String(this.attachments.length + 1),
      label,
      block: { type: "resource", resource: { uri: `obsidian://note/${encodeURI(path)}`, mimeType: "text/markdown", text } },
    });
    this.renderAttachments();
  }

  private onKeydown(event: KeyboardEvent): void {
    // Leave composition (for example Japanese IME) alone.
    if (event.isComposing || event.keyCode === 229) return;
    if (this.commandMenuEl.classList.contains("is-visible") && this.visibleCommands.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        this.commandMenuIndex = (this.commandMenuIndex + delta + this.visibleCommands.length) % this.visibleCommands.length;
        this.commandMenuSignature = "";
        this.updateCommandMenu();
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        const command = this.visibleCommands[this.commandMenuIndex];
        if (command) this.chooseEntry(command);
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

  private updateCommandMenu(): void {
    const state = this.controller?.current.session;
    const commandQuery = this.commandQuery();
    const skillQuery = this.skillQuery();
    const mode = commandQuery !== undefined ? "command" : skillQuery !== undefined ? "skill" : undefined;
    if (!state || mode === undefined) {
      this.hideCommandMenu();
      return;
    }
    const query = (mode === "command" ? commandQuery : skillQuery) ?? "";
    const source = mode === "command"
      ? slashCommandsOf(state)
      : skillEntriesOf(state).filter((command) => command.type === "command" || this.controller?.current.skillSupported);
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
    this.commandMenuEl.setAttr("aria-label", mode === "skill" ? strings.skills.menu : strings.input.commandMenu);
    this.visibleCommands = commands;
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
        this.chooseEntry(command);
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
  }

  private chooseEntry(command: SlashCommand): void {
    if (this.commandMenuMode === "skill") this.chooseSkill(command);
    else this.chooseCommand(command);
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

