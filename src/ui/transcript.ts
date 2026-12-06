import { textOf, type ContentBlock, type SessionEntity, type SessionState, type ToolCallEntity } from "../session/state";
import { strings } from "./strings";

export interface TranscriptMeta {
  agentName?: string;
  agentVersion?: string;
  exportedAt?: Date;
  /** Rewrites `[[Note]]` links, normally to a vault-wide path. */
  normalizeLinks?: (text: string) => string;
}

function isUserMessage(entity: SessionEntity): entity is Extract<SessionEntity, { kind: "message" }> {
  return entity.kind === "message" && entity.type === "user_message";
}

/** A tool call's text output, including diffs and terminal content. */
function toolCallMarkdown(entity: ToolCallEntity): string {
  const parts: string[] = [];
  for (const block of entity.content) {
    if (block.type === "diff") {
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
    if (block.type === "terminal" && typeof block.text === "string" && block.text.trim()) {
      parts.push(`\`\`\`\n${block.text.replace(/\s+$/, "")}\n\`\`\``);
      continue;
    }
    if (typeof block.text === "string" && block.text.trim()) parts.push(block.text);
  }
  return parts.join("\n\n");
}

/** User-visible text, excluding embedded resources and image blocks. */
function userMessageMarkdown(content: ContentBlock[] | undefined, normalize?: (text: string) => string): string {
  const visible = (content ?? []).filter(
    (block) => block.type !== "image" && block.type !== "resource" && block.type !== "resource_link",
  );
  const text = textOf(visible).trim();
  return normalize ? normalize(text) : text;
}

/** Markdown for one message or tool call. Returns an empty string for empty entities. */
export function entityMarkdown(entity: SessionEntity): string {
  if (entity.kind === "message") {
    if (entity.type === "agent_thought") return "";
    return textOf(entity.content).trim();
  }
  if (entity.kind === "tool_call") {
    const output = toolCallMarkdown(entity);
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
        : entityMarkdown(entity);
      if (!text) continue;
      const heading = entity.type === "user_message"
        ? strings.transcript.user
        : entity.type === "agent_message"
          ? strings.transcript.assistant
          : strings.transcript.message;
      parts.push(`## ${heading}\n\n${text}`);
    } else if (entity.kind === "tool_call") {
      const title = entity.title?.trim() || strings.tool.fallbackTitle;
      parts.push(`### ${strings.transcript.tool(title)}\n\n${entityMarkdown(entity)}`);
    }
  }
  return parts.join("\n\n");
}

function yaml(value: string): string {
  return JSON.stringify(value);
}

/** The whole session as a Markdown note, suitable for saving in the vault. */
export function sessionToMarkdown(state: SessionState, meta: TranscriptMeta = {}): string {
  const title = (state.title?.trim() || strings.transcript.untitled).replace(/\s+/g, " ");
  const exportedAt = meta.exportedAt ?? new Date();
  const frontmatter = [
    "---",
    `title: ${yaml(title)}`,
    `session: ${yaml(state.sessionId)}`,
    ...(state.cwd ? [`cwd: ${yaml(state.cwd)}`] : []),
    ...(meta.agentName
      ? [`agent: ${yaml([meta.agentName, meta.agentVersion].filter(Boolean).join(" "))}`]
      : []),
    `exported: ${yaml(exportedAt.toISOString())}`,
    "tags: [agent-bridge]",
    "---",
  ];
  const body: string[] = [`# ${title}`];
  let index = 0;
  while (index < state.entities.length) {
    const entity = state.entities[index];
    if (!entity) break;
    if (isUserMessage(entity)) {
      const bounds = turnRange(state.entities, entity.id);
      if (bounds) {
        const turn = turnMarkdown(state, entity.id, meta);
        if (turn) body.push(turn);
        index = bounds.end;
        continue;
      }
    }
    if (entity.kind === "tool_call") {
      const output = entityMarkdown(entity);
      const heading = entity.title?.trim() || strings.tool.fallbackTitle;
      body.push(`### ${strings.transcript.tool(heading)}\n\n${output}`);
    } else if (entity.kind === "message" && entity.type !== "agent_thought") {
      const text = entity.type === "user_message"
        ? userMessageMarkdown(entity.content, meta.normalizeLinks)
        : entityMarkdown(entity);
      if (text) {
        const heading = entity.type === "user_message"
          ? strings.transcript.user
          : entity.type === "agent_message"
            ? strings.transcript.assistant
            : strings.transcript.message;
        body.push(`## ${heading}\n\n${text}`);
      }
    }
    index += 1;
  }
  return `${frontmatter.join("\n")}\n\n${body.join("\n\n")}\n`;
}
