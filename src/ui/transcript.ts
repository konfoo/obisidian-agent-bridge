import {
  type ContentBlock,
  type SessionEntity,
  type SessionState,
  type TerminalState,
  type ToolCallEntity,
  classifyToolContent,
  decodeTerminalOutput,
} from "../session/state";
import { strings } from "../i18n";
import { exportTextOf } from "./message-text";
import { renderFileChanges, type ExportPathResolver, type RenderedFileChange } from "./export-changes";

export interface TranscriptMeta {
  agentName?: string;
  agentVersion?: string;
  startedAt?: Date;
  exportedAt?: Date;
  /** Rewrites `[[Note]]` links, normally to a vault-wide path. */
  normalizeLinks?: (text: string) => string;
  /** Resolves a reported file-change path for linking and diff eligibility. */
  resolvePath?: ExportPathResolver;
}

function isUserMessage(entity: SessionEntity): entity is Extract<SessionEntity, { kind: "message" }> {
  return entity.kind === "message" && entity.type === "user_message";
}

/** A tool call's text output, including diffs and terminal content. */
function toolCallMarkdown(entity: ToolCallEntity, terminals: Record<string, TerminalState> = {}): string {
  const parts: string[] = [];
  for (const item of entity.content) {
    const classified = classifyToolContent(item);
    if (classified.kind === "diff") {
      const block = classified.item;
      const patch = (block.patch as { text?: unknown } | null | undefined)?.text;
      if (typeof patch === "string" && patch.trim()) {
        parts.push(`\`\`\`diff\n${patch.replace(/\s+$/, "")}\n\`\`\``);
        continue;
      }
      const changes = Array.isArray(block.changes) ? block.changes : [];
      const files = changes
        .map((change) => {
          const record = change as { operation?: unknown; path?: unknown; oldPath?: unknown };
          const path = typeof record.path === "string" ? record.path : "";
          const oldPath = typeof record.oldPath === "string" ? record.oldPath : "";
          return oldPath && path ? `${oldPath} → ${path}` : path;
        })
        .filter(Boolean);
      if (files.length > 0) parts.push(files.map((file) => `- ${file}`).join("\n"));
      continue;
    }
    if (classified.kind === "terminal") {
      const output = decodeTerminalOutput(terminals[classified.terminalId]);
      if (output.trim()) {
        parts.push(`\`\`\`\n${output.replace(/\s+$/, "")}\n\`\`\``);
      }
      continue;
    }
    if (classified.kind === "content") {
      const text = exportTextOf([classified.block]);
      if (text.trim()) parts.push(text);
      continue;
    }
    parts.push(`[${classified.type}]`);
  }
  return parts.join("\n\n");
}

/** User-visible text, excluding embedded resources and image blocks. */
function userMessageMarkdown(content: ContentBlock[] | undefined, normalize?: (text: string) => string): string {
  const visible = (content ?? []).filter(
    (block) => block.type !== "image" && block.type !== "resource" && block.type !== "resource_link",
  );
  const text = exportTextOf(visible).trim();
  return normalize ? normalize(text) : text;
}

/** Markdown for one message or tool call. Returns an empty string for empty entities. */
export function entityMarkdown(entity: SessionEntity, terminals: Record<string, TerminalState> = {}): string {
  if (entity.kind === "message") {
    if (entity.type === "agent_thought") return "";
    return exportTextOf(entity.content).trim();
  }
  if (entity.kind === "tool_call") {
    const output = toolCallMarkdown(entity, terminals);
    return output || `（${strings.tool.fallbackTitle}）`;
  }
  return "";
}

/** Where a turn starts and ends. A turn ends just before the next user message. */
export function turnRange(entities: SessionEntity[], userMessageId: string): { start: number; end: number } | undefined {
  const start = entities.findIndex((entity) => isUserMessage(entity) && entity.id === userMessageId);
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < entities.length) {
    const entity = entities[end];
    if (!entity || isUserMessage(entity)) break;
    end += 1;
  }
  return { start, end };
}

/** Markdown for the conversation turn that starts with `userMessageId`. */
export function turnMarkdown(state: SessionState, userMessageId: string, meta: TranscriptMeta = {}): string {
  const bounds = turnRange(state.entities, userMessageId);
  if (!bounds) return "";
  const parts: string[] = [];
  for (const entity of state.entities.slice(bounds.start, bounds.end)) {
    if (entity.kind === "message") {
      if (entity.type === "agent_thought") continue;
      const text = entity.type === "user_message"
        ? userMessageMarkdown(entity.content, meta.normalizeLinks)
        : entityMarkdown(entity, state.terminals);
      if (!text) continue;
      const heading = entity.type === "user_message"
        ? strings.transcript.user
        : entity.type === "agent_message"
          ? strings.transcript.assistant
          : strings.transcript.message;
      parts.push(`## ${heading}\n\n${text}`);
    } else if (entity.kind === "tool_call") {
      const title = entity.title?.trim() || strings.tool.fallbackTitle;
      parts.push(`### ${strings.transcript.tool(title)}\n\n${entityMarkdown(entity, state.terminals)}`);
    }
  }
  return parts.join("\n\n");
}

function yaml(value: string): string {
  return JSON.stringify(value);
}

function localDate(value: Date): string {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-");
}

function projectName(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const parts = cwd.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || undefined;
}

function configValue(state: SessionState, configId: string | undefined, category: string): string | undefined {
  const option = configId
    ? state.configOptions.find((candidate) => candidate.configId === configId)
    : undefined;
  const resolved = option ?? state.configOptions.find((candidate) => candidate.category === category);
  return typeof resolved?.currentValue === "string" ? resolved.currentValue : undefined;
}

function statusOf(state: SessionState): string | undefined {
  if (state.foreground === "running") return "in_progress";
  if (state.foreground === "requires_action") return "waiting";
  switch (state.stopReason) {
    case "end_turn":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "error":
      return "error";
    case "refusal":
      return "refused";
    case "max_tokens":
      return "max_tokens";
    default:
      return undefined;
  }
}

function frontmatterUsage(state: SessionState): string[] {
  const lines: string[] = [];
  const total = state.usage?.total;
  if (total) {
    lines.push(`tokens_total: ${total.totalTokens}`);
    const optional: [string, number | undefined][] = [
      ["tokens_input_uncached", total.inputTokens],
      ["tokens_cached_read", total.cachedReadTokens],
      ["tokens_cached_write", total.cachedWriteTokens],
      ["tokens_output", total.outputTokens],
      ["tokens_thought", total.thoughtTokens],
    ];
    for (const [key, value] of optional) {
      if (value !== undefined) lines.push(`${key}: ${value}`);
    }
  }
  const cost = state.usage?.cost;
  if (cost) {
    lines.push(`cost_amount: ${cost.amount}`);
    lines.push(`cost_currency: ${yaml(cost.currency)}`);
  }
  return lines;
}

/** The whole session as a Markdown note, suitable for saving in the vault. */
export function sessionToMarkdown(state: SessionState, meta: TranscriptMeta = {}): string {
  const title = (state.title?.trim() || strings.transcript.untitled).replace(/\s+/g, " ");
  const exportedAt = meta.exportedAt ?? new Date();
  const startedAt = meta.startedAt instanceof Date && !Number.isNaN(meta.startedAt.getTime())
    ? meta.startedAt
    : exportedAt;
  const project = projectName(state.cwd);
  const modelId = configValue(state, undefined, "model");
  const mode = configValue(state, undefined, "mode");
  const collaborationMode = configValue(state, "collaboration_mode", "collaboration_mode");
  const status = statusOf(state);
  const turns = state.entities.filter(
    (entity) => entity.kind === "message" && entity.type === "user_message",
  ).length;
  const frontmatter = [
    "---",
    `title: ${yaml(title)}`,
    `session: ${yaml(state.sessionId)}`,
    "type: agent-session",
    `date: ${localDate(startedAt)}`,
    `started: ${yaml(startedAt.toISOString())}`,
    ...(project ? [`project: ${yaml(project)}`] : []),
    ...(state.cwd ? [`cwd: ${yaml(state.cwd)}`] : []),
    ...(meta.agentName
      ? [`agent: ${yaml([meta.agentName, meta.agentVersion].filter(Boolean).join(" "))}`]
      : []),
    ...(modelId ? [`model_id: ${yaml(modelId)}`] : []),
    ...(mode ? [`mode: ${yaml(mode)}`] : []),
    ...(collaborationMode
      ? [
        `collaboration_mode: ${yaml(collaborationMode)}`,
        `plan_mode: ${collaborationMode.toLowerCase() === "plan"}`,
      ]
      : []),
    ...(status ? [`status: ${yaml(status)}`] : []),
    `turns: ${turns}`,
    ...frontmatterUsage(state),
    `exported: ${yaml(exportedAt.toISOString())}`,
    "tags: [agent-bridge]",
    "---",
  ];
  const body: string[] = [`# ${title}`];
  let pendingFileChanges: RenderedFileChange[] = [];
  const flushFileChanges = (): void => {
    if (pendingFileChanges.length === 0) return;
    let list = "";
    pendingFileChanges.forEach((item, index) => {
      if (index > 0) {
        const previous = pendingFileChanges[index - 1]!;
        list += previous.hasCallout || item.hasCallout ? "\n\n" : "\n";
      }
      list += item.markdown;
    });
    body.push(`## ${strings.transcript.fileChanges}\n\n${list}`);
    pendingFileChanges = [];
  };

  for (const entity of state.entities) {
    if (entity.kind === "message") {
      if (entity.type === "agent_thought") continue;
      const text = entity.type === "user_message"
        ? userMessageMarkdown(entity.content, meta.normalizeLinks)
        : exportTextOf(entity.content).trim();
      if (!text) continue;
      flushFileChanges();
      const heading = entity.type === "user_message"
        ? strings.transcript.user
        : entity.type === "agent_message"
          ? strings.transcript.assistant
          : strings.transcript.message;
      body.push(`## ${heading}\n\n${text}`);
      continue;
    }
    if (entity.kind === "tool_call") {
      const items = renderFileChanges(entity, meta.resolvePath);
      if (items.length > 0) pendingFileChanges.push(...items);
    }
  }
  flushFileChanges();
  return `${frontmatter.join("\n")}\n\n${body.join("\n\n")}\n`;
}
