// Pure parsers for settings text. They have no Obsidian dependency so they can be tested directly.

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

/**
 * Builds the environment for an agent process. The dedicated API key field is
 * applied last so it wins over a duplicate CODEX_API_KEY in the advanced text.
 */
export function buildAgentEnvironment(
  base: NodeJS.ProcessEnv,
  envText: string,
  apiKey?: string,
): NodeJS.ProcessEnv {
  const env = { ...base, ...parseKeyValue(envText) };
  const key = apiKey?.trim();
  if (key) env.CODEX_API_KEY = key;
  return env;
}
