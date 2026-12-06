// Pure parsers for settings text. They have no Obsidian dependency so they can be tested directly.
import type { UpstreamConfig } from "./mcp/upstream";

/** Splits a textarea into non-empty, trimmed lines. */
export function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Parses `KEY=value` lines into a record; lines without `=` are ignored. */
export function parseKeyValue(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of parseLines(text)) {
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    result[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return result;
}

/** Parses the MCP server list; throws with the offending line number when a line is malformed. */
export function parseServerConfigs(text: string): UpstreamConfig[] {
  return parseLines(text).map((line, index) => {
    const separator = line.indexOf("|");
    const name = line.slice(0, separator).trim();
    const spec = line.slice(separator + 1).trim();
    if (separator < 1 || !spec) {
      throw new Error(`${index + 1} 行目: 「名前 | 起動コマンド」または「名前 | URL」の形式で書いてください。`);
    }
    if (/^https?:\/\//i.test(spec)) return { type: "http", name, url: spec };
    const [command, ...args] = spec.split(/\s+/);
    return { type: "stdio", name, command: command ?? "", args };
  });
}
