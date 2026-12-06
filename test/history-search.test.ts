import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../src/acp/connection";
import { filterSessionsByQuery } from "../src/ui/history-search";

const sessions: SessionSummary[] = [
  { sessionId: "s1", cwd: "/Users/me/Documents/agent-bridge", title: "Token usage test", updatedAt: "2026-12-07T00:00:00Z" },
  { sessionId: "s2", cwd: "/Users/me/Documents/obsidian-plugin", title: "Plugin search", updatedAt: "2026-12-06T00:00:00Z" },
  { sessionId: "s3", cwd: "C:\\work\\my-app", title: undefined, updatedAt: "2026-12-05T00:00:00Z" },
];

describe("history search", () => {
  it("returns every session for an empty query", () => {
    expect(filterSessionsByQuery(sessions, "  ", "無題のセッション")).toEqual(sessions);
  });

  it("fuzzy-matches titles", () => {
    expect(filterSessionsByQuery(sessions, "tok us", "無題のセッション").map((session) => session.sessionId)).toEqual(["s1"]);
  });

  it("substring-matches the cwd and its project folder", () => {
    expect(filterSessionsByQuery(sessions, "agent-bridge", "無題のセッション").map((session) => session.sessionId)).toEqual(["s1"]);
    expect(filterSessionsByQuery(sessions, "Documents obsidian", "無題のセッション").map((session) => session.sessionId)).toEqual(["s2"]);
  });

  it("combines terms across the title and cwd", () => {
    expect(filterSessionsByQuery(sessions, "agent token", "無題のセッション").map((session) => session.sessionId)).toEqual(["s1"]);
  });

  it("ignores case and normalizes Windows paths and trailing slashes", () => {
    expect(filterSessionsByQuery(sessions, "c:/WORK/my-app/", "無題のセッション").map((session) => session.sessionId)).toEqual(["s3"]);
  });

  it("uses the untitled label when a session has no title", () => {
    expect(filterSessionsByQuery(sessions, "無題", "無題のセッション").map((session) => session.sessionId)).toEqual(["s3"]);
  });

  it("normalizes Unicode for matching", () => {
    const decomposed: SessionSummary[] = [{ sessionId: "s4", cwd: "/tmp", title: "e\u0301quipe" }];
    expect(filterSessionsByQuery(decomposed, "équipe", "無題のセッション").map((session) => session.sessionId)).toEqual(["s4"]);
  });

  it("returns no sessions when nothing matches", () => {
    expect(filterSessionsByQuery(sessions, "not-found", "無題のセッション")).toEqual([]);
  });
});
