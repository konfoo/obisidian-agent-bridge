import { describe, expect, it } from "vitest";
import { applySessionUpdate } from "../src/session/reducer";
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
      {
        kind: "tool_call",
        canCancel: false,
        id: "t1",
        title: "Read file",
        content: [{ type: "content", content: { type: "text", text: "contents" } }],
        raw: {},
        rev: 1,
      },
      user("u2", "second"),
      agent("a2", "answer two"),
    ]);

    expect(turnRange(state.entities, "u2")).toEqual({ start: 3, end: 5 });
    const markdown = turnMarkdown(state, "u1");
    expect(markdown).toContain("## User\n\nfirst");
    expect(markdown).toContain("## Assistant\n\nanswer one");
    expect(markdown).toContain("### Tool: Read file\n\ncontents");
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
    expect(markdown).toContain("## User\n\nfirst");
    expect(markdown).toContain("## Assistant\n\n```js\n1 + 1\n```");
    expect(markdown).toContain("## User\n\nsecond");
    expect(markdown.trimEnd().endsWith("## Assistant\n\ndone")).toBe(true);
  });


  it("writes session metadata, config values and token usage to the frontmatter", () => {
    const state = stateWith([
      user("u1", "first"),
      agent("a1", "done"),
      user("u2", "second"),
      agent("a2", "done again"),
    ]);
    state.foreground = "idle";
    state.stopReason = "end_turn";
    state.configOptions = [
      { configId: "model", name: "Model", category: "model", type: "select", currentValue: "gpt-6-luna", options: [], raw: {} },
      { configId: "mode", name: "Mode", category: "mode", type: "select", currentValue: "agent", options: [], raw: {} },
      { configId: "collaboration_mode", name: "Collaboration mode", category: "collaboration_mode", type: "select", currentValue: "plan", options: [], raw: {} },
    ];
    state.usage = {
      used: 18104,
      size: 258400,
      cost: { amount: 0.045, currency: "USD" },
      total: {
        totalTokens: 32019,
        inputTokens: 10272,
        cachedReadTokens: 21504,
        cachedWriteTokens: 0,
        outputTokens: 243,
        thoughtTokens: 0,
      },
    };

    const markdown = sessionToMarkdown(state, {
      startedAt: new Date(2026, 11, 7, 9, 15),
      exportedAt: new Date(2026, 11, 7, 11, 42),
      agentName: "codex-acp",
      agentVersion: "2.13.1-preview.3",
    });

    expect(markdown).toContain("type: agent-session");
    expect(markdown).toContain("date: 2026-12-07");
    expect(markdown).toContain('started: "2026-12-07T');
    expect(markdown).toContain('project: "notes"');
    expect(markdown).toContain('model_id: "gpt-6-luna"');
    expect(markdown).toContain('mode: "agent"');
    expect(markdown).toContain('collaboration_mode: "plan"');
    expect(markdown).toContain("plan_mode: true");
    expect(markdown).toContain('status: "completed"');
    expect(markdown).toContain("turns: 2");
    expect(markdown).toContain("tokens_total: 32019");
    expect(markdown).toContain("tokens_input_uncached: 10272");
    expect(markdown).toContain("tokens_cached_read: 21504");
    expect(markdown).toContain("tokens_cached_write: 0");
    expect(markdown).toContain("tokens_output: 243");
    expect(markdown).toContain("tokens_thought: 0");
    expect(markdown).toContain("cost_amount: 0.045");
    expect(markdown).toContain('cost_currency: "USD"');
    expect(markdown).not.toContain("context_used");
    expect(markdown).not.toContain("models_used");
  });

  it("omits optional usage fields that were not reported", () => {
    const state = stateWith([user("u1", "first"), agent("a1", "done")]);
    state.foreground = "idle";
    state.stopReason = "end_turn";
    state.usage = { total: { totalTokens: 10, inputTokens: 6, outputTokens: 4 } };
    const markdown = sessionToMarkdown(state);
    expect(markdown).toContain("tokens_total: 10");
    expect(markdown).toContain("tokens_input_uncached: 6");
    expect(markdown).toContain("tokens_output: 4");
    expect(markdown).not.toContain("tokens_cached_read");
    expect(markdown).not.toContain("tokens_cached_write");
    expect(markdown).not.toContain("tokens_thought");
    expect(markdown).not.toContain("cost_amount");
    expect(markdown).not.toContain("cost_currency");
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
    expect(turnMarkdown(state, "u1")).toContain("## User\n\n$hf-cli");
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
        canCancel: false,
        id: "t1",
        title: "apply_patch",
        content: [{ type: "diff", changes: [], patch: { format: "git", text: "--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b" } }],
        raw: {},
        rev: 1,
      },
    ]);
    expect(turnMarkdown(state, "u1")).toContain("```diff\n--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n```");
  });

  it("exports standard ACP v2 tool content unwrapped", () => {
    const state = stateWith([
      user("u1", "run"),
      {
        kind: "tool_call",
        canCancel: false,
        id: "t1",
        title: "Read file",
        content: [
          { type: "content", content: { type: "text", text: "first line" } },
          { type: "content", content: { type: "text", text: "\nsecond line" } },
        ],
        raw: {},
        rev: 1,
      },
    ]);
    const markdown = sessionToMarkdown(state);
    expect(markdown).toContain("### Tool: Read file");
    expect(markdown).toContain("first line");
    expect(markdown).toContain("second line");
    expect(markdown).not.toContain("[content]");
    expect(turnMarkdown(state, "u1")).toContain("first line");
    expect(turnMarkdown(state, "u1")).toContain("second line");
  });

  it("exports unknown tool content without breaking export", () => {
    const state = stateWith([
      user("u1", "run"),
      {
        kind: "tool_call",
        canCancel: false,
        id: "t1",
        title: "Custom tool",
        content: [
          { type: "_custom", payload: { secret: "raw-json" } },
          { type: "content", content: { type: "text", text: "visible output" } },
        ],
        raw: {},
        rev: 1,
      },
    ]);
    const markdown = sessionToMarkdown(state);
    expect(markdown).toContain("### Tool: Custom tool");
    expect(markdown).toContain("visible output");
    expect(markdown).not.toContain("raw-json");
  });

  it("exports decoded terminal output and the latest snapshot", () => {
    const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64");
    let state = stateWith([
      user("u1", "run tests"),
      {
        kind: "tool_call",
        canCancel: false,
        id: "t1",
        title: "Run tests",
        status: "completed",
        content: [{ type: "terminal", terminalId: "term-1" }],
        raw: {},
        rev: 1,
      },
    ]);
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "term-1",
      command: "npm test",
      cwd: "/workspace/demo",
    });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_output_chunk",
      terminalId: "term-1",
      data: b64("old line\n"),
    });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "term-1",
      output: { data: b64("café snapshot\n") },
      exitStatus: { exitCode: 0 },
    });

    const turn = turnMarkdown(state, "u1");
    const exported = sessionToMarkdown(state);
    expect(turn).toContain("café snapshot");
    expect(turn).not.toContain("old line");
    expect(turn).not.toContain(b64("café snapshot\n"));
    expect(exported).toContain("café snapshot");
    expect(exported).not.toContain("old line");
    expect(exported).not.toContain(b64("café snapshot\n"));
  });
});
