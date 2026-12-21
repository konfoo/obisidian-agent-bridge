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
  failure?: string;
  diffs: DiffBlockRecord[];
  terminals: ToolTerminalView[];
}

const MAX_FAILURE_DETAIL_LENGTH = 4000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prettyJson(value: unknown): string | undefined {
  try {
    const text = JSON.stringify(value, null, 2);
    if (typeof text !== "string") return undefined;
    const trimmed = text.trim();
    return trimmed || undefined;
  } catch {
    return undefined;
  }
}

function formatFailureValue(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "error")) {
    const error = value.error;
    if (typeof error === "string") {
      const trimmed = error.trim();
      if (trimmed) return trimmed;
    }
    if (isRecord(error) && typeof error.message === "string") {
      const trimmed = error.message.trim();
      if (trimmed) return trimmed;
    }
    return prettyJson(error);
  }
  return prettyJson(value);
}

function boundFailureDetail(text: string): string {
  let codePoints = 0;
  for (const _char of text) {
    codePoints += 1;
    if (codePoints > MAX_FAILURE_DETAIL_LENGTH) break;
  }
  if (codePoints <= MAX_FAILURE_DETAIL_LENGTH) return text;
  let kept = "";
  let count = 0;
  for (const char of text) {
    if (count >= MAX_FAILURE_DETAIL_LENGTH - 1) break;
    kept += char;
    count += 1;
  }
  return `${kept.replace(/\s+$/, "")}…`;
}

function failureDetailOf(
  rawOutput: unknown,
  shownTexts: string[],
): string | undefined {
  const formatted = formatFailureValue(rawOutput);
  if (!formatted) return undefined;
  const trimmed = formatted.trim();
  if (!trimmed) return undefined;
  if (shownTexts.some((text) => text.trim().includes(trimmed))) return undefined;
  const bounded = boundFailureDetail(trimmed);
  if (shownTexts.some((text) => text.trim().includes(bounded))) return undefined;
  return bounded;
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
  const output = toolContentTextOf(entity.content);
  const failure = status === "failed"
    ? failureDetailOf(entity.raw.rawOutput, [output, ...terminalViews.map((terminal) => terminal.output)])
    : undefined;
  return {
    status,
    icon: iconForToolStatus(status),
    statusLabel: toolStatusLabel(status),
    output,
    ...(failure !== undefined ? { failure } : {}),
    diffs,
    terminals: terminalViews,
  };
}
