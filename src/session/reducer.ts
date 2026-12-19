import {
  type ContentBlock,
  type MessageEntity,
  type SessionEntity,
  type SessionState,
  type SessionUpdate,
  type TerminalState,
  type ToolCallContent,
  type ToolCallEntity,
  addTokenUsage,
  appendBytes,
  decodeBase64Bytes,
  toArray,
  toSessionConfigOptions,
  toSessionCost,
  toSlashCommands,
  toTokenUsage,
} from "./state";

/**
 * Applies one `session/update` payload to the session state.
 *
 * Rules implemented (ACP v2 prompt lifecycle):
 * - Entities are keyed by type + id. A chunk for an unknown id creates the entity.
 * - Message chunks append; a full message update replaces the content when an
 *   array is given, leaves it unchanged when omitted, and clears it on `null`.
 * - New tool calls default to `pending`; omitted fields keep their previous value
 *   and `null` clears/resets handled fields. Tool content uses `ToolCallContent`.
 * - The first update for an id fixes its timeline position; later updates patch in place.
 * - `plan_removed` for an unknown plan is ignored (handled as unknown variant: dropped).
 */
export function applySessionUpdate(state: SessionState, update: SessionUpdate): SessionState {
  const kind = update.sessionUpdate;
  switch (kind) {
    case "user_message_chunk":
    case "agent_message_chunk":
    case "agent_thought_chunk":
    case "session_message_chunk":
      return patchMessage(state, kind.replace(/_chunk$/, ""), String(update.messageId), (m) => ({
        ...m,
        content: [...m.content, ...toArray<ContentBlock>(update.content as ContentBlock)],
        rev: m.rev + 1,
      }));

    case "user_message":
    case "agent_message":
    case "agent_thought":
    case "session_message": {
      const content = update.content as ContentBlock[] | ContentBlock | null | undefined;
      return patchMessage(state, kind, String(update.messageId), (m) =>
        content === undefined
          ? { ...m, rev: m.rev + 1 }
          : { ...m, content: content === null ? [] : toArray(content), rev: m.rev + 1 },
      );
    }

    case "tool_call_update": {
      const id = String(update.toolCallId);
      const raw = update as Record<string, unknown>;
      return patchToolCall(state, id, (t) => {
        const merged: Record<string, unknown> = { ...t.raw };
        for (const [key, value] of Object.entries(raw)) {
          // Patch semantics: omitted leaves the stored value, null clears it.
          if (value !== undefined) merged[key] = value === null ? undefined : value;
        }
        const next: ToolCallEntity = { ...t, raw: merged, rev: t.rev + 1 };
        if (update.status === null) next.status = "pending";
        else if (typeof update.status === "string") next.status = update.status;
        if ("title" in update) next.title = typeof update.title === "string" ? update.title : undefined;
        if ("kind" in update) next.toolKind = typeof update.kind === "string" ? update.kind : undefined;
        if ("capabilities" in update) {
          const capabilities = update.capabilities as { cancel?: unknown } | null | undefined;
          next.canCancel = Boolean(
            capabilities
            && typeof capabilities === "object"
            && "cancel" in capabilities
            && capabilities.cancel !== null
            && capabilities.cancel !== undefined,
          );
        }
        if (update.content === null) next.content = [];
        else if (Array.isArray(update.content)) next.content = update.content as ToolCallContent[];
        return next;
      });
    }

    case "tool_call_content_chunk": {
      const item = update.content;
      return patchToolCall(state, String(update.toolCallId), (t) => ({
        ...t,
        content: typeof item === "object" && item !== null && !Array.isArray(item)
          ? [...t.content, item as ToolCallContent]
          : t.content,
        rev: t.rev + 1,
      }));
    }

    case "state_update": {
      const wasActive = state.foreground === "running" || state.foreground === "requires_action";
      const next: SessionState = { ...state, rev: state.rev + 1 };
      if (typeof update.state === "string") {
        next.foreground = update.state as SessionState["foreground"];
        if (update.state !== "idle") {
          delete next.stopReason;
          delete next.error;
        }
      }
      if (Array.isArray(update.background)) next.background = [...update.background] as SessionState["background"];
      else delete next.background;
      if (next.foreground === "idle") {
        if (typeof update.stopReason === "string") next.stopReason = update.stopReason;
        else delete next.stopReason;
        const error = update.error as { code?: number; message?: string } | undefined | null;
        if (error && typeof error.message === "string") next.error = { code: error.code, message: error.message };
        else delete next.error;
      }
      if (update.usage !== undefined && update.usage !== null) {
        const turn = toTokenUsage(update.usage);
        if (turn) {
          const usage = { ...next.usage, lastTurn: turn };
          // A repeated or resume snapshot may carry the last turn's usage. Only
          // count a live transition from active work to idle.
          if (wasActive && next.foreground === "idle") usage.total = addTokenUsage(usage.total, turn);
          next.usage = usage;
        }
      }
      return next;
    }

    case "notice": {
      if (typeof update.title !== "string") return state;
      const notice = {
        seq: state.rev + 1,
        severity: typeof update.severity === "string" ? update.severity : "info",
        title: update.title,
        description: typeof update.description === "string" ? update.description : undefined,
      };
      return { ...state, notices: [...state.notices, notice], rev: state.rev + 1 };
    }

    case "session_info_update":
      if (typeof update.title !== "string" || update.title === state.title) return state;
      return { ...state, title: update.title, rev: state.rev + 1 };

    case "usage_update": {
      const usage = { ...state.usage };
      if (typeof update.used === "number") usage.used = update.used;
      if (typeof update.size === "number") usage.size = update.size;
      if ("cost" in update) {
        if (update.cost === null) {
          delete usage.cost;
        } else {
          const cost = toSessionCost(update.cost);
          if (cost) usage.cost = cost;
        }
      }
      return { ...state, usage, rev: state.rev + 1 };
    }

    case "terminal_update": {
      const id = String(update.terminalId);
      const current = state.terminals[id];
      let output = current?.output ?? new Uint8Array();
      if (update.output === null) {
        output = new Uint8Array();
      } else if (typeof update.output === "object") {
        output = decodeBase64Bytes((update.output as { data?: unknown }).data);
      }
      const command = update.command === null
        ? undefined
        : typeof update.command === "string" ? update.command : current?.command;
      const cwd = update.cwd === null
        ? undefined
        : typeof update.cwd === "string" ? update.cwd : current?.cwd;
      const exitStatus = update.exitStatus === null
        ? undefined
        : update.exitStatus !== undefined ? update.exitStatus : current?.exitStatus;
      const canCancel = "capabilities" in update
        ? (() => {
            const capabilities = update.capabilities as { cancel?: unknown } | null | undefined;
            return Boolean(
              capabilities
              && typeof capabilities === "object"
              && "cancel" in capabilities
              && capabilities.cancel !== null
              && capabilities.cancel !== undefined,
            );
          })()
        : current?.canCancel ?? false;
      const terminal: TerminalState = {
        id,
        ...(command !== undefined ? { command } : {}),
        ...(cwd !== undefined ? { cwd } : {}),
        output,
        ...(exitStatus !== undefined ? { exitStatus } : {}),
        canCancel,
        rev: (current?.rev ?? 0) + 1,
      };
      return { ...state, terminals: { ...state.terminals, [id]: terminal }, rev: state.rev + 1 };
    }

    case "terminal_output_chunk": {
      const id = String(update.terminalId);
      const current = state.terminals[id] ?? { id, output: new Uint8Array(), canCancel: false, rev: 0 };
      const output = appendBytes(current.output, decodeBase64Bytes(update.data));
      return {
        ...state,
        terminals: { ...state.terminals, [id]: { ...current, output, rev: current.rev + 1 } },
        rev: state.rev + 1,
      };
    }

    case "available_commands_update": {
      return {
        ...state,
        commands: toSlashCommands(update.availableCommands),
        rev: state.rev + 1,
      };
    }

    case "config_option_update": {
      return {
        ...state,
        configOptions: toSessionConfigOptions(update.configOptions),
        rev: state.rev + 1,
      };
    }

    case "cursor_update": {
      const cursorId = typeof update.cursorId === "string" ? update.cursorId : "";
      if (!cursorId) return state;
      const previous = state.cursors[cursorId];
      const capabilities = update.capabilities as { fork?: unknown } | null | undefined;
      const anchor = update.anchor as { type?: unknown; messageId?: unknown; position?: unknown } | null | undefined;
      // Cursor updates use patch semantics: an omitted field keeps the stored value.
      const messageId = "anchor" in update
        ? anchor?.type === "user_message" && typeof anchor.messageId === "string" ? anchor.messageId : undefined
        : previous?.messageId;
      const position = "anchor" in update
        ? typeof anchor?.position === "string" ? anchor.position : undefined
        : previous?.position;
      const canFork = "capabilities" in update
        ? capabilities?.fork !== undefined && capabilities?.fork !== null
        : previous?.canFork ?? false;
      return {
        ...state,
        cursors: { ...state.cursors, [cursorId]: { cursorId, messageId, position, canFork } },
        rev: state.rev + 1,
      };
    }

    case "plan_removed":
      // No plan panel in this prototype; nothing to remove.
      return state;

    default:
      // Unknown or not-yet-rendered variants are preserved raw, once per entity id.
      return appendUnknown(state, kind, update);
  }
}

function bump(state: SessionState, entities: SessionEntity[]): SessionState {
  return { ...state, entities, rev: state.rev + 1 };
}

function patchMessage(state: SessionState, type: string, id: string, patch: (m: MessageEntity) => MessageEntity): SessionState {
  const index = state.entities.findIndex((e) => e.kind === "message" && e.type === type && e.id === id);
  if (index < 0) {
    const created: MessageEntity = patch({ kind: "message", type, id, content: [], rev: 0 });
    return bump(state, [...state.entities, created]);
  }
  const entities = state.entities.slice();
  const current = entities[index] as MessageEntity;
  entities[index] = patch(current);
  return bump(state, entities);
}

function patchToolCall(state: SessionState, id: string, patch: (t: ToolCallEntity) => ToolCallEntity): SessionState {
  const index = state.entities.findIndex((e) => e.kind === "tool_call" && e.id === id);
  if (index < 0) {
    const created = patch({ kind: "tool_call", id, status: "pending", content: [], canCancel: false, raw: {}, rev: 0 });
    return bump(state, [...state.entities, created]);
  }
  const entities = state.entities.slice();
  entities[index] = patch(entities[index] as ToolCallEntity);
  return bump(state, entities);
}

function appendUnknown(state: SessionState, kind: string, update: SessionUpdate): SessionState {
  const raw = update as unknown;
  // Entities that arrive repeatedly for the same id (plans, compactions) are patched by
  // replacing the stored payload instead of appending duplicates.
  const id = (update as { planId?: string; compactionId?: string; messageId?: string }).planId
    ?? (update as { compactionId?: string }).compactionId
    ?? (update as { messageId?: string }).messageId;
  if (id !== undefined) {
    const key = `${kind}:${String(id)}`;
    const index = state.entities.findIndex((e) => e.kind === "unknown" && (e.raw as { _key?: string })?._key === key);
    const payload = { _key: key, ...(raw as object) };
    if (index < 0) return bump(state, [...state.entities, { kind: "unknown", sessionUpdate: kind, raw: payload, rev: 0 }]);
    const entities = state.entities.slice();
    const current = entities[index] as { rev: number };
    entities[index] = { kind: "unknown", sessionUpdate: kind, raw: payload, rev: current.rev + 1 };
    return bump(state, entities);
  }
  return bump(state, [...state.entities, { kind: "unknown", sessionUpdate: kind, raw, rev: 0 }]);
}
