/**
 * Narrow, structural types for the parts of ACP v2 session updates this plugin relies on.
 * They intentionally avoid importing SDK schema types so the reducer stays testable and
 * decoupled from SDK version churn.
 */

export interface ContentBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

/**
 * One item of a tool call's ACP v2 `content` array. Standard content is
 * wrapped as `{ type: "content", content: ContentBlock }`; diff, terminal,
 * session and custom variants keep their raw payload.
 */
export interface ToolCallContent {
  type: string;
  [key: string]: unknown;
}

/** Outcome of interpreting one `ToolCallContent` item without normalizing it. */
export type ToolCallContentKind =
  | { kind: "content"; item: ToolCallContent; block: ContentBlock }
  | { kind: "diff"; item: ToolCallContent }
  | { kind: "terminal"; item: ToolCallContent; terminalId: string }
  | { kind: "unknown"; item: ToolCallContent; type: string };

export function classifyToolContent(item: ToolCallContent): ToolCallContentKind {
  if (
    item.type === "content"
    && typeof item.content === "object"
    && item.content !== null
    && !Array.isArray(item.content)
    && typeof (item.content as { type?: unknown }).type === "string"
  ) {
    return { kind: "content", item, block: item.content as ContentBlock };
  }
  if (item.type === "diff") return { kind: "diff", item };
  if (item.type === "terminal" && typeof item.terminalId === "string") {
    return { kind: "terminal", item, terminalId: item.terminalId };
  }
  return { kind: "unknown", item, type: typeof item.type === "string" && item.type ? item.type : "unknown" };
}

/** One `session/update` notification payload (`params.update`). */
export interface SessionUpdate {
  sessionUpdate: string;
  [key: string]: unknown;
}

export interface MessageEntity {
  kind: "message";
  /** `agent_message`, `agent_thought`, `user_message` or `session_message`. */
  type: string;
  id: string;
  content: ContentBlock[];
  /** Bumped on every change; lets views skip unchanged entities. */
  rev: number;
}

export interface ToolCallEntity {
  kind: "tool_call";
  id: string;
  status?: string;
  title?: string;
  toolKind?: string;
  content: ToolCallContent[];
  /** The agent advertised ACP v2 cancellation for this tool call. */
  canCancel: boolean;
  /** Merged fields of every update so far (rawInput, locations, diff, ...). */
  raw: Record<string, unknown>;
  rev: number;
}

export interface UnknownEntity {
  kind: "unknown";
  sessionUpdate: string;
  raw: unknown;
  rev: number;
}

export type SessionEntity = MessageEntity | ToolCallEntity | UnknownEntity;

export type ForegroundState = "unknown" | "running" | "requires_action" | "idle";

/** An `availableCommands` entry. `type: "command"` is a slash command. */
export interface SlashCommandInput {
  type: string;
  hint?: string;
  [key: string]: unknown;
}

export interface SlashCommand {
  type: string;
  name: string;
  description: string;
  input?: SlashCommandInput;
  [key: string]: unknown;
}

/** Keeps the entries the agent advertised, including custom types for forwarding. */
export function toSlashCommands(value: unknown): SlashCommand[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const record = entry as Record<string, unknown>;
    if (typeof record.type !== "string" || typeof record.name !== "string" || typeof record.description !== "string") return [];
    const input = typeof record.input === "object" && record.input !== null
      ? (record.input as SlashCommandInput)
      : undefined;
    return [{
      ...record,
      type: record.type,
      name: record.name,
      description: record.description,
      ...(input ? { input } : {}),
    }];
  });
}

/** The entries a composer may offer as slash commands. */
export function slashCommandsOf(state: SessionState | undefined): SlashCommand[] {
  return (state?.commands ?? []).filter(
    (command) => command.type === "command" && command.name.length > 0 && !/\s/.test(command.name),
  );
}

/**
 * Entries the `$` menu can use. Agents with the skills capability send
 * `type: "skill"`; Codex currently sends `$name` commands instead.
 */
export function skillEntriesOf(state: SessionState | undefined): SlashCommand[] {
  return (state?.commands ?? []).filter(
    (command) =>
      command.name.length > 0
      && !/\s/.test(command.name)
      && (command.type === "skill" || (command.type === "command" && command.name.startsWith("$"))),
  );
}

/** The `$name` form shown for a skill entry. */
export function skillLabel(command: SlashCommand): string {
  return command.name.startsWith("$") ? command.name : `$${command.name}`;
}

/** One value of a `select` config option. */
export interface SessionConfigValue {
  value: string;
  name: string;
  description?: string;
}

/** A labeled group of values inside a `select` config option. */
export interface SessionConfigGroup {
  groupId: string;
  name: string;
  options: SessionConfigValue[];
}

export type SessionConfigChoice = SessionConfigValue | SessionConfigGroup;

/** A session configuration option advertised by the agent. */
export interface SessionConfigOption {
  configId: string;
  name: string;
  description?: string;
  /** UX-only hint such as `mode`, `model`, `thought_level` or a custom value. */
  category?: string;
  /** `select` and `boolean` are the variants this client renders. */
  type: string;
  currentValue: string | boolean;
  options: SessionConfigChoice[];
  /** Original entry, kept so unknown fields survive state round-trips. */
  raw: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toConfigValue(value: unknown): SessionConfigValue | undefined {
  if (!isRecord(value) || typeof value.value !== "string" || typeof value.name !== "string") return undefined;
  return {
    value: value.value,
    name: value.name,
    ...(typeof value.description === "string" ? { description: value.description } : {}),
  };
}

function toConfigChoice(value: unknown): SessionConfigChoice | undefined {
  if (!isRecord(value)) return undefined;
  if (Array.isArray(value.options)) {
    if (typeof value.groupId !== "string" || typeof value.name !== "string") return undefined;
    const options = value.options.flatMap((entry) => {
      const option = toConfigValue(entry);
      return option ? [option] : [];
    });
    return options.length > 0 ? { groupId: value.groupId, name: value.name, options } : undefined;
  }
  return toConfigValue(value);
}

/**
 * Normalizes the `configOptions` array from a setup response or
 * `config_option_update`. Invalid entries are dropped; unknown option types and
 * extra fields are kept so another client can forward them.
 */
export function toSessionConfigOptions(value: unknown): SessionConfigOption[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.configId !== "string" || entry.configId.length === 0) return [];
    if (seen.has(entry.configId)) return [];
    if (typeof entry.name !== "string" || typeof entry.type !== "string") return [];
    const currentValue = entry.currentValue;
    if (typeof currentValue !== "string" && typeof currentValue !== "boolean") return [];
    const options = Array.isArray(entry.options)
      ? entry.options.flatMap((choice) => {
        const normalized = toConfigChoice(choice);
        return normalized ? [normalized] : [];
      })
      : [];
    seen.add(entry.configId);
    return [{
      configId: entry.configId,
      name: entry.name,
      ...(typeof entry.description === "string" ? { description: entry.description } : {}),
      ...(typeof entry.category === "string" ? { category: entry.category } : {}),
      type: entry.type,
      currentValue,
      options,
      raw: entry,
    }];
  });
}

/** Token usage for one completed turn, as reported by ACP v2. */
export interface TokenUsage {
  totalTokens: number;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
}

export interface SessionCost {
  amount: number;
  currency: string;
}

/** Session-level context, cumulative cost and locally accumulated token usage. */
export interface SessionUsage {
  /** Tokens currently in context, from `usage_update`. */
  used?: number;
  /** Context window size, from `usage_update`. */
  size?: number;
  /** Cumulative session cost, when the agent reports one. */
  cost?: SessionCost;
  /** Token usage of the most recently completed turn. */
  lastTurn?: TokenUsage;
  /** Sum of the per-turn token usage observed by this client. */
  total?: TokenUsage;
}

const TOKEN_USAGE_FIELDS = [
  "inputTokens",
  "outputTokens",
  "thoughtTokens",
  "cachedReadTokens",
  "cachedWriteTokens",
] as const;

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Normalizes the `usage` object on an idle `state_update`. */
export function toTokenUsage(value: unknown): TokenUsage | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const totalTokens = tokenCount(record.totalTokens);
  if (totalTokens === undefined) return undefined;
  const usage: TokenUsage = { totalTokens };
  for (const field of TOKEN_USAGE_FIELDS) {
    const count = tokenCount(record[field]);
    if (count !== undefined) usage[field] = count;
  }
  return usage;
}

/** Adds one turn's usage to a running total, keeping missing categories missing. */
export function addTokenUsage(total: TokenUsage | undefined, turn: TokenUsage): TokenUsage {
  const result: TokenUsage = { totalTokens: (total?.totalTokens ?? 0) + turn.totalTokens };
  for (const field of TOKEN_USAGE_FIELDS) {
    const previous = total?.[field];
    const next = turn[field];
    if (previous !== undefined || next !== undefined) result[field] = (previous ?? 0) + (next ?? 0);
  }
  return result;
}

export function toSessionCost(value: unknown): SessionCost | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  return typeof record.amount === "number"
    && Number.isFinite(record.amount)
    && record.amount >= 0
    && typeof record.currency === "string"
    && record.currency.length > 0
    ? { amount: record.amount, currency: record.currency }
    : undefined;
}

/** A position in the session where the agent allows `session/fork`. */
export interface SessionCursor {
  cursorId: string;
  /** The user message this cursor sits in front of, when the anchor names one. */
  messageId?: string;
  /** `before` or `after` the anchor entity. */
  position?: string;
  /** The agent advertised `fork` for this cursor. */
  canFork: boolean;
}

export interface BackgroundItem {
  type: string;
  [key: string]: unknown;
}

/** An agent-owned terminal shown next to its tool call. */
export interface TerminalState {
  id: string;
  command?: string;
  cwd?: string;
  /** Raw output bytes; `terminal_output_chunk` appends decoded bytes. */
  output: Uint8Array;
  exitStatus?: unknown;
  /** The agent advertised ACP v2 cancellation for this terminal. */
  canCancel: boolean;
  rev: number;
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Best-effort base64 decode that never throws and tolerates malformed input. */
export function decodeBase64Bytes(data: unknown): Uint8Array {
  if (typeof data !== "string" || data.length === 0) return new Uint8Array();
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of data) {
    if (char === "=") break;
    let value = BASE64_ALPHABET.indexOf(char);
    if (value < 0) {
      if (char === "-") value = 62;
      else if (char === "_") value = 63;
      else continue;
    }
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return Uint8Array.from(bytes);
}

/** Concatenate decoded byte chunks without mutating either buffer. */
export function appendBytes(current: Uint8Array, addition: Uint8Array): Uint8Array {
  if (addition.length === 0) return current;
  const next = new Uint8Array(current.length + addition.length);
  next.set(current, 0);
  next.set(addition, current.length);
  return next;
}

const utf8Decoder = new TextDecoder();

/** Decode terminal output bytes for display or export. */
export function decodeTerminalOutput(terminal: TerminalState | undefined): string {
  return terminal ? utf8Decoder.decode(terminal.output) : "";
}

export interface SessionNotice {
  seq: number;
  severity: string;
  title: string;
  description?: string;
}

export interface SessionState {
  sessionId: string;
  /** Working directory the session was opened with. */
  cwd?: string;
  /** Forkable positions reported with `cursor_update`, keyed by cursor id. */
  cursors: Record<string, SessionCursor>;
  /** Slash commands and other entries from `availableCommands`. */
  commands: SlashCommand[];
  /** Session configuration options such as mode, model and reasoning level. */
  configOptions: SessionConfigOption[];
  /** Entities in first-seen order. An entity's timeline position never changes. */
  entities: SessionEntity[];
  foreground: ForegroundState;
  /** Present on the idle update that ended foreground work. */
  stopReason?: string;
  /** Error carried by an idle update whose stop reason is `error`. */
  error?: { code?: number; message: string };
  /** `undefined` means the agent has not reported a background list. */
  background?: BackgroundItem[];
  title?: string;
  usage?: SessionUsage;
  notices: SessionNotice[];
  /** Terminals reported by the agent, keyed by terminal id. */
  terminals: Record<string, TerminalState>;
  /** Bumped on every state change. */
  rev: number;
}

export function createSessionState(sessionId: string, cwd?: string): SessionState {
  return {
    sessionId,
    ...(cwd ? { cwd } : {}),
    cursors: {},
    commands: [],
    configOptions: [],
    entities: [],
    foreground: "unknown",
    notices: [],
    terminals: {},
    rev: 0,
  };
}

/** The fork cursor directly before `messageId`, if the agent offered one. */
export function forkCursorBefore(state: SessionState | undefined, messageId: string): SessionCursor | undefined {
  if (!state) return undefined;
  return Object.values(state.cursors).find(
    (cursor) => cursor.canFork && cursor.messageId === messageId && (cursor.position === undefined || cursor.position === "before"),
  );
}

const KNOWN_TOOL_STATUSES = new Set(["pending", "in_progress", "paused", "completed", "failed", "cancelled"]);

/** Display status for a tool call: omitted defaults to pending, unknown means running. */
export function effectiveToolStatus(status: string | undefined): string {
  if (status === undefined) return "pending";
  return KNOWN_TOOL_STATUSES.has(status) ? status : "in_progress";
}

export function entityKey(entity: SessionEntity): string {
  return entity.kind === "tool_call" ? `tool_call:${entity.id}` : entity.kind === "message" ? `${entity.type}:${entity.id}` : `unknown:${(entity.raw as { id?: string })?.id ?? ""}:${entity.sessionUpdate}`;
}

/** Human readable text of content blocks; non-text blocks become neutral placeholders. */
export function textOf(content: ContentBlock[] | undefined): string {
  return formatText(content, (label) => `[attachment: ${label || "Resource"}]`);
}

/**
 * Formats content with a caller-provided attachment marker. Display and export
 * code pass a localized marker; API and matching code use the neutral `textOf`.
 */
export function formatText(
  content: ContentBlock[] | undefined,
  attachment: (label: string) => string,
): string {
  if (!content) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block.text === "string") parts.push(block.text);
    else if (block.type === "image") parts.push("[image]");
    else if (block.type === "audio") parts.push("[audio]");
    else if (block.type === "resource_link") parts.push(attachment(resourceLabel(String(block.uri ?? ""))));
    else if (block.type === "resource") parts.push(attachment(resourceLabel(String((block.resource as { uri?: string })?.uri ?? ""))));
    else if (block.type === "skill") {
      const name = typeof block.name === "string" ? block.name : "";
      parts.push(name ? (name.startsWith("$") ? name : `$${name}`) : "[skill]");
    }
    else if (block.type === "diff") parts.push("[diff]");
    else parts.push(`[${block.type}]`);
  }
  return parts.join("");
}

/** A short, language-neutral name for an attached resource URI. */
export function resourceLabel(uri: string): string {
  if (!uri) return "";
  try {
    const path = new URL(uri).pathname;
    const name = decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
    return name.replace(/\.[A-Za-z0-9]+$/, "") || name || uri;
  } catch {
    return uri;
  }
}

export function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
