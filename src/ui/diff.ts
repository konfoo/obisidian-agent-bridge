// Rendering for ACP v2 tool-call diff content. The structured `changes` list is
// authoritative; the optional git patch text is shown when the agent provides it.

import { strings } from "../i18n";

export interface DiffChangeRecord {
  operation?: string;
  path?: string;
  oldPath?: string;
  [key: string]: unknown;
}

export interface DiffBlockRecord {
  type: string;
  changes?: DiffChangeRecord[];
  patch?: { format?: string; text?: string } | null;
  [key: string]: unknown;
}

export type PatchLineKind = "meta" | "hunk" | "add" | "remove" | "context";

export interface PatchLine {
  kind: PatchLineKind;
  text: string;
}

/** Classifies the lines of a git patch for display. Pure, so it can be tested directly. */
export function classifyPatch(patch: string): PatchLine[] {
  return patch.split("\n").map((text) => {
    if (text.startsWith("@@")) return { kind: "hunk", text };
    if (text.startsWith("+++") || text.startsWith("---") || text.startsWith("diff --git") || text.startsWith("index ")) {
      return { kind: "meta", text };
    }
    if (text.startsWith("+")) return { kind: "add", text };
    if (text.startsWith("-")) return { kind: "remove", text };
    return { kind: "context", text };
  });
}

export function isDiffBlock(block: { type: string }): block is DiffBlockRecord & { type: "diff" } {
  return block.type === "diff";
}

function baseName(path: string | undefined): string {
  if (!path) return "";
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

const MAX_LINES = 400;

/** Renders one diff block: the changed files, then the patch when present. */
export function renderDiffBlock(container: HTMLElement, block: DiffBlockRecord): void {
  const card = container.createDiv({ cls: "agent-bridge-diff" });
  const changes = block.changes ?? [];
  const heading = card.createDiv({ cls: "agent-bridge-diff-head" });
  for (const change of changes.slice(0, 5)) {
    const row = heading.createDiv({ cls: "agent-bridge-diff-file" });
    row.createSpan({ cls: "agent-bridge-diff-operation", text: change.operation ?? "modify" });
    const name = row.createSpan({ cls: "agent-bridge-diff-path", text: change.oldPath ? `${baseName(change.oldPath)} → ${baseName(change.path)}` : baseName(change.path) });
    name.setAttr("title", change.path ?? "");
  }
  if (changes.length > 5) heading.createDiv({ cls: "agent-bridge-diff-more", text: strings.diff.more(changes.length - 5) });

  const patch = block.patch?.text;
  if (typeof patch !== "string" || patch.length === 0) return;
  const lines = classifyPatch(patch);
  const pre = card.createEl("pre", { cls: "agent-bridge-diff-patch" });
  for (const line of lines.slice(0, MAX_LINES)) {
    const el = pre.createDiv({ cls: `agent-bridge-diff-line is-${line.kind}` });
    el.textContent = line.text.length > 0 ? line.text : " ";
  }
  if (lines.length > MAX_LINES) {
    pre.createDiv({ cls: "agent-bridge-diff-line is-meta", text: strings.diff.remainingLines(lines.length - MAX_LINES) });
  }
}
