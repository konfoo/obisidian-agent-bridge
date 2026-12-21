import { strings } from "../i18n";
import {
  classifyToolContent,
  effectiveToolStatus,
  entityKey,
  type MessageEntity,
  type SessionEntity,
  type SessionState,
  type ToolCallEntity,
} from "../session/state";
import type { DiffBlockRecord, DiffChangeRecord } from "./diff";
import { displayTextOf } from "./message-text";

/** Precise work categories used for summary counts. */
export type ActivityCategory = "fileChange" | "command" | "webSearch" | "skill" | "tool";

export interface ActivityCounts {
  files: number;
  commands: number;
  webSearches: number;
  skills: number;
  tools: number;
}

export interface ActivitySummary {
  counts: ActivityCounts;
  failedCount: number;
  running: boolean;
  label: string;
  accessibleLabel: string;
}

export interface TimelineEntityNode {
  kind: "entity";
  key: string;
  entity: SessionEntity;
}

export interface ReasoningActivityRow {
  kind: "reasoning";
  key: string;
  thoughtCount: number;
  entities: MessageEntity[];
  label: string;
}

export interface FileActivityRow {
  kind: "file";
  key: string;
  path?: string;
  operation?: string;
  rawOperation?: string;
  label: string;
  diffs: DiffBlockRecord[];
}

export interface FilesActivityRow {
  kind: "files";
  key: string;
  files: FileActivityRow[];
  /** Reported blocks that cover several files and cannot be split safely. */
  combinedDiffs: DiffBlockRecord[];
}

export interface CallActivityRow {
  kind: "call";
  key: string;
  category: Exclude<ActivityCategory, "fileChange">;
  entity: ToolCallEntity;
  title: string;
  /** Full command text for command rows, or a localized fallback. */
  command?: string;
}

export type ActivityRow = ReasoningActivityRow | FilesActivityRow | CallActivityRow;

export interface ActivityNode {
  kind: "activity";
  key: string;
  thoughtsOnly: boolean;
  summary: ActivitySummary;
  rows: ActivityRow[];
}

export type ActivityTimelineNode = TimelineEntityNode | ActivityNode;

const WEB_SEARCH_IDENTIFIERS = new Set([
  "web_search",
  "websearch",
  "internet_search",
  "google_search",
]);
const SKILL_IDENTIFIERS = new Set([
  "skill",
  "load_skill",
  "skill_load",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function trimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeIdentifier(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function diffBlocksOf(entity: ToolCallEntity): DiffBlockRecord[] {
  const blocks: DiffBlockRecord[] = [];
  for (const item of entity.content) {
    const classified = classifyToolContent(item);
    if (classified.kind === "diff") blocks.push(classified.item as DiffBlockRecord);
  }
  return blocks;
}

function hasTerminalContent(entity: ToolCallEntity): boolean {
  return entity.content.some((item) => classifyToolContent(item).kind === "terminal");
}

function toolIdentifiers(entity: ToolCallEntity): string[] {
  const identifiers: string[] = [];
  const add = (value: unknown): void => {
    const normalized = normalizeIdentifier(value);
    if (normalized && !identifiers.includes(normalized)) identifiers.push(normalized);
  };
  add(entity.toolKind);
  add(entity.raw.toolName);
  add(entity.raw.name);
  const rawInput = isRecord(entity.raw.rawInput) ? entity.raw.rawInput : undefined;
  if (rawInput) {
    add(rawInput.type);
    add(rawInput.action);
  }
  // A title only identifies a category when the whole title is a known identifier.
  add(entity.title);
  return identifiers;
}

/** Normalizes path separators for comparison while keeping the reported label elsewhere. */
export function pathIdentity(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Unique reported file paths for one call, in first-seen order. */
export function reportedFilePaths(entity: ToolCallEntity): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value !== "string" || value.trim().length === 0) return;
    const identity = pathIdentity(value);
    if (seen.has(identity)) return;
    seen.add(identity);
    paths.push(value);
  };
  for (const block of diffBlocksOf(entity)) {
    const changes = Array.isArray(block.changes) ? block.changes : [];
    for (const change of changes) {
      add(nonEmptyString(change?.path) ?? nonEmptyString(change?.oldPath));
    }
  }
  if (Array.isArray(entity.raw.locations)) {
    for (const location of entity.raw.locations) {
      if (isRecord(location)) add(location.path);
    }
  }
  const rawInput = isRecord(entity.raw.rawInput) ? entity.raw.rawInput : undefined;
  if (rawInput) {
    add(rawInput.path);
    add(rawInput.file_path);
  }
  return paths;
}

/**
 * Classifies one call using explicit protocol evidence only: command, then
 * file change, then explicit web-search or skill identifiers.
 */
export function classifyToolCall(entity: ToolCallEntity): ActivityCategory {
  const kind = normalizeIdentifier(entity.toolKind);
  if (hasTerminalContent(entity) || kind === "execute") return "command";
  if (
    diffBlocksOf(entity).length > 0
    || kind === "edit"
    || kind === "delete"
    || kind === "move"
  ) {
    return "fileChange";
  }
  for (const identifier of toolIdentifiers(entity)) {
    if (WEB_SEARCH_IDENTIFIERS.has(identifier)) return "webSearch";
    if (SKILL_IDENTIFIERS.has(identifier)) return "skill";
  }
  return "tool";
}

function localizeOperation(operation: string): string {
  const key = operation.trim().toLowerCase();
  const operations = strings.activity.operations as Record<string, string>;
  return operations[key] ?? operation;
}

function changePath(change: DiffChangeRecord): string | undefined {
  return nonEmptyString(change.path) ?? nonEmptyString(change.oldPath);
}

function operationForPath(entity: ToolCallEntity, identity: string): string | undefined {
  for (const block of diffBlocksOf(entity)) {
    const changes = Array.isArray(block.changes) ? block.changes : [];
    for (const change of changes) {
      const path = change ? changePath(change) : undefined;
      if (!path || pathIdentity(path) !== identity) continue;
      const operation = change ? trimmedString(change.operation) : undefined;
      if (operation) return operation;
    }
  }
  const kind = normalizeIdentifier(entity.toolKind);
  if (kind === "delete") return "delete";
  if (kind === "move") return "move";
  if (kind === "edit") return "modify";
  return undefined;
}

/** The single path a reported block safely belongs to, if any. */
function attributedPath(block: DiffBlockRecord): { identity: string; display: string } | undefined {
  const changes = Array.isArray(block.changes) ? block.changes : [];
  if (changes.length === 0) return undefined;
  let identity: string | undefined;
  let display: string | undefined;
  for (const change of changes) {
    const path = change ? changePath(change) : undefined;
    if (!path) return undefined;
    const next = pathIdentity(path);
    if (identity === undefined) {
      identity = next;
      display = path;
    } else if (identity !== next) {
      return undefined;
    }
  }
  return identity !== undefined && display !== undefined ? { identity, display } : undefined;
}

function hasRenderableDiff(block: DiffBlockRecord): boolean {
  const changes = Array.isArray(block.changes) ? block.changes : [];
  const patch = typeof block.patch?.text === "string" ? block.patch.text : "";
  return changes.length > 0 || patch.length > 0;
}

function buildFileList(listKey: string, calls: ToolCallEntity[]): FilesActivityRow {
  const files: FileActivityRow[] = [];
  const byIdentity = new Map<string, FileActivityRow>();
  const combinedDiffs: DiffBlockRecord[] = [];

  const ensureFile = (displayPath: string, operationSource?: ToolCallEntity): FileActivityRow => {
    const identity = pathIdentity(displayPath);
    const existing = byIdentity.get(identity);
    if (existing) return existing;
    const rawOperation = operationSource ? operationForPath(operationSource, identity) : undefined;
    const effectiveRaw = rawOperation ?? "modify";
    const operation = localizeOperation(effectiveRaw);
    const row: FileActivityRow = {
      kind: "file",
      key: `${listKey}:file:${identity}`,
      path: displayPath,
      operation,
      rawOperation: effectiveRaw,
      label: `${operation} ${displayPath}`,
      diffs: [],
    };
    byIdentity.set(identity, row);
    files.push(row);
    return row;
  };

  for (const call of calls) {
    const paths = reportedFilePaths(call);
    for (const path of paths) ensureFile(path, call);

    for (const block of diffBlocksOf(call)) {
      if (!hasRenderableDiff(block)) continue;
      const attribution = attributedPath(block);
      if (attribution) {
        const row = ensureFile(attribution.display, call);
        row.diffs.push(block);
      } else {
        combinedDiffs.push(block);
      }
    }

    if (paths.length === 0) {
      files.push({
        kind: "file",
        key: `${listKey}:pathless:${entityKey(call)}`,
        label: strings.activity.fileChangeFallback,
        diffs: [],
      });
    }
  }

  return { kind: "files", key: listKey, files, combinedDiffs };
}

function callRow(
  entity: ToolCallEntity,
  category: Exclude<ActivityCategory, "fileChange">,
): CallActivityRow {
  const title = trimmedString(entity.title) ?? strings.tool.fallbackTitle;
  if (category === "command") {
    const rawInput = isRecord(entity.raw.rawInput) ? entity.raw.rawInput : undefined;
    const command = nonEmptyString(rawInput?.command)
      ?? trimmedString(entity.title)
      ?? strings.activity.commandFallback;
    return {
      kind: "call",
      key: entityKey(entity),
      category,
      entity,
      title,
      command,
    };
  }
  return { kind: "call", key: entityKey(entity), category, entity, title };
}

function buildRows(entities: SessionEntity[]): ActivityRow[] {
  const rows: ActivityRow[] = [];
  let thoughts: MessageEntity[] = [];
  let fileCalls: ToolCallEntity[] = [];

  const flushThoughts = (): void => {
    if (thoughts.length === 0) return;
    const first = thoughts[0]!;
    rows.push({
      kind: "reasoning",
      key: `thoughts:${entityKey(first)}`,
      thoughtCount: thoughts.length,
      entities: thoughts,
      label: strings.activity.thoughts(thoughts.length),
    });
    thoughts = [];
  };
  const flushFiles = (): void => {
    if (fileCalls.length === 0) return;
    const first = fileCalls[0]!;
    rows.push(buildFileList(`files:${entityKey(first)}`, fileCalls));
    fileCalls = [];
  };

  for (const entity of entities) {
    if (entity.kind === "message" && entity.type === "agent_thought") {
      flushFiles();
      thoughts.push(entity);
      continue;
    }
    if (entity.kind !== "tool_call") continue;
    const category = classifyToolCall(entity);
    if (category === "fileChange") {
      flushThoughts();
      fileCalls.push(entity);
    } else {
      flushThoughts();
      flushFiles();
      rows.push(callRow(entity, category));
    }
  }
  flushThoughts();
  flushFiles();
  return rows;
}

function summarize(
  entities: SessionEntity[],
  thoughtsOnly: boolean,
  isFinalActivity: boolean,
  session: SessionState,
): ActivitySummary {
  const counts: ActivityCounts = { files: 0, commands: 0, webSearches: 0, skills: 0, tools: 0 };
  const fileIdentities = new Set<string>();
  let pathlessFiles = 0;
  let failedCount = 0;
  let activeTool = false;
  let thoughtCount = 0;

  for (const entity of entities) {
    if (entity.kind === "message" && entity.type === "agent_thought") {
      thoughtCount += 1;
      continue;
    }
    if (entity.kind !== "tool_call") continue;
    const status = effectiveToolStatus(entity.status);
    if (status === "failed") failedCount += 1;
    if (status === "in_progress" || status === "paused") activeTool = true;
    switch (classifyToolCall(entity)) {
      case "command":
        counts.commands += 1;
        break;
      case "fileChange": {
        const paths = reportedFilePaths(entity);
        if (paths.length === 0) {
          pathlessFiles += 1;
        } else {
          for (const path of paths) fileIdentities.add(pathIdentity(path));
        }
        break;
      }
      case "webSearch":
        counts.webSearches += 1;
        break;
      case "skill":
        counts.skills += 1;
        break;
      case "tool":
        counts.tools += 1;
        break;
    }
  }
  counts.files = fileIdentities.size + pathlessFiles;

  const running = activeTool
    || (isFinalActivity && (session.foreground === "running" || session.foreground === "requires_action"));

  const parts: string[] = [];
  if (thoughtsOnly) {
    parts.push(strings.activity.thoughts(thoughtCount));
  } else {
    if (counts.files > 0) parts.push(strings.activity.files(counts.files));
    if (counts.commands > 0) parts.push(strings.activity.commands(counts.commands));
    if (counts.webSearches > 0) parts.push(strings.activity.webSearches(counts.webSearches));
    if (counts.skills > 0) parts.push(strings.activity.skills(counts.skills));
    if (counts.tools > 0) parts.push(strings.activity.tools(counts.tools));
  }
  if (failedCount > 0) parts.push(strings.activity.failed(failedCount));
  const label = parts.join(" · ");
  const accessibleLabel = running
    ? (label ? `${label} · ${strings.activity.running}` : strings.activity.running)
    : label;

  return { counts, failedCount, running, label, accessibleLabel };
}

function isBoundary(entity: SessionEntity): boolean {
  if (entity.kind !== "message") return false;
  if (entity.type === "user_message") return true;
  if (entity.type === "agent_message" || entity.type === "session_message") {
    return displayTextOf(entity.content).trim().length > 0;
  }
  return false;
}

function isActivityEntity(entity: SessionEntity): boolean {
  return entity.kind === "tool_call"
    || (entity.kind === "message" && entity.type === "agent_thought");
}

type BuiltActivityNode = Omit<ActivityNode, "summary"> & { entities: SessionEntity[] };

/** Ordered timeline nodes for entities, with contiguous agent work grouped. */
export function activityTimeline(session: SessionState | undefined): ActivityTimelineNode[] {
  if (!session) return [];
  const built: Array<TimelineEntityNode | BuiltActivityNode> = [];
  let run: SessionEntity[] = [];

  const flushRun = (): void => {
    if (run.length === 0) return;
    const first = run[0]!;
    const rows = buildRows(run);
    built.push({
      kind: "activity",
      key: `activity:${entityKey(first)}`,
      thoughtsOnly: !run.some((entity) => entity.kind === "tool_call"),
      rows,
      entities: run,
    });
    run = [];
  };

  for (const entity of session.entities) {
    if (isBoundary(entity)) {
      flushRun();
      built.push({ kind: "entity", key: entityKey(entity), entity });
      continue;
    }
    if (isActivityEntity(entity)) run.push(entity);
  }
  flushRun();

  // Only the latest activity in the current foreground turn (since the last
  // user message) carries the session's running state. An earlier turn's
  // group must not start spinning again when a new turn begins.
  let finalActivityIndex = -1;
  for (let index = built.length - 1; index >= 0; index -= 1) {
    if (built[index]?.kind === "activity") {
      finalActivityIndex = index;
      break;
    }
  }
  let lastUserBoundaryIndex = -1;
  for (let index = built.length - 1; index >= 0; index -= 1) {
    const node = built[index];
    if (node?.kind === "entity" && node.entity.kind === "message" && node.entity.type === "user_message") {
      lastUserBoundaryIndex = index;
      break;
    }
  }
  const currentTurnActivityIndex = finalActivityIndex > lastUserBoundaryIndex ? finalActivityIndex : -1;

  return built.map((node, index): ActivityTimelineNode => {
    if (node.kind === "entity") return node;
    return {
      kind: "activity",
      key: node.key,
      thoughtsOnly: node.thoughtsOnly,
      rows: node.rows,
      summary: summarize(
        node.entities,
        node.thoughtsOnly,
        index === currentTurnActivityIndex,
        session,
      ),
    };
  });
}

/** All disclosure keys represented by the timeline, for open-state retention. */
export function disclosureKeys(nodes: readonly ActivityTimelineNode[]): string[] {
  const keys = new Set<string>();
  for (const node of nodes) {
    if (node.kind !== "activity") continue;
    keys.add(node.key);
    for (const row of node.rows) {
      keys.add(row.key);
      if (row.kind === "files") {
        for (const file of row.files) keys.add(file.key);
      }
    }
  }
  return [...keys];
}
