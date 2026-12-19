import type { SubagentView } from "../chat/controller";
import { strings } from "../i18n";
import {
  effectiveToolStatus,
  type SessionState,
  type ToolCallEntity,
} from "../session/state";
import { toolStatusLabel } from "./tool-presentation";

export type BackgroundWorkRowType = "terminal" | "tool_call" | "subagent" | "unknown";

export interface BackgroundWorkCancel {
  kind: "terminal" | "tool_call" | "subagent";
  id: string;
}

export interface BackgroundWorkRow {
  key: string;
  type: BackgroundWorkRowType;
  kind: string;
  label: string;
  status?: string;
  activity?: string;
  cancel?: BackgroundWorkCancel;
}

const FINAL_TOOL_STATUSES = new Set(["completed", "failed", "cancelled"]);
const ACTIVE_TOOL_STATUSES = new Set(["pending", "in_progress", "paused"]);

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** Localized status label for a subagent view, shared by the panel and background list. */
export function subagentStatusLabel(subagent: { foreground: string; stopReason?: string }): string {
  if (subagent.foreground === "running") return strings.subagents.running;
  if (subagent.foreground === "requires_action") return strings.subagents.requiresAction;
  if (subagent.foreground === "idle") {
    return subagent.stopReason === "error" ? strings.subagents.error : strings.subagents.finished;
  }
  return strings.subagents.unknown;
}

/**
 * Pure view model for the Background work section. Entries are derived from
 * the complete reported snapshot; completed terminals and tool calls are
 * omitted before the next snapshot removes them.
 */
export function backgroundWorkRows(
  session: SessionState | undefined,
  subagents: readonly SubagentView[] = [],
): BackgroundWorkRow[] {
  const entries = session?.background;
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const rows: BackgroundWorkRow[] = [];

  entries.forEach((entry, index) => {
    const record = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    const type = typeof record.type === "string" ? record.type.trim() : "";

    if (type === "terminal") {
      const id = nonEmpty(record.terminalId);
      const terminal = id ? session?.terminals[id] : undefined;
      if (terminal?.exitStatus !== undefined && terminal.exitStatus !== null) return;
      rows.push({
        key: `terminal:${id ?? index}`,
        type: "terminal",
        kind: strings.background.kinds.terminal,
        label: nonEmpty(terminal?.command) ?? id ?? strings.background.fallback.terminal,
        status: strings.background.status.running,
        ...(id && terminal?.canCancel ? { cancel: { kind: "terminal" as const, id } } : {}),
      });
      return;
    }

    if (type === "tool_call") {
      const id = nonEmpty(record.toolCallId);
      const entity = id
        ? [...(session?.entities ?? [])]
            .reverse()
            .find((candidate): candidate is ToolCallEntity =>
              candidate.kind === "tool_call" && candidate.id === id)
        : undefined;
      const status = effectiveToolStatus(entity?.status);
      if (FINAL_TOOL_STATUSES.has(status)) return;
      const active = ACTIVE_TOOL_STATUSES.has(status);
      rows.push({
        key: `tool_call:${id ?? index}`,
        type: "tool_call",
        kind: strings.background.kinds.toolCall,
        label: nonEmpty(entity?.title) ?? id ?? strings.background.fallback.toolCall,
        status: toolStatusLabel(status),
        ...(id && entity?.canCancel && active ? { cancel: { kind: "tool_call" as const, id } } : {}),
      });
      return;
    }

    if (type === "subagent") {
      const id = nonEmpty(record.sessionId);
      const view = id ? subagents.find((candidate) => candidate.sessionId === id) : undefined;
      const activity = nonEmpty(view?.currentActivity);
      const active = view?.foreground === "running" || view?.foreground === "requires_action";
      rows.push({
        key: `subagent:${id ?? index}`,
        type: "subagent",
        kind: strings.background.kinds.subagent,
        label: nonEmpty(view?.title) ?? id ?? strings.background.fallback.subagent,
        status: view ? subagentStatusLabel(view) : strings.subagents.unknown,
        ...(activity ? { activity } : {}),
        ...(id && view?.canCancel && active ? { cancel: { kind: "subagent" as const, id } } : {}),
      });
      return;
    }

    rows.push({
      key: `unknown:${type || "?"}:${index}`,
      type: "unknown",
      kind: strings.background.kinds.unknown,
      label: type || strings.background.unknownLabel,
    });
  });

  return rows;
}
