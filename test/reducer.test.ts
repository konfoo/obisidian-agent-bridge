import { describe, expect, it } from "vitest";
import { applySessionUpdate } from "../src/session/reducer";
import { createSessionState, effectiveToolStatus, entityKey, forkCursorBefore, skillEntriesOf, skillLabel, slashCommandsOf, textOf, type SessionEntity, type ToolCallEntity } from "../src/session/state";
import { toolContentTextOf } from "../src/ui/message-text";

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

describe("ACP v2 tool content", () => {
  const tool = (state: ReturnType<typeof createSessionState>, id = "t1") =>
    state.entities.find((entity): entity is ToolCallEntity => entity.kind === "tool_call" && entity.id === id);
  const standard = (text: string) => ({ type: "content", content: { type: "text", text } });

  it("unwraps standard content items for display", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", {
      toolCallId: "t1",
      title: "Read",
      status: "in_progress",
      content: [standard("hello")],
    }));
    const entity = tool(state);
    expect(entity?.content).toEqual([standard("hello")]);
    expect(toolContentTextOf(entity?.content)).toBe("hello");
    expect(toolContentTextOf(entity?.content)).not.toContain("[content]");
  });

  it("appends content chunks in arrival order", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", title: "Read", status: "in_progress" }));
    state = applySessionUpdate(state, chunk("tool_call_content_chunk", { toolCallId: "t1", content: standard("first") }));
    state = applySessionUpdate(state, chunk("tool_call_content_chunk", { toolCallId: "t1", content: standard(" second") }));
    const entity = tool(state);
    expect(entity?.content).toEqual([standard("first"), standard(" second")]);
    expect(toolContentTextOf(entity?.content)).toBe("first second");
  });

  it("replaces tool content with a concrete array and clears it on null or empty", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", title: "Read", status: "in_progress" }));
    state = applySessionUpdate(state, chunk("tool_call_content_chunk", { toolCallId: "t1", content: standard("old") }));
    state = applySessionUpdate(state, chunk("tool_call_update", {
      toolCallId: "t1",
      status: "completed",
      content: [standard("new")],
    }));
    expect(tool(state)?.content).toEqual([standard("new")]);
    expect(tool(state)).toMatchObject({ title: "Read", status: "completed" });

    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", content: null }));
    expect(tool(state)?.content).toEqual([]);
    expect(tool(state)).toMatchObject({ title: "Read", status: "completed" });

    state = applySessionUpdate(state, chunk("tool_call_content_chunk", { toolCallId: "t1", content: standard("again") }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", content: [] }));
    expect(tool(state)?.content).toEqual([]);
  });

  it("keeps tool content when content is omitted", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_content_chunk", { toolCallId: "t1", content: standard("keep") }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", status: "completed" }));
    expect(tool(state)?.content).toEqual([standard("keep")]);
    expect(toolContentTextOf(tool(state)?.content)).toBe("keep");
  });

  it("preserves unknown tool content and shows a generic placeholder", () => {
    let state = createSessionState("s1");
    const custom = { type: "_custom", payload: { secret: "raw-json" } };
    state = applySessionUpdate(state, chunk("tool_call_update", {
      toolCallId: "t1",
      content: [standard("visible "), custom],
    }));
    expect(tool(state)?.content).toEqual([standard("visible "), custom]);
    const text = toolContentTextOf(tool(state)?.content);
    expect(text).toBe("visible [_custom]");
    expect(text).not.toContain("raw-json");
    expect(text).not.toContain("{");
  });
});

describe("ACP v2 tool status", () => {
  const tool = (state: ReturnType<typeof createSessionState>) =>
    state.entities.find((entity): entity is ToolCallEntity => entity.kind === "tool_call" && entity.id === "t1");

  it("defaults new tool calls to pending", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", title: "Read" }));
    expect(tool(state)?.status).toBe("pending");
    expect(effectiveToolStatus(tool(state)?.status)).toBe("pending");
  });

  it("keeps omitted status and resets null status to pending", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", status: "in_progress" }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", title: "Read" }));
    expect(tool(state)?.status).toBe("in_progress");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", status: null }));
    expect(tool(state)?.status).toBe("pending");
  });

  it("keeps an unrecognized status stored but treats it as in progress", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "t1", status: "mystery" }));
    expect(tool(state)?.status).toBe("mystery");
    expect(effectiveToolStatus(tool(state)?.status)).toBe("in_progress");
  });
});

describe("ACP v2 background work snapshots", () => {
  const background = (state: ReturnType<typeof createSessionState>) => state.background;

  it("replaces the previous list with a concrete snapshot in order", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", {
      state: "idle",
      background: [
        { type: "terminal", terminalId: "t1" },
        { type: "tool_call", toolCallId: "c1" },
      ],
    }));
    const next = [
      { type: "subagent", sessionId: "sub1" },
      { type: "_custom", payload: { secret: "raw-json" } },
    ];
    state = applySessionUpdate(state, chunk("state_update", { background: next }));

    expect(background(state)).toEqual(next);
    // Preserve unknown entries and fields without retaining dropped entries.
    expect(background(state)?.[1]).toEqual({ type: "_custom", payload: { secret: "raw-json" } });
    expect(state.foreground).toBe("idle");
  });

  it("reports no background work for an empty snapshot", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", {
      state: "running",
      background: [{ type: "terminal", terminalId: "t1" }],
    }));
    state = applySessionUpdate(state, chunk("state_update", { background: [] }));
    expect(background(state)).toEqual([]);
    expect(background(state) ?? []).toHaveLength(0);
  });

  it("starts fresh states without reported background entries", () => {
    const fresh = createSessionState("s1");
    expect(background(fresh)).toBeUndefined();
    let state = applySessionUpdate(fresh, chunk("state_update", { state: "idle" }));
    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", command: "npm test" }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", title: "Search", status: "in_progress" }));
    state = applySessionUpdate(state, chunk("state_update", { state: "running" }));
    expect(background(state)).toBeUndefined();
  });

  it("clears the previous list when background is omitted or null", () => {
    for (const update of [
      { state: "idle" },
      { state: "idle", background: null },
    ]) {
      let state = createSessionState("s1");
      state = applySessionUpdate(state, chunk("state_update", {
        state: "running",
        background: [
          { type: "tool_call", toolCallId: "c1" },
          { type: "subagent", sessionId: "sub1" },
        ],
      }));
      state = applySessionUpdate(state, chunk("state_update", update));
      expect(background(state)).toBeUndefined();
      expect(state.foreground).toBe("idle");
    }
  });

  it("keeps foreground unchanged when only background is reported or updated", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("state_update", { state: "idle" }));
    state = applySessionUpdate(state, chunk("state_update", {
      background: [
        { type: "terminal", terminalId: "t1" },
        { type: "tool_call", toolCallId: "c1" },
        { type: "subagent", sessionId: "sub1" },
      ],
    }));
    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", command: "npm run watch" }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", title: "Index", status: "in_progress" }));
    state = applySessionUpdate(state, chunk("state_update", { background: [{ type: "terminal", terminalId: "t1" }] }));

    expect(state.foreground).toBe("idle");
    expect(state.stopReason).toBeUndefined();
    expect(background(state)).toEqual([{ type: "terminal", terminalId: "t1" }]);
    expect(state.terminals.t1).toMatchObject({ command: "npm run watch" });
    expect(state.entities.find((entity) => entity.kind === "tool_call")).toMatchObject({ id: "c1", status: "in_progress" });
  });
});

describe("ACP v2 cancellation capabilities", () => {
  it("retains terminal cancellation capabilities with patch semantics", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", command: "watch" }));
    expect(state.terminals.t1?.canCancel).toBe(false);

    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", capabilities: { cancel: {} } }));
    expect(state.terminals.t1?.canCancel).toBe(true);

    // Omitted capabilities preserve the advertised control.
    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", command: "watch --fast" }));
    expect(state.terminals.t1?.canCancel).toBe(true);

    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", capabilities: null }));
    expect(state.terminals.t1?.canCancel).toBe(false);

    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", capabilities: { cancel: {} } }));
    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", capabilities: { cancel: null } }));
    expect(state.terminals.t1?.canCancel).toBe(false);

    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", capabilities: { cancel: {} } }));
    state = applySessionUpdate(state, chunk("terminal_update", { terminalId: "t1", capabilities: {} }));
    expect(state.terminals.t1?.canCancel).toBe(false);
  });

  it("retains tool-call cancellation capabilities with patch semantics", () => {
    const tool = (state: ReturnType<typeof createSessionState>) =>
      state.entities.find((entity): entity is ToolCallEntity => entity.kind === "tool_call" && entity.id === "c1");
    let state = createSessionState("s1");
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", title: "Index", status: "in_progress" }));
    expect(tool(state)?.canCancel).toBe(false);

    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", capabilities: { cancel: {} } }));
    expect(tool(state)?.canCancel).toBe(true);
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", title: "Index notes" }));
    expect(tool(state)?.canCancel).toBe(true);

    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", capabilities: null }));
    expect(tool(state)?.canCancel).toBe(false);

    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", capabilities: { cancel: {} } }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", capabilities: {} }));
    expect(tool(state)?.canCancel).toBe(false);

    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", capabilities: { cancel: {} } }));
    state = applySessionUpdate(state, chunk("tool_call_update", { toolCallId: "c1", capabilities: { cancel: null } }));
    expect(tool(state)?.canCancel).toBe(false);
  });
});

describe("ACP v2 full message content", () => {
  const contentOf = (entity: SessionEntity | undefined) => entity?.kind === "message" ? entity.content : undefined;
  for (const kind of ["user_message", "agent_message", "agent_thought", "session_message"]) {
    it(`clears ${kind} content on null, keeps omitted content, and replaces concrete content`, () => {
      let state = createSessionState("s1");
      state = applySessionUpdate(state, chunk(`${kind}_chunk`, { messageId: "m1", content: { type: "text", text: "a" } }));
      state = applySessionUpdate(state, chunk(kind, { messageId: "m1" }));
      expect(textOf(contentOf(state.entities[0]))).toBe("a");
      state = applySessionUpdate(state, chunk(kind, { messageId: "m1", content: [{ type: "text", text: "b" }] }));
      expect(textOf(contentOf(state.entities[0]))).toBe("b");
      state = applySessionUpdate(state, chunk(kind, { messageId: "m1", content: null }));
      expect(contentOf(state.entities[0])).toEqual([]);
    });
  }
});

describe("terminals", () => {
  const b64 = (value: string | Uint8Array) => Buffer.from(value).toString("base64");
  const decoded = (output: Uint8Array) => new TextDecoder().decode(output);
  const terminal = (state: ReturnType<typeof createSessionState>, id = "t1") => state.terminals[id];

  it("decodes independently base64-encoded output chunks and appends their bytes", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", command: "ls", cwd: "/tmp" });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_output_chunk", terminalId: "t1", data: b64("a.txt\n") });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_output_chunk", terminalId: "t1", data: b64("b.txt\n") });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", exitStatus: { exitCode: 0 } });
    const current = terminal(state);
    expect(current).toMatchObject({ command: "ls", cwd: "/tmp", exitStatus: { exitCode: 0 } });
    expect(current?.output).toBeInstanceOf(Uint8Array);
    expect(decoded(current!.output)).toBe("a.txt\nb.txt\n");
  });

  it("keeps a UTF-8 character split across chunks intact", () => {
    const bytes = Buffer.from("café\n", "utf8");
    const split = bytes.indexOf(0xc3) + 1;
    let state = createSessionState("s1");
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_output_chunk",
      terminalId: "t1",
      data: bytes.subarray(0, split).toString("base64"),
    });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_output_chunk",
      terminalId: "t1",
      data: bytes.subarray(split).toString("base64"),
    });
    expect(decoded(terminal(state)!.output)).toBe("café\n");
  });

  it("replaces accumulated bytes with an output snapshot and clears on null", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, { sessionUpdate: "terminal_output_chunk", terminalId: "t1", data: b64("old\n") });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "t1",
      output: { data: b64("snapshot\n") },
    });
    expect(decoded(terminal(state)!.output)).toBe("snapshot\n");

    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", command: "pwd" });
    expect(decoded(terminal(state)!.output)).toBe("snapshot\n");

    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", output: null });
    expect(terminal(state)?.output).toEqual(new Uint8Array());
  });

  it("clears fields on null and keeps omitted fields", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "t1",
      command: "ls",
      cwd: "/tmp",
      exitStatus: { exitCode: 0 },
    });
    state = applySessionUpdate(state, { sessionUpdate: "terminal_update", terminalId: "t1", command: "pwd" });
    expect(terminal(state)).toMatchObject({ command: "pwd", cwd: "/tmp", exitStatus: { exitCode: 0 } });

    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "t1",
      command: null,
      cwd: null,
      exitStatus: null,
    });
    expect(terminal(state)?.command).toBeUndefined();
    expect(terminal(state)?.cwd).toBeUndefined();
    expect(terminal(state)?.exitStatus).toBeUndefined();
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
