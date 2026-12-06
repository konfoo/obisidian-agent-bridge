import type { SessionSummary } from "../acp/connection";

/**
 * Searches the session summaries that have already been loaded from
 * `session/list`. Titles use fuzzy matching; paths use substring matching
 * because fuzzy matching a long path produces too many accidental hits.
 */
export function filterSessionsByQuery(
  sessions: SessionSummary[],
  query: string,
  untitledLabel: string,
): SessionSummary[] {
  const terms = normalizeQuery(query);
  if (terms.length === 0) return sessions;

  return sessions.filter((session) => {
    const title = normalizeText(session.title?.trim() || untitledLabel);
    const cwd = normalizePath(session.cwd);
    return terms.every((term) => fuzzyMatch(title, term) || cwd.includes(term));
  });
}

function normalizeQuery(query: string): string[] {
  return normalizeText(query)
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .map((term) => term.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""))
    .filter((term) => term.length > 0);
}

function normalizeText(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

function normalizePath(value: string): string {
  return normalizeText(value).replace(/\\/g, "/").replace(/\/+$/, "");
}

/** True when every character in `needle` appears in order in `haystack`. */
function fuzzyMatch(haystack: string, needle: string): boolean {
  let index = 0;
  for (const character of needle) {
    index = haystack.indexOf(character, index);
    if (index < 0) return false;
    index += character.length;
  }
  return true;
}
