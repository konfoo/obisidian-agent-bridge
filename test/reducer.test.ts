import { describe, expect, it } from "vitest";
import { applySessionUpdate } from "../src/session/reducer";
import { createSessionState, entityKey, forkCursorBefore, skillEntriesOf, skillLabel, slashCommandsOf, textOf } from "../src/session/state";

const chunk = (sessionUpdate: string, rest: Record<string, unknown>) => ({ sessionUpdate, ...rest });

describe("session reducer", () => {
  it("creates entities in first-seen order and patches them in place", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", { state: "running" }));
    state = applySessionUpdate(state, chunk("agent_message_chunk", { messageId: "m1", content: { type: "text", text: "Hel" } }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", title: "ls", status: "in_progress" }));
    state = applySessionUpdate(state, chunk("agent_message_chunk", { messageId: "m1", content: { type: "text", text: "lo" } }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", status: "completed", title: null }));
    state = applySessionUpdate(state, chunk("state_update", { state: "idle", stopReason: "end_turn" }));

    expect(state.entities.map(entityKey)).toEqual(["agent_message:m1", "tool_call:t1"]);
    expect(state.entities[0]).toMatchObject({ kind: "message", content: [{ text: "Hel" }, { text: "lo" }] });
    expect(textOf((state.entities[0] as unknown as { content: never }).content)).toBe("Hello");
    // Patch semantics: a later update changes given fields and clears fields set to null.
    expect(state.entities[1]).toMatchObject({ kind: "tool_call", status: "completed" });
    expect((state.entities[1] as { title?: string }).title).toBeUndefined();
    expect(state.foreground).toBe("idle");
    expect(state.stopReason).toBe("end_turn");
  });

  it("keeps message types separate even when they share an id", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("agent_thought_chunk", { messageId: "x", content: { type: "text", text: "thinking" } }));
    state = applySessionUpdate(state, chunk("agent_message_chunk", { messageId: "x", content: { type: "text", text: "answer" } }));
    expect(state.entities.map(entityKey)).toEqual(["agent_thought:x", "agent_message:x"]);
  });

  it("replaces content on a full message update and leaves it when content is omitted", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("agent_message_chunk", { messageId: "m", content: { type: "text", text: "a" } }));
    state = applySessionUpdate(state, chunk("agent_message", { messageId: "m" }));
    expect(textOf((state.entities[0] as unknown as { content: never }).content)).toBe("a");
    state = applySessionUpdate(state, chunk("agent_message", { messageId: "m", content: [{ type: "text", text: "b" }] }));
    expect(textOf((state.entities[0] as unknown as { content: never }).content)).toBe("b");
  });

  it("records errors and background work on the idle update", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", { state: "running", background: [] }));
    state = applySessionUpdate(
      state,
      chunk("state_update", { state: "idle", stopReason: "error", error: { code: -32603, message: "boom" }, background: [{ type: "terminal", terminalId: "t" }] }),
    );
    expect(state.error).toEqual({ code: -32603, message: "boom" });
    expect(state.background).toHaveLength(1);
  });

  it("clears the previous stop reason when work starts again", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", { state: "idle", stopReason: "cancelled" }));
    state = applySessionUpdate(state, chunk("state_update", { state: "running" }));
    expect(state.stopReason).toBeUndefined();
    expect(state.foreground).toBe("running");
  });

  it("collects notices and usage without touching the timeline", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("notice", { severity: "warning", title: "MCP unavailable", description: "Continuing." }));
    state = applySessionUpdate(state, chunk("usage_update", { used: 10, size: 100 }));
    expect(state.notices).toHaveLength(1);
    expect(state.usage).toEqual({ used: 10, size: 100, tokens: undefined });
    expect(state.entities).toHaveLength(0);
  });

  it("keeps unknown update variants once per entity id", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("plan_update", { planId: "p1", plan: { entries: [] } }));
    state = applySessionUpdate(state, chunk("plan_update", { planId: "p1", plan: { entries: [1] } }));
    expect(state.entities).toHaveLength(1);
  });
});

describe("terminals", () => {
  it("collects terminal output and exit status", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", command: "ls", cwd: "/tmp" });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_output_chunk", terminalId: "t1", data: "a.txt\n" });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_output_chunk", terminalId: "t1", data: "b.txt\n" });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", exitStatus: { exitCode: 0 } });
    expect(state.terminals.t1).toMatchObject({ command: "ls", cwd: "/tmp", output: "a.txt\nb.txt\n", exitStatus: { exitCode: 0 } });
  });
});

describe("session cursors", () => {
  it("stores forkable cursors and patches them by id", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("cursor_update", {
      cursorId: "before:t1",
      capabilities: { fork: {} },
      anchor: { type: "user_message", messageId: "m2", position: "before" },
    }));
    expect(forkCursorBefore(state, "m2")).toMatchObject({ cursorId: "before:t1", canFork: true, position: "before" });

    state = applySessionUpdate(state, chunk("cursor_update", { cursorId: "before:t1", capabilities: null, anchor: null }));
    expect(forkCursorBefore(state, "m2")).toBeUndefined();
    expect(state.cursors["before:t1"]).toMatchObject({ messageId: undefined, canFork: false });
  });
});

describe("slash commands", () => {
  it("replaces the advertised list and exposes only standard commands to the composer", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("available_commands_update", {
      availableCommands: [
        { type: "command", name: "web", description: "Search", input: { type: "text", hint: "query" } },
        { type: "skill", name: "review", description: "Review changes" },
        { type: "_custom", name: "internal", description: "Custom" },
      ],
    }));
    expect(state.commands.map((command) => command.name)).toEqual(["web", "review", "internal"]);
    expect(slashCommandsOf(state).map((command) => command.name)).toEqual(["web"]);

    state = applySessionUpdate(state, chunk("available_commands_update", { availableCommands: [] }));
    expect(state.commands).toEqual([]);
  });
});

describe("token usage", () => {
  it("accumulates per-turn usage and keeps the latest cumulative cost", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", { state: "running" }));
    state = applySessionUpdate(state, chunk("state_update", {
      state: "idle",
      stopReason: "end_turn",
      usage: {
        totalTokens: 100,
        inputTokens: 60,
        outputTokens: 10,
        thoughtTokens: 5,
        cachedReadTokens: 30,
        cachedWriteTokens: 0,
      },
    }));
    expect(state.usage?.total).toEqual({
      totalTokens: 100,
      inputTokens: 60,
      outputTokens: 10,
      thoughtTokens: 5,
      cachedReadTokens: 30,
      cachedWriteTokens: 0,
    });

    state = applySessionUpdate(state, chunk("state_update", { state: "running" }));
    state = applySessionUpdate(state, chunk("state_update", {
      state: "idle",
      stopReason: "end_turn",
      usage: { totalTokens: 50, inputTokens: 20, outputTokens: 30 },
    }));
    expect(state.usage?.total).toEqual({
      totalTokens: 150,
      inputTokens: 80,
      outputTokens: 40,
      thoughtTokens: 5,
      cachedReadTokens: 30,
      cachedWriteTokens: 0,
    });

    state = applySessionUpdate(state, chunk("usage_update", { used: 1000, size: 2000, cost: { amount: 0.01, currency: "USD" } }));
    expect(state.usage?.used).toBe(1000);
    expect(state.usage?.size).toBe(2000);
    expect(state.usage?.cost).toEqual({ amount: 0.01, currency: "USD" });
    expect(state.usage?.total?.totalTokens).toBe(150);

    state = applySessionUpdate(state, chunk("usage_update", { used: 900, size: 2000, cost: null }));
    expect(state.usage?.used).toBe(900);
    expect(state.usage?.cost).toBeUndefined();
  });

  it("does not add usage from an idle snapshot without active work", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", {
      state: "idle",
      stopReason: "end_turn",
      usage: { totalTokens: 100, inputTokens: 60, outputTokens: 40 },
    }));
    expect(state.usage?.lastTurn?.totalTokens).toBe(100);
    expect(state.usage?.total).toBeUndefined();
  });
});

describe("config options", () => {
  it("replaces the complete list on config_option_update", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("config_option_update", {
      configOptions: [
        { configId: "mode", name: "Mode", category: "mode", type: "select", currentValue: "agent", options: [{ value: "agent", name: "Auto review" }] },
        { configId: "fast-mode", name: "Fast mode", category: "speed", type: "boolean", currentValue: false },
        { configId: "_future", name: "Future", type: "_custom", currentValue: "x" },
      ],
    }));
    expect(state.configOptions.map((option) => option.configId)).toEqual(["mode", "fast-mode", "_future"]);
    expect(state.configOptions[0]?.currentValue).toBe("agent");

    state = applySessionUpdate(state, chunk("config_option_update", {
      configOptions: [
        { configId: "model", name: "Model", category: "model", type: "select", currentValue: "m2", options: [{ value: "m2", name: "Model 2" }] },
      ],
    }));
    expect(state.configOptions.map((option) => option.configId)).toEqual(["model"]);
    expect(state.configOptions[0]?.currentValue).toBe("m2");
    // Config updates are session state, not transcript entities.
    expect(state.entities).toHaveLength(0);
  });
});

describe("skills", () => {
  it("finds skill entries and keeps Codex's $-prefixed commands as skills", () => {
    const state = createSessionState("s1");
    state.commands = [
      { type: "command", name: "plan", description: "Plan" },
      { type: "skill", name: "review", description: "Review" },
      { type: "command", name: "$legacy", description: "Legacy skill" },
    ];
    expect(skillEntriesOf(state).map(skillLabel)).toEqual(["$review", "$legacy"]);
    expect(skillLabel({ type: "skill", name: "$odd", description: "Odd" })).toBe("$odd");
  });
});
