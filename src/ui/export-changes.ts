import { strings } from "../i18n";
import { classifyToolContent, type ToolCallEntity } from "../session/state";
import type { DiffBlockRecord, DiffChangeRecord } from "./diff";

export interface ExportPathResolution {
  kind: "note" | "other";
  linkPath?: string;
}

export type ExportPathResolver = (reportedPath: string) => ExportPathResolution;

export interface RenderedFileChange {
  markdown: string;
  hasCallout: boolean;
}

interface FileChangeEntry {
  operation: string;
  path?: string;
  oldPath?: string;
  sourceOnly: boolean;
  blocks: DiffBlockRecord[];
}

const MAX_DIFF_LINES = 400;
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(?: .*)?$/;
const PATCH_METADATA_PREFIXES = [
  "diff --git ",
  "index ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "dissimilarity index ",
  "rename from ",
  "rename to ",
  "copy from ",
  "copy to ",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function normalizeIdentifier(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
}

function pathIdentity(path: string): string {
  return path.replace(/\\/g, "/");
}

function diffBlocksOf(entity: ToolCallEntity): DiffBlockRecord[] {
  const blocks: DiffBlockRecord[] = [];
  for (const item of entity.content) {
    const classified = classifyToolContent(item);
    if (classified.kind === "diff") blocks.push(classified.item as DiffBlockRecord);
  }
  return blocks;
}

function isFileChangeCall(entity: ToolCallEntity, blocks: DiffBlockRecord[]): boolean {
  if (blocks.length > 0) return true;
  const kind = normalizeIdentifier(entity.toolKind);
  return kind === "edit" || kind === "delete" || kind === "move";
}

function derivedOperation(entity: ToolCallEntity): string {
  const kind = normalizeIdentifier(entity.toolKind);
  if (kind === "delete") return "delete";
  if (kind === "move") return "move";
  return "modify";
}

function locationPaths(entity: ToolCallEntity): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown): void => {
    const path = nonEmptyString(value);
    if (!path) return;
    const identity = pathIdentity(path);
    if (seen.has(identity)) return;
    seen.add(identity);
    paths.push(path);
  };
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

function allReportedPaths(entity: ToolCallEntity, blocks: DiffBlockRecord[]): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown): void => {
    const path = nonEmptyString(value);
    if (!path) return;
    const identity = pathIdentity(path);
    if (seen.has(identity)) return;
    seen.add(identity);
    paths.push(path);
  };
  for (const block of blocks) {
    const changes = Array.isArray(block.changes) ? block.changes : [];
    for (const change of changes) {
      if (!isRecord(change)) continue;
      add(change.path);
      add(change.oldPath);
    }
  }
  for (const path of locationPaths(entity)) add(path);
  return paths;
}

function entriesOf(entity: ToolCallEntity, blocks: DiffBlockRecord[]): FileChangeEntry[] {
  const fallbackOperation = derivedOperation(entity);
  const reportedLocations = locationPaths(entity);
  const entries: FileChangeEntry[] = [];
  const named = new Set<string>();

  for (const block of blocks) {
    const changes = Array.isArray(block.changes) ? block.changes : [];
    for (const rawChange of changes) {
      if (!isRecord(rawChange)) continue;
      const change = rawChange as DiffChangeRecord;
      const operation = nonEmptyString(change.operation) ?? fallbackOperation;
      const destination = nonEmptyString(change.path);
      const reportedOld = nonEmptyString(change.oldPath);
      const path = destination ?? reportedOld ?? reportedLocations[0];
      const sourceOnly = !destination && Boolean(reportedOld);
      if (path) named.add(pathIdentity(path));
      if (reportedOld) named.add(pathIdentity(reportedOld));
      entries.push({
        operation,
        path,
        oldPath: sourceOnly ? undefined : reportedOld,
        sourceOnly,
        blocks,
      });
    }
  }

  for (const path of reportedLocations) {
    if (named.has(pathIdentity(path))) continue;
    named.add(pathIdentity(path));
    entries.push({
      operation: fallbackOperation,
      path,
      oldPath: undefined,
      sourceOnly: false,
      blocks,
    });
  }

  if (entries.length === 0) {
    entries.push({
      operation: fallbackOperation,
      path: undefined,
      oldPath: undefined,
      sourceOnly: false,
      blocks,
    });
  }
  return entries;
}

function operationKey(operation: string): string {
  return operation.trim().toLowerCase();
}

function localizeOperation(operation: string): string {
  const key = operationKey(operation);
  const catalogKey = key === "add" ? "create" : key;
  const operations = strings.activity.operations as Record<string, string>;
  return operations[catalogKey] ?? operation;
}

function blockMatchesEntry(
  block: DiffBlockRecord,
  entry: FileChangeEntry,
  entity: ToolCallEntity,
  reportedPaths: string[],
): boolean {
  if (!entry.path) return false;
  const entryIdentity = pathIdentity(entry.path);
  const fallbackOperation = derivedOperation(entity);
  const changes = Array.isArray(block.changes) ? block.changes : [];
  if (changes.length > 0) {
    for (const rawChange of changes) {
      if (!isRecord(rawChange)) return false;
      const change = rawChange as DiffChangeRecord;
      const path = nonEmptyString(change.path) ?? nonEmptyString(change.oldPath);
      if (!path || pathIdentity(path) !== entryIdentity) return false;
      const operation = operationKey(nonEmptyString(change.operation) ?? fallbackOperation);
      if (operation !== "modify") return false;
    }
    return true;
  }
  return reportedPaths.length === 1 && pathIdentity(reportedPaths[0]!) === entryIdentity;
}

function isInterpretablePatch(text: string): boolean {
  if (typeof text !== "string" || text.trim().length === 0) return false;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length === 0) return false;
  let inHunk = false;
  let hunkHeaders = 0;
  let bodyLines = 0;
  for (const line of lines) {
    if (line.startsWith("@@")) {
      if (!HUNK_HEADER.test(line)) return false;
      inHunk = true;
      hunkHeaders += 1;
      continue;
    }
    const metadata = line.startsWith("--- ")
      || line.startsWith("+++ ")
      || PATCH_METADATA_PREFIXES.some((prefix) => line.startsWith(prefix));
    if (!inHunk) {
      if (metadata) continue;
      return false;
    }
    if (PATCH_METADATA_PREFIXES.some((prefix) => line.startsWith(prefix))) {
      inHunk = false;
      continue;
    }
    if (line.startsWith(" ") || line.startsWith("+") || line.startsWith("-")) {
      if (!line.startsWith("--- ") && !line.startsWith("+++ ")) bodyLines += 1;
      continue;
    }
    if (line.startsWith("\\")) continue;
    return false;
  }
  return hunkHeaders > 0 && bodyLines > 0;
}

function maxBacktickRun(lines: string[]): number {
  let longest = 0;
  for (const line of lines) {
    const runs = line.match(/`+/g);
    if (!runs) continue;
    for (const run of runs) longest = Math.max(longest, run.length);
  }
  return longest;
}

function renderCallout(patch: string): string {
  const lines = patch.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const visible = lines.slice(0, MAX_DIFF_LINES);
  const omitted = Math.max(0, lines.length - visible.length);
  const fence = "`".repeat(Math.max(3, maxBacktickRun(visible) + 1));
  const callout: string[] = [
    `> [!diff]- ${strings.transcript.diffTitle}`,
    `> ${fence}diff`,
    ...visible.map((line) => (line.length > 0 ? `> ${line}` : ">")),
    `> ${fence}`,
  ];
  if (omitted > 0) callout.push(`> ${strings.transcript.diffOmitted(omitted)}`);
  return callout.map((line) => `  ${line}`).join("\n");
}

function inlineCode(text: string): string {
  const runs = text.match(/`+/g) ?? [];
  const longest = runs.reduce((length, run) => Math.max(length, run.length), 0);
  const fence = "`".repeat(longest + 1);
  const needsPadding = text.startsWith("`")
    || text.endsWith("`")
    || (text.startsWith(" ") && text.endsWith(" ") && text.trim().length > 0);
  return needsPadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function formatDestination(
  path: string,
  operation: string,
  resolution?: ExportPathResolution,
): string {
  if (operationKey(operation) === "delete") return inlineCode(path);
  if (resolution?.kind === "note" && nonEmptyString(resolution.linkPath)) {
    return `[[${resolution.linkPath}]]`;
  }
  return inlineCode(path);
}

function eligiblePatches(
  entry: FileChangeEntry,
  entity: ToolCallEntity,
  reportedPaths: string[],
  resolution: ExportPathResolution | undefined,
  usedBlocks: Set<DiffBlockRecord>,
): string[] {
  if (operationKey(entry.operation) !== "modify") return [];
  if (!entry.path || entry.sourceOnly) return [];
  if (resolution?.kind !== "note") return [];
  const patches: string[] = [];
  for (const block of entry.blocks) {
    if (usedBlocks.has(block)) continue;
    if (!blockMatchesEntry(block, entry, entity, reportedPaths)) continue;
    const text = typeof block.patch?.text === "string" ? block.patch.text : undefined;
    if (!text || !isInterpretablePatch(text)) continue;
    usedBlocks.add(block);
    patches.push(text);
  }
  return patches;
}

export function renderFileChanges(
  entity: ToolCallEntity,
  resolvePath?: ExportPathResolver,
): RenderedFileChange[] {
  const blocks = diffBlocksOf(entity);
  if (!isFileChangeCall(entity, blocks)) return [];
  const reportedPaths = allReportedPaths(entity, blocks);
  const rendered: RenderedFileChange[] = [];
  const usedBlocks = new Set<DiffBlockRecord>();
  for (const entry of entriesOf(entity, blocks)) {
    const operation = localizeOperation(entry.operation);
    const isDelete = operationKey(entry.operation) === "delete";
    const resolution = entry.path && !entry.sourceOnly && !isDelete
      ? resolvePath?.(entry.path)
      : undefined;
    const pathMarkdown = entry.path
      ? entry.sourceOnly
        ? inlineCode(entry.path)
        : entry.oldPath && pathIdentity(entry.oldPath) !== pathIdentity(entry.path)
          ? `${inlineCode(entry.oldPath)} → ${formatDestination(entry.path, entry.operation, resolution)}`
          : formatDestination(entry.path, entry.operation, resolution)
      : undefined;
    const label = pathMarkdown
      ? `${operation} ${pathMarkdown}`
      : strings.activity.fileChangeFallback;
    const patches = pathMarkdown
      ? eligiblePatches(entry, entity, reportedPaths, resolution, usedBlocks)
      : [];
    if (patches.length === 0) {
      rendered.push({ markdown: `- ${label}`, hasCallout: false });
      continue;
    }
    const callouts = patches.map(renderCallout);
    rendered.push({
      markdown: `- ${label}\n\n${callouts.join("\n\n")}`,
      hasCallout: true,
    });
  }
  return rendered;
}
