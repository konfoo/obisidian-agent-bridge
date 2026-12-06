import { describe, expect, it } from "vitest";
import { createSessionState, type SessionEntity } from "../src/session/state";
import { sessionToMarkdown, turnMarkdown, turnRange } from "../src/ui/transcript";

const user = (id: string, text: string): SessionEntity => ({
  kind: "message",
  type: "user_message",
  id,
  content: [{ type: "text", text }],
  rev: 1,
});

const agent = (id: string, text: string): SessionEntity => ({
  kind: "message",
  type: "agent_message",
  id,
  content: [{ type: "text", text }],
  rev: 1,
});

function stateWith(entities: SessionEntity[]) {
  const state = createSessionState("session-1", "/vault/notes");
  state.title = "Test chat";
  state.entities = entities;
  return state;
}

describe("transcript markdown", () => {
  it("copies one turn without the following turn", () => {
    const state = stateWith([
      user("u1", "first"),
      agent("a1", "answer one"),
      { kind: "tool_call", id: "t1", title: "Read file", content: [{ type: "text", text: "contents" }], raw: {}, rev: 1 },
      user("u2", "second"),
      agent("a2", "answer two"),
    ]);

    expect(turnRange(state.entities, "u2")).toEqual({ start: 3, end: 5 });
    const markdown = turnMarkdown(state, "u1");
    expect(markdown).toContain("## ユーザー\n\nfirst");
    expect(markdown).toContain("## アシスタント\n\nanswer one");
    expect(markdown).toContain("### ツール: Read file\n\ncontents");
    expect(markdown).not.toContain("second");
    expect(markdown).not.toContain("answer two");
  });

  it("exports the whole session with metadata and all turns", () => {
    const state = stateWith([
      user("u1", "first"),
      agent("a1", "```js\n1 + 1\n```"),
      user("u2", "second"),
      agent("a2", "done"),
    ]);
    const markdown = sessionToMarkdown(state, {
      agentName: "codex-acp",
      agentVersion: "2.13.0",
      exportedAt: new Date("2026-12-06T03:04:05.000Z"),
    });

    expect(markdown.startsWith("---\n")).toBe(true);
    expect(markdown).toContain('title: "Test chat"');
    expect(markdown).toContain('session: "session-1"');
    expect(markdown).toContain('cwd: "/vault/notes"');
    expect(markdown).toContain('agent: "codex-acp 2.13.0"');
    expect(markdown).toContain('exported: "2026-12-06T03:04:05.000Z"');
    expect(markdown).toContain("# Test chat");
    expect(markdown).toContain("## ユーザー\n\nfirst");
    expect(markdown).toContain("## アシスタント\n\n```js\n1 + 1\n```");
    expect(markdown).toContain("## ユーザー\n\nsecond");
    expect(markdown.trimEnd().endsWith("## アシスタント\n\ndone")).toBe(true);
  });


  it("keeps a skill reference when copying a turn", () => {
    const skillUser: SessionEntity = {
      kind: "message",
      type: "user_message",
      id: "u1",
      content: [{ type: "skill", name: "hf-cli" }, { type: "text", text: "list models" }],
      rev: 1,
    };
    const state = stateWith([skillUser, agent("a1", "done")]);
    expect(turnMarkdown(state, "u1")).toContain("## ユーザー\n\n$hf-cli");
    expect(turnMarkdown(state, "u1")).toContain("list models");
  });


  it("drops reference and image blocks while keeping wikilinks", () => {
    const userWithRefs: SessionEntity = {
      kind: "message",
      type: "user_message",
      id: "u1",
      content: [
        { type: "text", text: "Use [[Note]]" },
        { type: "resource", resource: { uri: "obsidian://note/Note.md", mimeType: "text/markdown", text: "secret" } },
        { type: "image", mimeType: "image/png", data: "abc" },
      ],
      rev: 1,
    };
    const state = stateWith([userWithRefs, agent("a1", "done")]);
    const markdown = turnMarkdown(state, "u1", { normalizeLinks: (text) => text.replace("[[Note]]", "[[folder/Note]]") });
    expect(markdown).toContain("[[folder/Note]]");
    expect(markdown).not.toContain("secret");
    expect(markdown).not.toContain("abc");
  });

  it("includes a patch from a diff tool call", () => {
    const state = stateWith([
      user("u1", "edit"),
      {
        kind: "tool_call",
        id: "t1",
        title: "apply_patch",
        content: [{ type: "diff", changes: [], patch: { format: "git", text: "--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b" } }],
        raw: {},
        rev: 1,
      },
    ]);
    expect(turnMarkdown(state, "u1")).toContain("```diff\n--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n```");
  });
});
