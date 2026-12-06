export interface WikiLink {
  raw: string;
  target: string;
  alias?: string;
  /** `#heading` or `^block` is present; these are not supported as references. */
  subpath?: string;
  start: number;
  end: number;
}

interface Range {
  start: number;
  end: number;
}

/** Ranges occupied by fenced code blocks and inline code spans. */
export function codeRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let offset = 0;
  let fence: { marker: string; start: number } | undefined;
  for (const line of text.split("\n")) {
    const lineStart = offset;
    const lineEnd = offset + line.length;
    const trimmed = line.trimStart();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      const marker = fenceMatch?.[1] ?? "";
      if (marker && marker[0] === fence.marker[0] && marker.length >= fence.marker.length) {
        ranges.push({ start: fence.start, end: lineEnd });
        fence = undefined;
      }
    } else if (fenceMatch) {
      fence = { marker: fenceMatch[1] ?? "```", start: lineStart };
    } else {
      const inline = /(`+)([^`]*?)\1/g;
      for (let match = inline.exec(line); match; match = inline.exec(line)) {
        ranges.push({ start: lineStart + match.index, end: lineStart + match.index + match[0].length });
      }
    }
    offset = lineEnd + 1;
  }
  if (fence) ranges.push({ start: fence.start, end: text.length });
  return ranges;
}

export function isInsideCode(text: string, index: number): boolean {
  return codeRanges(text).some((range) => index >= range.start && index < range.end);
}

function isInsideRanges(ranges: Range[], index: number): boolean {
  return ranges.some((range) => index >= range.start && index < range.end);
}

function parseInner(inner: string): Pick<WikiLink, "target" | "alias" | "subpath"> | undefined {
  const aliasAt = inner.indexOf("|");
  const beforeAlias = aliasAt >= 0 ? inner.slice(0, aliasAt) : inner;
  const alias = aliasAt >= 0 ? inner.slice(aliasAt + 1).trim() || undefined : undefined;
  const subpathAt = beforeAlias.search(/[#^]/);
  const targetPart = subpathAt >= 0 ? beforeAlias.slice(0, subpathAt) : beforeAlias;
  const target = targetPart.trim();
  if (!target) return undefined;
  return {
    target,
    ...(alias ? { alias } : {}),
    ...(subpathAt >= 0 ? { subpath: beforeAlias.slice(subpathAt) } : {}),
  };
}

/** Note links (`[[...]]`) outside code and excluding image embeds (`![[...]]`). */
export function extractWikiLinks(text: string): WikiLink[] {
  const ranges = codeRanges(text);
  const links: WikiLink[] = [];
  const pattern = /\[\[([^\]\n]+)\]\]/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (text[match.index - 1] === "!") continue;
    if (isInsideRanges(ranges, match.index)) continue;
    const parsed = parseInner(match[1] ?? "");
    if (!parsed) continue;
    links.push({ raw: match[0], ...parsed, start: match.index, end: pattern.lastIndex });
  }
  return links;
}

export interface ImageTarget {
  target: string;
  kind: "wiki" | "markdown";
}

/** Image embeds inside a note. Resolution against the vault is the caller's job. */
export function extractImageTargets(markdown: string): ImageTarget[] {
  const ranges = codeRanges(markdown);
  const targets: ImageTarget[] = [];
  const wiki = /!\[\[([^\]\n]+)\]\]/g;
  for (let match = wiki.exec(markdown); match; match = wiki.exec(markdown)) {
    if (isInsideRanges(ranges, match.index)) continue;
    const parsed = parseInner(match[1] ?? "");
    if (parsed && !parsed.subpath) targets.push({ target: parsed.target, kind: "wiki" });
  }
  const markdownImage = /!\[[^\]\n]*\]\(([^)\n]+)\)/g;
  for (let match = markdownImage.exec(markdown); match; match = markdownImage.exec(markdown)) {
    if (isInsideRanges(ranges, match.index)) continue;
    const raw = (match[1] ?? "").trim().replace(/^<|>$/g, "").split(/\s+/)[0] ?? "";
    if (!raw || /^(?:https?:|data:)/i.test(raw)) continue;
    targets.push({ target: raw, kind: "markdown" });
  }
  return targets;
}

/** Rewrites note links through `resolve`; unresolved links stay as they are. */
export function replaceWikiLinks(text: string, resolve: (target: string) => string | null): string {
  const ranges = codeRanges(text);
  const pattern = /\[\[([^\]\n]+)\]\]/g;
  let output = "";
  let cursor = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (text[match.index - 1] === "!") continue;
    if (isInsideRanges(ranges, match.index)) continue;
    const parsed = parseInner(match[1] ?? "");
    if (!parsed || parsed.subpath) continue;
    const resolved = resolve(parsed.target);
    if (!resolved) continue;
    output += text.slice(cursor, match.index);
    output += `[[${resolved}${parsed.alias ? `|${parsed.alias}` : ""}]]`;
    cursor = pattern.lastIndex;
  }
  return output + text.slice(cursor);
}

/** A vault-relative path without the Markdown extension, for a wikilink target. */
export function noteLinkPath(path: string): string {
  return path.replace(/\.md$/i, "");
}
