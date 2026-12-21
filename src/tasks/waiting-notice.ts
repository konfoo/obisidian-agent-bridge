import { strings } from "../i18n";
import type { TaskNotifyMode, TaskPendingAction, TaskStatus } from "./task";

export interface WaitingNoticeModel {
  title: string;
  messages: string[];
  openLabel: string;
}

export interface WaitingNoticeHandle {
  setContent(model: WaitingNoticeModel): void;
  hide(): void;
}

export interface WaitingNoticeHost {
  create(model: WaitingNoticeModel, onOpen: () => void): WaitingNoticeHandle;
}

export interface WaitingNoticeSyncInput {
  id: string;
  title?: string;
  notify?: TaskNotifyMode;
  status: TaskStatus;
  pending?: TaskPendingAction;
  isActive: boolean;
  focus: () => void | Promise<void>;
}

interface WaitingState {
  pendingSignature: string;
  dismissed: boolean;
  handle?: WaitingNoticeHandle;
  modelSignature?: string;
  focus: () => void | Promise<void>;
}

function pendingSignature(pending: TaskPendingAction | undefined): string {
  return JSON.stringify([
    pending?.kind ?? "",
    pending?.title ?? "",
    pending?.message ?? "",
  ]);
}

const TASK_TITLE_LIMIT = 60;
const PENDING_TITLE_LIMIT = 80;
const PENDING_MESSAGE_LIMIT = 120;

function truncateText(value: string, limit: number): string {
  const codePoints = Array.from(value);
  if (codePoints.length <= limit) return value;
  return `${codePoints.slice(0, limit - 1).join("")}…`;
}

function noticeModel(title: string | undefined, pending: TaskPendingAction | undefined): WaitingNoticeModel {
  const messages: string[] = [];
  if (pending?.title) messages.push(truncateText(pending.title, PENDING_TITLE_LIMIT));
  if (pending?.message) messages.push(truncateText(pending.message, PENDING_MESSAGE_LIMIT));
  const taskTitle = truncateText(title ?? strings.buttonBlock.taskFallback, TASK_TITLE_LIMIT);
  return {
    title: `${taskTitle}: ${strings.buttonBlock.actionRequired}`,
    messages,
    openLabel: strings.buttonBlock.openTask,
  };
}

/** Keeps one stable waiting notice per task and tracks dismissal after opening it. */
export class WaitingNoticeManager {
  private readonly states = new Map<string, WaitingState>();

  constructor(private readonly host: WaitingNoticeHost) {}

  sync(input: WaitingNoticeSyncInput): void {
    if (input.status !== "waiting") {
      this.drop(input.id);
      return;
    }

    const signature = pendingSignature(input.pending);
    let state = this.states.get(input.id);
    if (!state) {
      state = { pendingSignature: signature, dismissed: false, focus: input.focus };
      this.states.set(input.id, state);
    } else {
      state.focus = input.focus;
      if (state.pendingSignature !== signature) {
        state.pendingSignature = signature;
        state.dismissed = false;
      }
    }

    const notify = input.notify ?? "when-hidden";
    const eligible = notify !== "none" && (notify === "always" || !input.isActive);
    if (!eligible || state.dismissed) {
      this.hide(state);
      return;
    }

    const model = noticeModel(input.title, input.pending);
    const modelSignature = JSON.stringify(model);
    if (state.handle) {
      if (state.modelSignature === modelSignature) return;
      state.handle.setContent(model);
      state.modelSignature = modelSignature;
      return;
    }

    state.handle = this.host.create(model, () => this.open(input.id));
    state.modelSignature = modelSignature;
  }

  dispose(): void {
    for (const state of this.states.values()) this.hide(state);
    this.states.clear();
  }

  private open(id: string): void {
    const state = this.states.get(id);
    if (!state) return;
    state.dismissed = true;
    this.hide(state);
    void state.focus();
  }

  private drop(id: string): void {
    const state = this.states.get(id);
    if (!state) return;
    this.hide(state);
    this.states.delete(id);
  }

  private hide(state: WaitingState): void {
    if (!state.handle) return;
    state.handle.hide();
    state.handle = undefined;
    state.modelSignature = undefined;
  }
}
