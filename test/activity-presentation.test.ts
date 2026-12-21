import { afterEach, describe, expect, it } from "vitest";
import { setLanguage, strings } from "../src/i18n";
import { applySessionUpdate } from "../src/session/reducer";
import {
  createSessionState,
  entityKey,
  type SessionState,
  type ToolCallEntity,
  type ToolCallContent,
} from "../src/session/state";
import {
  activityTimeline,
  classifyToolCall,
  disclosureKeys,
  type ActivityNode,
  type FilesActivityRow,
} from "../src/ui/activity-presentation";
import { DisclosureState } from "../src/ui/disclosure-state";
import { toolCallPresentation } from "../src/ui/tool-presentation";

afterEach(() => setLanguage("en"));

const chunk = (sessionUpdate: string, rest: Record<string, unknown> = {}) => ({ sessionUpdate, ...rest });

function start(state = createSessionState("s1")): SessionState {
  return applySessionUpdate(state, chunk("state_update", { state: "running" }));
}

function idle(state: SessionState): SessionState {
  return applySessionUpdate(state, chunk("state_update", { state: "idle", stopReason: "end_turn" }));
}

function user(state: SessionState, id: string, text: string, extraContent: Record<string, unknown>[] = []): SessionState {
  return applySessionUpdate(state, chunk("user_message_chunk", {
    messageId: id,
    content: [{ type: "text", text }, ...extraContent],
  }));
}

function agent(state: SessionState, id: string, text: string): SessionState {
  return applySessionUpdate(state, chunk("agent_message_chunk", {
    messageId: id,
    content: { type: "text", text },
  }));
}

function thought(state: SessionState, id: string, text = id): SessionState {
  return applySessionUpdate(state, chunk("agent_thought_chunk", {
    messageId: id,
    content: { type: "text", text },
  }));
}

function tool(state: SessionState, id: string, update: Record<string, unknown> = {}): SessionState {
  return applySessionUpdate(state, chunk("tool_call_update", { toolCallId: id, ...update }));
}

function diff(path: string, operation = "modify", patch?: string, oldPath?: string): ToolCallContent {
  return {
    type: "diff",
    changes: [{ path, operation, ...(oldPath ? { oldPath } : {}) }],
    ...(patch !== undefined ? { patch: { format: "diff", text: patch } } : {}),
  };
}

function toolEntity(state: SessionState, id: string): ToolCallEntity {
  const entity = state.entities.find((candidate): candidate is ToolCallEntity =>
    candidate.kind === "tool_call" && candidate.id === id);
  if (!entity) throw new Error(`missing tool ${id}`);
  return entity;
}

function nodesOfActivity(state: SessionState): ActivityNode[] {
  return activityTimeline(state).filter((node): node is ActivityNode => node.kind === "activity");
}

function filesRow(node: ActivityNode): FilesActivityRow {
  const row = node.rows.find((candidate): candidate is FilesActivityRow => candidate.kind === "files");
  if (!row) throw new Error("missing file list row");
  return row;
}

function mixedState(foreground: "running" | "idle" = "idle"): SessionState {
  let state = createSessionState("s1");
  if (foreground === "running") state = start(state);
  else state = idle(start(state));
  state = user(state, "u1", "Please prepare the release notes.");
  state = thought(state, "t1", "I should inspect the notes.");
  state = thought(state, "t2", "Then I will edit them.");
  state = tool(state, "c1", { title: "Run tests", kind: "execute", status: "completed", content: [{ type: "terminal", terminalId: "term-1" }] });
  state = tool(state, "c2", { title: "Check status", kind: "execute", status: "completed" });
  state = tool(state, "c3", { title: "Show env", kind: "execute", status: "completed" });
  state = tool(state, "f1", { title: "Edit one", kind: "edit", status: "completed", content: [diff("Notes/One.md")] });
  state = tool(state, "f2", { title: "Edit two", kind: "edit", status: "completed", content: [diff("Notes/Two.md")] });
  state = tool(state, "w1", { title: "Look up", kind: "web_search", status: "completed" });
  state = tool(state, "k1", { title: "$review", kind: "skill", status: "completed" });
  state = tool(state, "o1", { title: "Generic lookup", kind: "search", status: "completed" });
  state = tool(state, "o2", { title: "Render preview", kind: "custom_preview", status: "completed" });
  state = agent(state, "a1", "The release notes are ready.");
  if (foreground === "idle") state = idle(state);
  return state;
}

describe("activity grouping and summaries", () => {
  it("Mixed work between messages is one group", () => {
    let state = createSessionState("s1");
    state = user(state, "u1", "Do the work");
    state = thought(state, "t1");
    state = tool(state, "c1", { kind: "edit", status: "completed", content: [diff("Notes/A.md")] });
    state = tool(state, "c2", { kind: "execute", status: "completed" });
    state = agent(state, "a1", "Finished.");

    const timeline = activityTimeline(state);
    expect(timeline.map((node) => node.kind)).toEqual(["entity", "activity", "entity"]);
    expect(nodesOfActivity(state)).toHaveLength(1);
    expect(timeline[0]?.key).toBe(entityKey(state.entities[0]!));
  });

  it("Visible messages break groups", () => {
    let state = start();
    state = user(state, "u1", "First");
    state = tool(state, "c1", { kind: "execute", status: "completed" });
    state = agent(state, "a1", "A visible update in the middle.");
    state = tool(state, "c2", { kind: "execute", status: "completed" });
    state = agent(state, "a2", "All done.");

    const timeline = activityTimeline(state);
    expect(timeline.map((node) => node.kind)).toEqual(["entity", "activity", "entity", "activity", "entity"]);
    expect(timeline[1]?.key).toContain(entityKey(state.entities.find((entity) => entity.kind === "tool_call" && entity.id === "c1")!));
    expect(timeline[3]?.key).toContain(entityKey(state.entities.find((entity) => entity.kind === "tool_call" && entity.id === "c2")!));
    // Empty agent/session messages are not visible and do not split the group.
    let hidden = start();
    hidden = tool(hidden, "c1", { kind: "execute", status: "completed" });
    hidden = applySessionUpdate(hidden, chunk("agent_message_chunk", { messageId: "empty", content: { type: "text", text: "   " } }));
    hidden = tool(hidden, "c2", { kind: "execute", status: "completed" });
    expect(nodesOfActivity(hidden)).toHaveLength(1);
  });

  it("A running group starts collapsed", () => {
    const state = mixedState("running");
    const [group] = nodesOfActivity(state);
    expect(group?.summary.running).toBe(true);
    const disclosures = new DisclosureState();
    expect(disclosures.isOpen(group!.key)).toBe(false);
    expect(group?.summary.accessibleLabel).toContain(strings.activity.running);
  });

  it("A settled group before a visible message is not running in a later turn", () => {
    let state = start();
    state = user(state, "u1", "First");
    state = tool(state, "c1", { kind: "execute", status: "completed" });
    state = agent(state, "a1", "First answer.");
    state = user(state, "u2", "Second");
    const groups = nodesOfActivity(state);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.summary.running).toBe(false);
  });

  it("Settled and restored groups start collapsed", () => {
    const settled = mixedState("idle");
    const [group] = nodesOfActivity(settled);
    expect(group?.summary.running).toBe(false);
    const disclosures = new DisclosureState();
    expect(disclosures.isOpen(group!.key)).toBe(false);
    // Restored entities carry the same structural shape and open nothing by default.
    const restored: SessionState = {
      ...settled,
      entities: settled.entities.map((entity) => ({ ...entity })),
    };
    expect(nodesOfActivity(restored)[0]?.key).toBe(group?.key);
    expect(new DisclosureState().isOpen(nodesOfActivity(restored)[0]!.key)).toBe(false);
  });

  it("Present categories are counted", () => {
    const [group] = nodesOfActivity(mixedState());
    expect(group?.summary.counts).toEqual({
      files: 2,
      commands: 3,
      webSearches: 1,
      skills: 1,
      tools: 2,
    });
    expect(group?.summary.label).toBe(
      "2 file changes · 3 commands · 1 web search · 1 skill · 2 tools",
    );
    expect(group?.summary.label).not.toContain("0 ");
  });

  it("Repeated edits to one file count once", () => {
    let state = start();
    state = user(state, "u1", "Edit");
    state = tool(state, "f1", { kind: "edit", status: "completed", content: [diff("Notes/Release.md", "modify", "one")] });
    state = tool(state, "f2", { kind: "edit", status: "completed", content: [diff("Notes/Release.md", "modify", "two")] });
    state = tool(state, "f3", { kind: "edit", status: "completed", content: [diff("Notes/Other.md")] });
    state = tool(state, "f4", { kind: "edit", status: "completed", content: [diff("Notes\\Release.md")] });

    const [group] = nodesOfActivity(state);
    expect(group?.summary.counts.files).toBe(2);
    const list = filesRow(group!);
    expect(list.files.map((file) => file.path)).toEqual(["Notes/Release.md", "Notes/Other.md"]);
  });

  it("Pathless file changes count individually", () => {
    let state = start();
    state = user(state, "u1", "Edit");
    state = tool(state, "f1", { kind: "edit", status: "completed" });
    state = tool(state, "f2", { title: "No path here", kind: "delete", status: "completed" });

    const [group] = nodesOfActivity(state);
    expect(group?.summary.counts.files).toBe(2);
    const list = filesRow(group!);
    expect(list.files).toHaveLength(2);
    expect(list.files.every((file) => file.path === undefined)).toBe(true);
    expect(list.files.map((file) => file.label)).toEqual(["File change", "File change"]);
  });

  it("Failed and cancelled calls remain counted", () => {
    let state = start();
    state = user(state, "u1", "Check");
    state = tool(state, "c1", { title: "Run linter", kind: "execute", status: "failed" });
    state = tool(state, "f1", { title: "Remove draft", kind: "delete", status: "cancelled", content: [diff("Drafts/Old.md", "delete")] });

    const [group] = nodesOfActivity(state);
    expect(group?.summary.counts).toMatchObject({ files: 1, commands: 1, tools: 0 });
    expect(group?.summary.failedCount).toBe(1);
    expect(group?.summary.label).toContain("1 failed");
    expect(group?.summary.label).toContain("1 file change");
    expect(group?.summary.label).toContain("1 command");
    const calls = group!.rows.filter((row) => row.kind === "call");
    expect(calls.map((row) => row.kind === "call" ? [row.category, toolCallPresentation(row.entity).status] : [])).toEqual([
      ["command", "failed"],
    ]);
    const file = filesRow(group!).files[0];
    expect(file?.path).toBe("Drafts/Old.md");
    expect(file?.operation).toBe("delete");
    expect(toolCallPresentation(toolEntity(state, "c1")).statusLabel).toBe("Failed");
    expect(toolCallPresentation(toolEntity(state, "f1")).statusLabel).toBe("Cancelled");
  });

  it("Summary omits work details", () => {
    let state = start();
    state = user(state, "u1", "Run");
    state = tool(state, "c1", {
      title: "Confidential command title",
      kind: "execute",
      status: "failed",
      rawInput: { command: "secret-command --token abc" },
    });
    state = tool(state, "t1", {
      title: "Secret tool title",
      kind: "custom_tool",
      status: "completed",
      rawInput: { description: "do not expose this description" },
    });
    state = tool(state, "f1", {
      title: "Secret file operation",
      kind: "edit",
      status: "completed",
      content: [diff("Notes/Secret.md")],
    });

    const [group] = nodesOfActivity(state);
    const text = `${group?.summary.label} ${group?.summary.accessibleLabel}`;
    expect(text).not.toContain("secret-command");
    expect(text).not.toContain("Confidential command title");
    expect(text).not.toContain("Secret tool title");
    expect(text).not.toContain("do not expose");
    expect(text).not.toContain("Notes/Secret.md");
    expect(text).not.toContain("Secret file operation");
  });

  it("localizes English and Japanese summaries with singular, plural, and counter forms", () => {
    let single = start();
    single = user(single, "u1", "One of each");
    single = tool(single, "f1", { kind: "edit", status: "failed", content: [diff("Notes/A.md")] });
    single = tool(single, "c1", { kind: "execute", status: "cancelled" });
    single = tool(single, "w1", { kind: "web_search", status: "completed" });
    single = tool(single, "k1", { kind: "skill", status: "completed" });
    single = tool(single, "t1", { kind: "custom", status: "completed" });
    const [singleGroup] = nodesOfActivity(single);
    expect(singleGroup?.summary.label).toBe(
      "1 file change · 1 command · 1 web search · 1 skill · 1 tool · 1 failed",
    );

    setLanguage("ja");
    let japanese = start();
    japanese = user(japanese, "u1", "全部");
    japanese = tool(japanese, "f1", { kind: "edit", status: "failed", content: [diff("Notes/A.md")] });
    japanese = tool(japanese, "f2", { kind: "edit", status: "completed", content: [diff("Notes/B.md")] });
    japanese = tool(japanese, "c1", { kind: "execute", status: "completed" });
    japanese = tool(japanese, "w1", { kind: "web_search", status: "completed" });
    japanese = tool(japanese, "k1", { kind: "skill", status: "completed" });
    japanese = tool(japanese, "t1", { kind: "custom", status: "completed" });
    const [japaneseGroup] = nodesOfActivity(japanese);
    expect(japaneseGroup?.summary.label).toBe(
      "ファイル変更 2件 · コマンド 1件 · Web検索 1件 · スキル 1件 · ツール 1件 · 失敗 1件",
    );
  });
});

describe("activity classification", () => {
  function classify(update: Record<string, unknown>): string {
    let state = start();
    state = tool(state, "t1", update);
    return classifyToolCall(toolEntity(state, "t1"));
  }

  it("Command evidence classifies a call", () => {
    expect(classify({ title: "Ambiguous title", kind: "other", content: [{ type: "terminal", terminalId: "t1" }] }))
      .toBe("command");
    expect(classify({ title: "Any title", kind: "execute" })).toBe("command");
  });

  it("File-change evidence classifies a call", () => {
    expect(classify({ title: "Ambiguous", kind: "other", content: [diff("Notes/A.md")] })).toBe("fileChange");
    expect(classify({ title: "Edit", kind: "edit" })).toBe("fileChange");
    expect(classify({ title: "Delete", kind: "delete" })).toBe("fileChange");
    expect(classify({ title: "Move", kind: "move" })).toBe("fileChange");
  });

  it("Command evidence wins over file-change evidence", () => {
    expect(classify({ kind: "execute", content: [diff("Notes/A.md")] })).toBe("command");
    expect(classify({
      kind: "edit",
      content: [{ type: "terminal", terminalId: "t1" }, diff("Notes/A.md")],
    })).toBe("command");
  });

  it("Only explicit identifiers count as web search or skill use", () => {
    expect(classify({ title: "Search web", kind: "web_search" })).toBe("webSearch");
    expect(classify({ title: "Any", rawInput: { action: "internet_search" } })).toBe("webSearch");
    expect(classify({ title: "Any", toolName: "google-search" })).toBe("webSearch");
    expect(classify({ title: "websearch" })).toBe("webSearch");
    expect(classify({ title: "Load", kind: "load_skill" })).toBe("skill");
    expect(classify({ title: "Any", rawInput: { action: "skill_load" } })).toBe("skill");
    expect(classify({ title: "skill" })).toBe("skill");
    expect(classify({ title: "Lookup docs", kind: "search", rawInput: { query: "web_search" } })).toBe("tool");
    expect(classify({ title: "Fetch page", kind: "fetch" })).toBe("tool");
  });

  it("User-attached skills are not skill execution", () => {
    let state = start();
    state = user(state, "u1", "Use this", [{ type: "skill", name: "review" }]);
    state = tool(state, "t1", { title: "Generic", kind: "search", status: "completed" });

    const [group] = nodesOfActivity(state);
    expect(group?.summary.counts.skills).toBe(0);
    expect(group?.summary.counts.tools).toBe(1);
    expect(group?.summary.label).not.toContain("skill");
  });

  it("Unclassified calls remain tools", () => {
    expect(classify({ title: "Mystery", kind: "custom_preview" })).toBe("tool");
    expect(classify({ title: "No kind" })).toBe("tool");
    expect(classify({ kind: "other", rawInput: { description: "web search" } })).toBe("tool");
  });
});

describe("thought handling", () => {
  it("A thought-only run has no outer group", () => {
    let state = start();
    state = user(state, "u1", "Think");
    state = thought(state, "t1", "First");
    state = thought(state, "t2", "Second");
    state = thought(state, "t3", "Third");
    state = agent(state, "a1", "Answer");

    const [group] = nodesOfActivity(state);
    expect(group?.thoughtsOnly).toBe(true);
    expect(group?.rows).toHaveLength(1);
    expect(group?.rows[0]).toMatchObject({ kind: "reasoning", thoughtCount: 3, label: "3 thoughts" });
    expect(group?.summary.label).toBe("3 thoughts");
    expect(group?.summary.counts).toEqual({ files: 0, commands: 0, webSearches: 0, skills: 0, tools: 0 });
    expect(group?.key.startsWith("activity:")).toBe(true);
    expect(activityTimeline(state).map((node) => node.kind)).toEqual(["entity", "activity", "entity"]);
  });

  it("Consecutive thoughts nest inside a group", () => {
    let state = start();
    state = user(state, "u1", "Work");
    state = thought(state, "t1", "One");
    state = thought(state, "t2", "Two");
    state = tool(state, "c1", { kind: "execute", status: "completed" });

    const [group] = nodesOfActivity(state);
    expect(group?.thoughtsOnly).toBe(false);
    expect(group?.rows.map((row) => row.kind)).toEqual(["reasoning", "call"]);
    expect(group?.rows[0]).toMatchObject({ thoughtCount: 2, label: "2 thoughts" });
    if (group?.rows[0]?.kind === "reasoning") {
      expect(group.rows[0].entities.map((entity) => entity.id)).toEqual(["t1", "t2"]);
      expect(group.rows[0].key).toBe(`thoughts:agent_thought:t1`);
    }
  });

  it("Separated thoughts stay separate", () => {
    let state = start();
    state = user(state, "u1", "Work");
    state = thought(state, "t1", "Before");
    state = tool(state, "c1", { kind: "execute", status: "completed" });
    state = thought(state, "t2", "After");

    const [group] = nodesOfActivity(state);
    expect(group?.rows.map((row) => row.kind)).toEqual(["reasoning", "call", "reasoning"]);
    expect(group?.rows.filter((row) => row.kind === "reasoning").map((row) => row.kind === "reasoning" ? row.label : ""))
      .toEqual(["1 thought", "1 thought"]);
  });
});

describe("expanded activity order and files", () => {
  it("Original activity order is preserved", () => {
    let state = start();
    state = user(state, "u1", "Order");
    state = tool(state, "c1", { title: "Run", kind: "execute", status: "completed" });
    state = tool(state, "f1", { kind: "edit", status: "completed", content: [diff("Notes/A.md")] });
    state = tool(state, "w1", { title: "Search", kind: "web_search", status: "completed" });
    state = tool(state, "f2", { kind: "edit", status: "completed", content: [diff("Notes/B.md")] });
    state = tool(state, "c2", { title: "Lint", kind: "execute", status: "failed" });

    const [group] = nodesOfActivity(state);
    expect(group?.rows.map((row) => row.kind === "call" ? row.category : row.kind)).toEqual([
      "command", "files", "webSearch", "files", "command",
    ]);
    const ids = group!.rows.flatMap((row) => {
      if (row.kind === "call") return [row.entity.id];
      if (row.kind === "files") return row.files.flatMap((file) => file.key);
      return row.kind;
    });
    const serialized = JSON.stringify(ids);
    expect(serialized.indexOf("c1")).toBeLessThan(serialized.indexOf("f1"));
    expect(serialized.indexOf("f1")).toBeLessThan(serialized.indexOf("w1"));
    expect(serialized.indexOf("w1")).toBeLessThan(serialized.indexOf("f2"));
    expect(serialized.indexOf("f2")).toBeLessThan(serialized.indexOf("c2"));
  });

  it("Adjacent file changes share one file list", () => {
    let state = start();
    state = user(state, "u1", "Edit");
    state = tool(state, "f1", { kind: "edit", status: "completed", content: [diff("Notes/Release.md", "modify", "first patch")] });
    state = tool(state, "f2", { kind: "edit", status: "completed", content: [diff("Notes/Release.md", "modify", "second patch")] });
    state = tool(state, "f3", { kind: "edit", status: "completed", content: [diff("Notes/Summary.md", "modify", "third patch")] });

    const [group] = nodesOfActivity(state);
    const fileLists = group?.rows.filter((row): row is FilesActivityRow => row.kind === "files") ?? [];
    expect(fileLists).toHaveLength(1);
    const [list] = fileLists;
    expect(list?.files.map((file) => file.path)).toEqual(["Notes/Release.md", "Notes/Summary.md"]);
    const release = list?.files[0];
    expect(release).toMatchObject({ operation: "modify", label: "modify Notes/Release.md" });
    expect(release?.diffs.map((block) => block.patch?.text)).toEqual(["first patch", "second patch"]);
    expect(list?.files[1]?.diffs.map((block) => block.patch?.text)).toEqual(["third patch"]);
    expect(new Set(list?.files.map((file) => file.key)).size).toBe(2);
  });

  it("Non-adjacent file changes stay separate", () => {
    let state = start();
    state = user(state, "u1", "Edit");
    state = tool(state, "f1", { kind: "edit", status: "completed", content: [diff("Notes/A.md")] });
    state = tool(state, "c1", { kind: "execute", status: "completed" });
    state = tool(state, "f2", { kind: "edit", status: "completed", content: [diff("Notes/B.md")] });

    const [group] = nodesOfActivity(state);
    expect(group?.rows.map((row) => row.kind === "files" ? "files" : row.kind === "call" ? row.category : row.kind))
      .toEqual(["files", "command", "files"]);
    expect(filesRow(group!).files.map((file) => file.path)).toEqual(["Notes/A.md"]);
    const second = group!.rows[2];
    expect(second?.kind === "files" ? second.files.map((file) => file.path) : []).toEqual(["Notes/B.md"]);
  });

  it("An unseparable multi-file diff is shown once", () => {
    let state = start();
    state = user(state, "u1", "Edit both");
    const block = {
      type: "diff",
      changes: [
        { path: "Notes/A.md", operation: "modify" },
        { path: "Notes/B.md", operation: "modify" },
      ],
      patch: { format: "diff", text: "combined patch covering two files" },
    };
    state = tool(state, "f1", { kind: "edit", status: "completed", content: [block] });

    const [group] = nodesOfActivity(state);
    expect(group?.summary.counts.files).toBe(2);
    const list = filesRow(group!);
    expect(list.combinedDiffs).toHaveLength(1);
    expect(list.combinedDiffs[0]?.patch?.text).toBe("combined patch covering two files");
    expect(list.files.map((file) => file.path)).toEqual(["Notes/A.md", "Notes/B.md"]);
    expect(list.files.flatMap((file) => file.diffs)).toEqual([]);
    const occurrences = JSON.stringify(group).match(/combined patch covering two files/g) ?? [];
    expect(occurrences).toHaveLength(1);
  });

  it("A pathless file change remains visible", () => {
    let state = start();
    state = user(state, "u1", "Format");
    state = tool(state, "f1", { title: "Format", kind: "edit", status: "completed" });

    const [group] = nodesOfActivity(state);
    const list = filesRow(group!);
    expect(list.files).toHaveLength(1);
    expect(list.files[0]?.path).toBeUndefined();
    expect(list.files[0]?.label).toBe("File change");
    expect(group?.summary.counts.files).toBe(1);
  });

  it("Commands show detail only when opened", () => {
    let state = start();
    state = user(state, "u1", "Commands");
    state = tool(state, "c1", {
      title: "Run tests",
      kind: "execute",
      status: "completed",
      rawInput: { command: "npm test -- --runInBand" },
      content: [{ type: "content", content: { type: "text", text: "Tests passed" } }],
    });
    state = tool(state, "c2", { title: "  Trimmed command title  ", kind: "execute", status: "completed" });
    state = tool(state, "c3", { kind: "execute", status: "pending" });

    const [group] = nodesOfActivity(state);
    const rows = group?.rows.filter((row) => row.kind === "call" && row.category === "command") ?? [];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ command: "npm test -- --runInBand", title: "Run tests" });
    expect(rows[1]).toMatchObject({ command: "Trimmed command title" });
    expect(rows[2]?.kind === "call" ? rows[2].command : undefined).toBe("Command");
    const presentation = toolCallPresentation(toolEntity(state, "c1"));
    expect(presentation.output).toBe("Tests passed");
    expect(presentation.statusLabel).toBe("Completed");
  });

  it("Other activities remain individual rows", () => {
    let state = start();
    state = user(state, "u1", "More");
    state = tool(state, "w1", { kind: "web_search", status: "completed" });
    state = tool(state, "w2", { kind: "web_search", status: "completed" });
    state = tool(state, "k1", { kind: "skill", status: "completed" });
    state = tool(state, "k2", { kind: "load_skill", status: "failed" });
    state = tool(state, "t1", { kind: "search", status: "completed" });
    state = tool(state, "t2", { kind: "fetch", status: "cancelled" });

    const [group] = nodesOfActivity(state);
    expect(group?.rows.map((row) => row.kind === "call" ? row.category : row.kind)).toEqual([
      "webSearch", "webSearch", "skill", "skill", "tool", "tool",
    ]);
    expect(group?.rows.map((row) => row.key)).toEqual([
      "tool_call:w1", "tool_call:w2", "tool_call:k1", "tool_call:k2", "tool_call:t1", "tool_call:t2",
    ]);
    expect(toolCallPresentation(toolEntity(state, "k2")).statusLabel).toBe("Failed");
    expect(toolCallPresentation(toolEntity(state, "t2")).statusLabel).toBe("Cancelled");
  });
});

describe("streaming identity and disclosure state", () => {
  it("An open group stays open during updates", () => {
    let state = start();
    state = user(state, "u1", "Stream");
    state = tool(state, "c1", {
      title: "Run tests",
      kind: "execute",
      status: "in_progress",
      content: [{ type: "terminal", terminalId: "t1" }],
    });
    const before = nodesOfActivity(state)[0]!;
    const disclosure = new DisclosureState();
    disclosure.set(before.key, true);
    disclosure.set(before.rows[0]!.key, true);

    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", command: "npm test" }));
    state = applySessionUpdate(state, chunk("terminal_output_chunk", { terminalId: "t1", data: Buffer.from("ok\n").toString("base64") }));
    state = tool(state, "c1", {
      status: "failed",
      content: [{ type: "content", content: { type: "text", text: "one failure" } }, { type: "terminal", terminalId: "t1" }],
    });
    state = idle(state);
    const after = nodesOfActivity(state)[0]!;
    expect(after.key).toBe(before.key);
    expect(after.summary.failedCount).toBe(1);
    expect(after.summary.running).toBe(false);
    disclosure.retain(disclosureKeys(activityTimeline(state)));
    expect(disclosure.isOpen(before.key)).toBe(true);
    expect(disclosure.isOpen(before.rows[0]!.key)).toBe(true);
  });

  it("New work appends inside an open group", () => {
    let state = start();
    state = user(state, "u1", "Append");
    state = thought(state, "t1");
    const before = nodesOfActivity(state)[0]!;
    expect(before.thoughtsOnly).toBe(true);
    const disclosure = new DisclosureState();
    disclosure.set(before.key, true);

    state = tool(state, "c1", { kind: "execute", status: "in_progress" });
    const after = nodesOfActivity(state)[0]!;
    expect(after.key).toBe(before.key);
    expect(after.thoughtsOnly).toBe(false);
    expect(after.rows.map((row) => row.kind)).toEqual(["reasoning", "call"]);
    disclosure.retain(disclosureKeys(activityTimeline(state)));
    expect(disclosure.isOpen(before.key)).toBe(true);
    expect(disclosure.isOpen(after.rows[1]!.key)).toBe(false);
    expect(after.rows[1]!.key).toBe("tool_call:c1");
  });

  it("A later group starts collapsed", () => {
    let state = start();
    state = user(state, "u1", "Turns");
    state = tool(state, "c1", { kind: "execute", status: "completed" });
    state = agent(state, "a1", "A visible message.");
    state = tool(state, "c2", { kind: "execute", status: "in_progress" });
    const [first, second] = nodesOfActivity(state);
    expect(first?.key).not.toBe(second?.key);
    const disclosure = new DisclosureState();
    disclosure.set(first!.key, true);
    disclosure.retain(disclosureKeys(activityTimeline(state)));
    expect(disclosure.isOpen(first!.key)).toBe(true);
    expect(disclosure.isOpen(second!.key)).toBe(false);
  });
});
