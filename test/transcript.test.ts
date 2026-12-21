import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "../src/i18n";
import { applySessionUpdate } from "../src/session/reducer";
import {
  createSessionState,
  type SessionEntity,
  type ToolCallContent,
  type ToolCallEntity,
} from "../src/session/state";
import { sessionToMarkdown, turnMarkdown, turnRange } from "../src/ui/transcript";

afterEach(() => setLanguage("en"));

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

const sessionMessage = (id: string, text: string): SessionEntity => ({
  kind: "message",
  type: "session_message",
  id,
  content: [{ type: "text", text }],
  rev: 1,
});

const thought = (id: string, text: string): SessionEntity => ({
  kind: "message",
  type: "agent_thought",
  id,
  content: [{ type: "text", text }],
  rev: 1,
});

const toolCall = (id: string, overrides: Partial<ToolCallEntity> = {}): ToolCallEntity => ({
  kind: "tool_call",
  canCancel: false,
  id,
  title: "Tool",
  content: [],
  raw: {},
  rev: 1,
  ...overrides,
});

const diff = (
  changes: Array<{ operation?: string; path?: string; oldPath?: string }>,
  patch?: string,
): ToolCallContent => ({
  type: "diff",
  changes,
  ...(patch !== undefined ? { patch: { format: "git", text: patch } } : {}),
});

type PathResolution = { kind: "note" | "other"; linkPath?: string };
type PathResolver = (reportedPath: string) => PathResolution;

function notes(map: Record<string, string>): PathResolver {
  return (reportedPath) => {
    const linkPath = map[reportedPath];
    return linkPath ? { kind: "note", linkPath } : { kind: "other" };
  };
}

function stateWith(entities: SessionEntity[]) {
  const state = createSessionState("session-1", "/vault/notes");
  state.title = "Test chat";
  state.entities = entities;
  return state;
}

const patch = (oldLine = "old", newLine = "new") =>
  `--- a/Notes/Note.md\n+++ b/Notes/Note.md\n@@ -1 +1 @@\n-${oldLine}\n+${newLine}\n`;

describe("transcript markdown", () => {
  it("copies one turn without the following turn", () => {
    const state = stateWith([
      user("u1", "first"),
      agent("a1", "answer one"),
      toolCall("t1", {
        title: "Read file",
        content: [{ type: "content", content: { type: "text", text: "contents" } }],
      }),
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

  it("includes a patch from a diff tool call when copying a turn", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        title: "apply_patch",
        content: [diff([], "--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b")],
      }),
    ]);
    expect(turnMarkdown(state, "u1")).toContain("```diff\n--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n```");
  });

  it("keeps standard ACP v2 tool content when copying a turn", () => {
    const state = stateWith([
      user("u1", "run"),
      toolCall("t1", {
        title: "Read file",
        content: [
          { type: "content", content: { type: "text", text: "first line" } },
          { type: "content", content: { type: "text", text: "\nsecond line" } },
        ],
      }),
    ]);
    const markdown = turnMarkdown(state, "u1");
    expect(markdown).toContain("first line");
    expect(markdown).toContain("second line");
    expect(markdown).not.toContain("[content]");
  });

  it("keeps decoded terminal output when copying a turn", () => {
    const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64");
    let state = stateWith([
      user("u1", "run tests"),
      toolCall("t1", {
        title: "Run tests",
        status: "completed",
        content: [{ type: "terminal", terminalId: "term-1" }],
      }),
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
    expect(turn).toContain("café snapshot");
    expect(turn).not.toContain("old line");
    expect(turn).not.toContain(b64("café snapshot\n"));
  });
});

describe("exported conversation content", () => {
  it("Conversation messages are exported in order", () => {
    const state = stateWith([
      user("u1", "first question"),
      agent("a1", "first answer"),
      sessionMessage("s1", "session note"),
      user("u2", "second question"),
      agent("a2", "second answer"),
    ]);

    const markdown = sessionToMarkdown(state);
    const sections = [
      "## User\n\nfirst question",
      "## Assistant\n\nfirst answer",
      "## Message\n\nsession note",
      "## User\n\nsecond question",
      "## Assistant\n\nsecond answer",
    ];
    const positions = sections.map((section) => markdown.indexOf(section));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("Agent thoughts are omitted", () => {
    const state = stateWith([
      user("u1", "question"),
      thought("t1", "private chain of thought"),
      agent("a1", "answer"),
    ]);

    const markdown = sessionToMarkdown(state);
    expect(markdown).not.toContain("private chain of thought");
    expect(markdown).not.toContain("Reasoning");
    expect(markdown).toContain("## Assistant\n\nanswer");
  });

  it("Tool-only work is omitted", () => {
    const state = stateWith([
      user("u1", "do work"),
      toolCall("c1", {
        title: "Run tests",
        toolKind: "execute",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "command output secret" } }],
        raw: { rawInput: { command: "npm test --secret-argument" } },
      }),
      toolCall("r1", {
        title: "Read file",
        toolKind: "read",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "file body secret" } }],
        raw: { locations: [{ path: "Notes/Secret.md" }] },
      }),
      toolCall("s1", {
        title: "Search code",
        toolKind: "search",
        status: "failed",
        content: [{ type: "content", content: { type: "text", text: "search results secret" } }],
      }),
      toolCall("w1", {
        title: "Web lookup",
        toolKind: "web_search",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "web results secret" } }],
      }),
      agent("a1", "finished"),
    ]);

    const markdown = sessionToMarkdown(state);
    expect(markdown).toContain("## User\n\ndo work");
    expect(markdown).toContain("## Assistant\n\nfinished");
    for (const omitted of [
      "### Tool",
      "Run tests",
      "command output secret",
      "secret-argument",
      "Read file",
      "file body secret",
      "Search code",
      "search results secret",
      "Web lookup",
      "web results secret",
      "completed",
      "failed",
      "Notes/Secret.md",
    ]) {
      expect(markdown).not.toContain(omitted);
    }
  });

  it("Tool-only work is omitted from exported terminal state", () => {
    const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64");
    let state = stateWith([
      user("u1", "run tests"),
      toolCall("t1", {
        title: "Run tests",
        toolKind: "execute",
        status: "completed",
        content: [{ type: "terminal", terminalId: "term-1" }],
      }),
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

    const exported = sessionToMarkdown(state);
    expect(exported).toContain("## User\n\nrun tests");
    expect(exported).not.toContain("café snapshot");
    expect(exported).not.toContain("old line");
    expect(exported).not.toContain(b64("café snapshot\n"));
    expect(exported).not.toContain("### Tool");
  });

  it("File changes appear in original order", () => {
    const state = stateWith([
      user("u1", "edit two notes"),
      toolCall("t1", {
        title: "Edit release",
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Release.md" }], patch())],
      }),
      agent("a1", "middle update"),
      toolCall("t2", {
        title: "Edit changelog",
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Changelog.md" }], patch("before", "after"))],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({
        "Notes/Release.md": "Notes/Release",
        "Notes/Changelog.md": "Notes/Changelog",
      }),
    });
    const userIndex = markdown.indexOf("## User\n\nedit two notes");
    const firstIndex = markdown.indexOf("- modify [[Notes/Release]]");
    const middleIndex = markdown.indexOf("## Assistant\n\nmiddle update");
    const secondIndex = markdown.indexOf("- modify [[Notes/Changelog]]");
    expect(userIndex).toBeGreaterThanOrEqual(0);
    expect(firstIndex).toBeGreaterThan(userIndex);
    expect(middleIndex).toBeGreaterThan(firstIndex);
    expect(secondIndex).toBeGreaterThan(middleIndex);
  });

  it("A turn contains a file-changing tool call without tool details", () => {
    const state = stateWith([
      user("u1", "edit note"),
      toolCall("t1", {
        title: "Edit note",
        toolKind: "edit",
        status: "completed",
        content: [
          { type: "content", content: { type: "text", text: "tool output hidden" } },
          diff([{ operation: "modify", path: "Notes/Note.md" }], patch()),
        ],
        raw: { rawInput: { path: "Notes/Note.md", argument: "hidden argument" } },
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("## File changes");
    expect(markdown).toContain("- modify [[Notes/Note]]");
    expect(markdown).toContain("  > [!diff]- Diff");
    expect(markdown).not.toContain("### Tool");
    expect(markdown).not.toContain("Edit note");
    expect(markdown).not.toContain("tool output hidden");
    expect(markdown).not.toContain("hidden argument");
    expect(markdown).not.toContain("completed");
  });

  it("A turn has no assistant text", () => {
    const state = stateWith([user("u1", "question"), agent("a1", "   ")]);
    const markdown = sessionToMarkdown(state);
    expect(markdown).toContain("## User\n\nquestion");
    expect(markdown).not.toContain("## Assistant");
  });

  it("Repeated edits to one file stay separate", () => {
    const state = stateWith([
      user("u1", "edit twice"),
      toolCall("t1", {
        title: "First edit",
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Note.md" }], patch("one", "uno"))],
      }),
      toolCall("t2", {
        title: "Second edit",
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Note.md" }], patch("two", "dos"))],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown.match(/- modify \[\[Notes\/Note\]\]/g)).toHaveLength(2);
    expect(markdown.match(/\[!diff\]-/g)).toHaveLength(2);
    const first = markdown.indexOf("+uno");
    const second = markdown.indexOf("+dos");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
  });

  it("Regeneration replaces the body without previously exported tool details", () => {
    const state = stateWith([
      user("u1", "edit note"),
      toolCall("t1", {
        title: "Edit note",
        toolKind: "edit",
        content: [
          { type: "content", content: { type: "text", text: "previously exported tool result" } },
          diff([{ operation: "modify", path: "Notes/Note.md" }], patch()),
        ],
        raw: { rawInput: { argument: "previously exported argument" } },
      }),
      agent("a1", "retained answer"),
    ]);
    const meta = {
      exportedAt: new Date("2026-12-21T00:00:00.000Z"),
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    };

    const first = sessionToMarkdown(state, meta);
    const second = sessionToMarkdown(state, meta);
    expect(second).toBe(first);
    expect(second).toContain("## User\n\nedit note");
    expect(second).toContain("- modify [[Notes/Note]]");
    expect(second).toContain("## Assistant\n\nretained answer");
    expect(second).not.toContain("previously exported tool result");
    expect(second).not.toContain("previously exported argument");
  });
});

describe("exported file-change paths and labels", () => {
  it("Existing vault note becomes a link", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Release.md" }])],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Release.md": "Notes/Release" }),
    });
    expect(markdown).toContain("- modify [[Notes/Release]]");
    expect(markdown).not.toContain("[[Notes/Release.md]]");
  });

  it("Deleted target uses inline code", () => {
    const state = stateWith([
      user("u1", "delete"),
      toolCall("t1", {
        toolKind: "delete",
        content: [diff([{ operation: "delete", path: "Notes/Gone.md" }], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Gone.md": "Notes/Gone" }),
    });
    expect(markdown).toContain("- delete `Notes/Gone.md`");
    expect(markdown).not.toContain("[[Notes/Gone]]");
    expect(markdown).not.toContain("[!diff]");
  });

  it("Pre-move path uses inline code and an existing destination becomes a link", () => {
    const state = stateWith([
      user("u1", "move"),
      toolCall("t1", {
        toolKind: "move",
        content: [diff([{ operation: "move", oldPath: "Notes/Old.md", path: "Notes/New.md" }], patch())],
      }),
    ]);

    const linked = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Old.md": "Notes/Old", "Notes/New.md": "Notes/New" }),
    });
    expect(linked).toContain("- move `Notes/Old.md` → [[Notes/New]]");
    expect(linked).not.toContain("[[Notes/Old]]");
    expect(linked).not.toContain("[!diff]");

    const missingDestination = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Old.md": "Notes/Old" }),
    });
    expect(missingDestination).toContain("- move `Notes/Old.md` → `Notes/New.md`");
    expect(missingDestination).not.toContain("[[");
  });

  it("External path uses inline code", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [
          diff([{ operation: "modify", path: "/outside/Secret.md" }], patch()),
          diff([{ operation: "modify", path: "../Outside.md" }], patch()),
        ],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: () => ({ kind: "other" }),
    });
    expect(markdown).toContain("- modify `/outside/Secret.md`");
    expect(markdown).toContain("- modify `../Outside.md`");
    expect(markdown).not.toContain("[[");
    expect(markdown).not.toContain("[!diff]");
  });

  it("Non-note path uses inline code", () => {
    const state = stateWith([
      user("u1", "edit files"),
      toolCall("t1", {
        toolKind: "edit",
        content: [
          diff([{ operation: "modify", path: "Assets/photo.png" }], patch()),
          diff([{ operation: "modify", path: "Data/archive.bin" }], patch()),
          diff([{ operation: "modify", path: "Notes/Folder" }], patch()),
          diff([{ operation: "modify", path: "Notes/Link.md" }], patch()),
        ],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: () => ({ kind: "other" }),
    });
    for (const path of ["Assets/photo.png", "Data/archive.bin", "Notes/Folder", "Notes/Link.md"]) {
      expect(markdown).toContain(`- modify \`${path}\``);
    }
    expect(markdown).not.toContain("[[");
    expect(markdown).not.toContain("[!diff]");
  });

  it("Escapes inline code paths containing backticks", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/we`ird.md" }])],
      }),
    ]);
    const markdown = sessionToMarkdown(state, {
      resolvePath: () => ({ kind: "other" }),
    });
    expect(markdown).toContain("- modify ``Notes/we`ird.md``");
  });

  it("Unknown operation stays raw", () => {
    const state = stateWith([
      user("u1", "change"),
      toolCall("t1", {
        content: [
          diff([{ operation: "frobnicate", path: "Notes/Note.md" }], patch()),
        ],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("- frobnicate [[Notes/Note]]");
    expect(markdown).not.toContain("[!diff]");
  });

  it("Pathless change uses a fallback", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("- File change");
    expect(markdown).not.toContain("[[");
    expect(markdown).not.toContain("[!diff]");
    expect(markdown).not.toContain("Notes/Note.md");
  });

  it("Derives missing operations from file-changing tool kinds", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ path: "Notes/Note.md" }], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("- modify [[Notes/Note]]");
    expect(markdown).toContain("  > [!diff]- Diff");
  });
});

describe("exported diffs", () => {
  it("Eligible diff becomes a collapsed callout", () => {
    const state = stateWith([
      user("u1", "edit note"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Release.md" }], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Release.md": "Notes/Release" }),
    });
    const expected = [
      "- modify [[Notes/Release]]",
      "",
      "  > [!diff]- Diff",
      "  > ```diff",
      "  > --- a/Notes/Note.md",
      "  > +++ b/Notes/Note.md",
      "  > @@ -1 +1 @@",
      "  > -old",
      "  > +new",
      "  > ```",
    ].join("\n");
    expect(markdown).toContain(expected);
    expect(markdown.match(/\[!diff\]-/g)).toHaveLength(1);
  });

  it("Attributes a single-path patch block without structured changes", () => {
    const state = stateWith([
      user("u1", "edit note"),
      toolCall("t1", {
        title: "apply_patch",
        content: [diff([], patch())],
        raw: { locations: [{ path: "Notes/Note.md" }] },
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("- modify [[Notes/Note]]");
    expect(markdown).toContain("  > [!diff]- Diff");
  });

  it("New and structural operations omit diffs", () => {
    const state = stateWith([
      user("u1", "change files"),
      toolCall("t1", {
        content: [diff([{ operation: "add", path: "Notes/Added.md" }], patch())],
      }),
      toolCall("t2", {
        content: [diff([{ operation: "create", path: "Notes/Created.md" }], patch())],
      }),
      toolCall("t3", {
        content: [diff([{ operation: "delete", path: "Notes/Deleted.md" }], patch())],
      }),
      toolCall("t4", {
        content: [diff([{ operation: "move", oldPath: "Notes/From.md", path: "Notes/To.md" }], patch())],
      }),
      toolCall("t5", {
        content: [diff([{ operation: "copy", oldPath: "Notes/Source.md", path: "Notes/Copy.md" }], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({
        "Notes/Added.md": "Notes/Added",
        "Notes/Created.md": "Notes/Created",
        "Notes/From.md": "Notes/From",
        "Notes/To.md": "Notes/To",
        "Notes/Source.md": "Notes/Source",
        "Notes/Copy.md": "Notes/Copy",
      }),
    });
    expect(markdown).toContain("- create [[Notes/Added]]");
    expect(markdown).toContain("- create [[Notes/Created]]");
    expect(markdown).toContain("- delete `Notes/Deleted.md`");
    expect(markdown).toContain("- move `Notes/From.md` → [[Notes/To]]");
    expect(markdown).toContain("- copy `Notes/Source.md` → [[Notes/Copy]]");
    expect(markdown).not.toContain("[!diff]");
    expect(markdown).not.toContain("  > -old");
    expect(markdown).not.toContain("  > +new");
  });

  it("Non-text changes omit diffs", () => {
    const state = stateWith([
      user("u1", "change files"),
      toolCall("t1", {
        content: [diff([{ operation: "modify", path: "Assets/photo.png" }], patch())],
      }),
      toolCall("t2", {
        content: [diff([{ operation: "modify", path: "Data/archive.bin" }], patch())],
      }),
      toolCall("t3", {
        content: [diff([{ operation: "modify", path: "Notes/Folder" }], patch())],
      }),
      toolCall("t4", {
        content: [diff([{ operation: "modify", path: "Notes/Link.md" }], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: () => ({ kind: "other" }),
    });
    expect(markdown).not.toContain("[!diff]");
    expect(markdown).not.toContain("  > -old");
    expect(markdown).not.toContain("  > +new");
  });

  it("External or missing targets omit diffs", () => {
    const state = stateWith([
      user("u1", "change files"),
      toolCall("t1", {
        content: [diff([{ operation: "modify", path: "/outside/Secret.md" }], patch())],
      }),
      toolCall("t2", {
        content: [diff([{ operation: "modify", path: "Notes/Missing.md" }], patch())],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: () => ({ kind: "other" }),
    });
    expect(markdown).not.toContain("[!diff]");
    expect(markdown).not.toContain("  > -old");
    expect(markdown).not.toContain("  > +new");
  });

  it("Unattributable patches are omitted", () => {
    const multiFile = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        content: [diff([
          { operation: "modify", path: "Notes/One.md" },
          { operation: "modify", path: "Notes/Two.md" },
        ], patch())],
      }),
    ]);
    const multiFileMarkdown = sessionToMarkdown(multiFile, {
      resolvePath: notes({
        "Notes/One.md": "Notes/One",
        "Notes/Two.md": "Notes/Two",
      }),
    });
    expect(multiFileMarkdown).toContain("- modify [[Notes/One]]");
    expect(multiFileMarkdown).toContain("- modify [[Notes/Two]]");
    expect(multiFileMarkdown).not.toContain("[!diff]");

    const multipleLocations = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        content: [diff([], patch())],
        raw: { locations: [{ path: "Notes/One.md" }, { path: "Notes/Two.md" }] },
      }),
    ]);
    const multipleLocationsMarkdown = sessionToMarkdown(multipleLocations, {
      resolvePath: notes({
        "Notes/One.md": "Notes/One",
        "Notes/Two.md": "Notes/Two",
      }),
    });
    expect(multipleLocationsMarkdown).toContain("- modify [[Notes/One]]");
    expect(multipleLocationsMarkdown).toContain("- modify [[Notes/Two]]");
    expect(multipleLocationsMarkdown).not.toContain("[!diff]");
  });

  it("Malformed or missing patches are omitted", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        content: [diff([{ operation: "modify", path: "Notes/Arbitrary.md" }], "not a diff at all")],
      }),
      toolCall("t2", {
        content: [diff([{ operation: "modify", path: "Notes/Binary.md" }], "Binary files a and b differ")],
      }),
      toolCall("t3", {
        content: [diff([{ operation: "modify", path: "Notes/NoBody.md" }], "@@ -1 +1 @@\nnot a hunk line")],
      }),
      toolCall("t4", {
        content: [diff([{ operation: "modify", path: "Notes/Missing.md" }])],
      }),
      toolCall("t5", {
        content: [diff([{ operation: "modify", path: "Notes/Empty.md" }], "")],
      }),
      toolCall("t6", {
        content: [{
          type: "diff",
          changes: [{ operation: "modify", path: "Notes/NonString.md" }],
          patch: { format: "git", text: 42 },
        } as unknown as ToolCallContent],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({
        "Notes/Arbitrary.md": "Notes/Arbitrary",
        "Notes/Binary.md": "Notes/Binary",
        "Notes/NoBody.md": "Notes/NoBody",
        "Notes/Missing.md": "Notes/Missing",
        "Notes/Empty.md": "Notes/Empty",
        "Notes/NonString.md": "Notes/NonString",
      }),
    });
    expect(markdown).toContain("- modify [[Notes/Arbitrary]]");
    expect(markdown).toContain("- modify [[Notes/Binary]]");
    expect(markdown).toContain("- modify [[Notes/NoBody]]");
    expect(markdown).toContain("- modify [[Notes/Missing]]");
    expect(markdown).toContain("- modify [[Notes/Empty]]");
    expect(markdown).toContain("- modify [[Notes/NonString]]");
    expect(markdown).not.toContain("[!diff]");
    expect(markdown).not.toContain("not a diff at all");
    expect(markdown).not.toContain("Binary files");
  });

  it("Does not reconstruct diffs from the vault", () => {
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        content: [diff([{ operation: "modify", path: "Notes/Note.md" }])],
      }),
    ]);
    const calls: string[] = [];
    const markdown = sessionToMarkdown(state, {
      resolvePath: (reportedPath) => {
        calls.push(reportedPath);
        return { kind: "note", linkPath: "Notes/Note" };
      },
    });
    expect(calls).toEqual(["Notes/Note.md"]);
    expect(markdown).toContain("- modify [[Notes/Note]]");
    expect(markdown).not.toContain("[!diff]");
  });

  it("Long diff is capped at 400 lines", () => {
    const lines = ["--- a/Notes/Note.md", "+++ b/Notes/Note.md", "@@ -0,0 +1,402 @@"];
    for (let index = 1; index <= 402; index += 1) lines.push(`+line ${index}`);
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Note.md" }], `${lines.join("\n")}\n`)],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("  > +line 397");
    expect(markdown).not.toContain("  > +line 398");
    expect(markdown).not.toContain("  > +line 402");
    expect(markdown).toContain("  > … 5 lines omitted");
    expect(markdown).toContain("  > ```\n");
  });

  it("Multiple eligible blocks keep every callout without duplicating blocks", () => {
    const state = stateWith([
      user("u1", "edit twice"),
      toolCall("t1", {
        toolKind: "edit",
        content: [
          diff([{ operation: "modify", path: "Notes/Note.md" }], patch("one", "uno")),
          diff([{ operation: "modify", path: "Notes/Note.md" }], patch("two", "dos")),
        ],
      }),
    ]);
    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown.match(/\[!diff\]-/g)).toHaveLength(2);
    expect(markdown.match(/- modify \[\[Notes\/Note\]\]/g)).toHaveLength(2);
    expect(markdown).toContain("  > +uno");
    expect(markdown).toContain("  > +dos");
  });

  it("Patch fences do not break the callout", () => {
    const codePatch = [
      "--- a/Notes/Note.md",
      "+++ b/Notes/Note.md",
      "@@ -1 +1,2 @@",
      "-old",
      "+```js",
      "+answer",
      "",
    ].join("\n");
    const state = stateWith([
      user("u1", "edit"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Note.md" }], codePatch)],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Note.md": "Notes/Note" }),
    });
    expect(markdown).toContain("  > ````diff\n");
    expect(markdown).toContain("  > +```js\n");
    expect(markdown).toContain("  > ````\n");
    expect(markdown).not.toContain("  > ```diff");
  });
});

describe("exported Markdown localization", () => {
  it("A Japanese interface exports labels in Japanese while keeping agent values", () => {
    setLanguage("ja");
    const longLines = ["--- a/Notes/Note.md", "+++ b/Notes/Note.md", "@@ -0,0 +1,402 @@"];
    for (let index = 1; index <= 402; index += 1) longLines.push(`+line ${index}`);
    const state = stateWith([
      user("u1", "質問です"),
      agent("a1", "Agent answer stays as is"),
      toolCall("t1", {
        toolKind: "edit",
        content: [
          diff([{ operation: "modify", path: "Notes/Note.md" }], patch()),
          diff([{ operation: "customOp", path: "Notes/Other.md" }]),
        ],
      }),
      toolCall("t2", {
        toolKind: "edit",
        content: [diff([{ operation: "modify", path: "Notes/Long.md" }], `${longLines.join("\n")}\n`)],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({
        "Notes/Note.md": "Notes/Note",
        "Notes/Other.md": "Notes/Other",
        "Notes/Long.md": "Notes/Long",
      }),
    });
    expect(markdown).toContain("## ユーザー\n\n質問です");
    expect(markdown).toContain("## アシスタント\n\nAgent answer stays as is");
    expect(markdown).toContain("## ファイル変更");
    expect(markdown).toContain("- 変更 [[Notes/Note]]");
    expect(markdown).toContain("  > [!diff]- 差分");
    expect(markdown).toContain("  > … 5 行を省略");
    expect(markdown).toContain("- customOp [[Notes/Other]]");
  });

  it("An English interface exports labels in English while keeping agent values", () => {
    const state = stateWith([
      user("u1", "質問です"),
      agent("a1", "回答です"),
      toolCall("t1", {
        toolKind: "edit",
        content: [diff([{ operation: "customOp", path: "Notes/Other.md" }])],
      }),
    ]);

    const markdown = sessionToMarkdown(state, {
      resolvePath: notes({ "Notes/Other.md": "Notes/Other" }),
    });
    expect(markdown).toContain("## User\n\n質問です");
    expect(markdown).toContain("## Assistant\n\n回答です");
    expect(markdown).toContain("## File changes");
    expect(markdown).toContain("- customOp [[Notes/Other]]");
  });

  it("A Japanese pathless change uses a Japanese fallback", () => {
    setLanguage("ja");
    const state = stateWith([
      user("u1", "変更"),
      toolCall("t1", { toolKind: "edit" }),
    ]);
    const markdown = sessionToMarkdown(state);
    expect(markdown).toContain("- ファイル変更");
  });
});
