import { strings } from "../i18n";
import {
  classifyToolContent,
  effectiveToolStatus,
  type TerminalState,
  type ToolCallEntity,
  decodeTerminalOutput,
} from "../session/state";
import type { DiffBlockRecord } from "./diff";
import { toolContentTextOf } from "./message-text";

export interface ToolTerminalView {
  terminalId: string;
  output: string;
  command?: string;
  exitStatus?: unknown;
  open: boolean;
}

export interface ToolCallPresentation {
  status: string;
  icon: string;
  statusLabel: string;
  output: string;
  diffs: DiffBlockRecord[];
  terminals: ToolTerminalView[];
}

export function iconForToolStatus(status: string): string {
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

export function toolStatusLabel(status: string | undefined): string {
  const effective = effectiveToolStatus(status);
  return strings.tool.status[effective as keyof typeof strings.tool.status] ?? effective;
}

/** Pure view model for one tool card, shared by the chat renderer and tests. */
export function toolCallPresentation(
  entity: ToolCallEntity,
  terminals: Record<string, TerminalState> = {},
): ToolCallPresentation {
  const status = effectiveToolStatus(entity.status);
  const diffs: DiffBlockRecord[] = [];
  const terminalViews: ToolTerminalView[] = [];
  for (const item of entity.content) {
    const classified = classifyToolContent(item);
    if (classified.kind === "diff") {
      diffs.push(classified.item as DiffBlockRecord);
    } else if (classified.kind === "terminal") {
      const terminal = terminals[classified.terminalId];
      const output = decodeTerminalOutput(terminal);
      terminalViews.push({
        terminalId: classified.terminalId,
        output,
        ...(terminal?.command !== undefined ? { command: terminal.command } : {}),
        ...(terminal?.exitStatus !== undefined ? { exitStatus: terminal.exitStatus } : {}),
        open: Boolean(output),
      });
    }
  }
  return {
    status,
    icon: iconForToolStatus(status),
    statusLabel: toolStatusLabel(status),
    output: toolContentTextOf(entity.content),
    diffs,
    terminals: terminalViews,
  };
}
