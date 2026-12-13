import { strings } from "../i18n";
import type { TaskFailureReason, TaskNotifyMode, TaskStatus } from "./task";

export interface TerminalNoticeInput {
  taskId: string;
  title?: string;
  status: TaskStatus;
  failureReason?: TaskFailureReason;
  terminalNotify?: TaskNotifyMode;
  isActive: boolean;
}

export interface TerminalNotice {
  taskId: string;
  status: "completed" | "error";
  text: string;
}

/** Decides whether a terminal task should show one informational notice. */
export class TerminalNoticeGate {
  private readonly handled = new Set<string>();

  clear(): void {
    this.handled.clear();
  }

  take(input: TerminalNoticeInput): TerminalNotice | undefined {
    if (input.status !== "completed" && input.status !== "error") return undefined;
    if (this.handled.has(input.taskId)) return undefined;
    this.handled.add(input.taskId);

    const mode = input.terminalNotify ?? "none";
    if (mode === "none") return undefined;
    if (mode === "when-hidden" && input.isActive) return undefined;

    const title = input.title?.trim() || strings.buttonBlock.taskFallback;
    const text = input.status === "completed"
      ? strings.taskNotice.completed(title)
      : strings.taskNotice.failed(
        title,
        strings.taskNotice.reason[input.failureReason ?? "unknown"],
      );
    return { taskId: input.taskId, status: input.status, text };
  }
}
