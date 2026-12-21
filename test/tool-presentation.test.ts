import { describe, expect, it } from "vitest";
import { applySessionUpdate } from "../src/session/reducer";
import { createSessionState, type ToolCallEntity } from "../src/session/state";
import { strings } from "../src/i18n";
import { toolCallPresentation } from "../src/ui/tool-presentation";

function toolState(update: Record<string, unknown>) {
  let state = createSessionState("s1");
  state = applySessionUpdate(state, { sessionUpdate: "tool_call_update", toolCallId: "t1", ...update });
  const entity = state.entities.find((candidate): candidate is ToolCallEntity => candidate.kind === "tool_call");
  if (!entity) throw new Error("missing tool call");
  return { state, entity };
}

describe("tool card presentation", () => {
  it("shows the inner text of standard ACP v2 tool content", () => {
    const { state, entity } = toolState({
      title: "Inspect",
      content: [{ type: "content", content: { type: "text", text: "hello" } }],
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.output).toBe("hello");
    expect(presentation.output).not.toContain("[content]");
  });

  it("shows a generic placeholder for unknown tool content without raw JSON", () => {
    const { state, entity } = toolState({
      content: [{ type: "_custom", payload: { secret: "raw-json" } }],
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.output).toBe("[_custom]");
    expect(presentation.output).not.toContain("raw-json");
  });

  it("labels a new tool call pending with the pending treatment", () => {
    const { state, entity } = toolState({ title: "Inspect" });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.status).toBe("pending");
    expect(presentation.statusLabel).toBe(strings.tool.status.pending);
    expect(presentation.icon).toBe("circle");
  });

  it("shows an unrecognized status as in progress", () => {
    const { state, entity } = toolState({ title: "Inspect", status: "mystery" });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.status).toBe("in_progress");
    expect(presentation.statusLabel).toBe(strings.tool.status.in_progress);
    expect(presentation.icon).toBe("loader");
  });

  it("shows decoded terminal output for terminal content", () => {
    const encoded = Buffer.from("café output\n", "utf8").toString("base64");
    let state = createSessionState("s1");
    state = applySessionUpdate(state, {
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      title: "Run tests",
      status: "in_progress",
      content: [{ type: "terminal", terminalId: "term-1" }],
    });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "term-1",
      command: "npm test",
    });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_output_chunk",
      terminalId: "term-1",
      data: encoded,
    });
    const entity = state.entities.find((candidate): candidate is ToolCallEntity => candidate.kind === "tool_call");
    if (!entity) throw new Error("missing tool call");
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.terminals).toHaveLength(1);
    expect(presentation.terminals[0]).toMatchObject({ terminalId: "term-1", command: "npm test", open: true });
    expect(presentation.terminals[0]?.output).toBe("café output\n");
    expect(presentation.terminals[0]?.output).not.toContain(encoded);
  });
});

describe("failed tool call details", () => {
  it("keeps standard content error text as the failed call output", () => {
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      content: [{ type: "content", content: { type: "text", text: "Permission denied" } }],
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.status).toBe("failed");
    expect(presentation.output).toBe("Permission denied");
    expect(presentation.failure).toBeUndefined();
  });

  it("shows a rawOutput string as failure detail when the failed call has no displayable content", () => {
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      rawOutput: "Command failed: disk full",
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.output).toBe("");
    expect(presentation.failure).toBe("Command failed: disk full");
  });

  it("shows the message from a rawOutput error object without protocol wrappers", () => {
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      rawOutput: { error: { message: "Publish failed: permission denied" } },
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.failure).toBe("Publish failed: permission denied");
    expect(presentation.failure).not.toContain("{");
  });

  it("shows a rawOutput error string field without wrappers", () => {
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      rawOutput: { error: "MCP transport closed" },
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.failure).toBe("MCP transport closed");
    expect(presentation.failure).not.toContain("{");
  });

  it("pretty-prints other rawOutput JSON values", () => {
    const rawOutput = { code: "E_ACCESS", detail: { path: "release-notes.md" } };
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      rawOutput,
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.failure).toBe([
      "{",
      '  "code": "E_ACCESS",',
      '  "detail": {',
      '    "path": "release-notes.md"',
      "  }",
      "}",
    ].join("\n"));
  });

  it("does not repeat a rawOutput error already shown in content output", () => {
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      content: [{ type: "content", content: { type: "text", text: "Permission denied" } }],
      rawOutput: { error: { message: "Permission denied" } },
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.output).toBe("Permission denied");
    expect(presentation.failure).toBeUndefined();
  });

  it("does not repeat a rawOutput error already shown in terminal output", () => {
    let state = createSessionState("s1");
    state = applySessionUpdate(state, {
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      title: "Run tests",
      status: "failed",
      content: [{ type: "terminal", terminalId: "term-1" }],
      rawOutput: "command not found: xyz",
    });
    state = applySessionUpdate(state, {
      sessionUpdate: "terminal_update",
      terminalId: "term-1",
      output: { data: Buffer.from("command not found: xyz\n", "utf8").toString("base64") },
    });
    const entity = state.entities.find((candidate): candidate is ToolCallEntity => candidate.kind === "tool_call");
    if (!entity) throw new Error("missing tool call");
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.terminals[0]?.output).toContain("command not found: xyz");
    expect(presentation.failure).toBeUndefined();
  });

  it("bounds a very large rawOutput detail and ends with an ellipsis", () => {
    const { state, entity } = toolState({
      title: "Publish",
      status: "failed",
      rawOutput: "x".repeat(5000),
    });
    const presentation = toolCallPresentation(entity, state.terminals);
    expect(presentation.failure).toBeDefined();
    expect(Array.from(presentation.failure ?? "")).toHaveLength(4000);
    expect(presentation.failure?.endsWith("…")).toBe(true);
  });

  it("has no failure detail or placeholder when a failed call reports nothing readable", () => {
    for (const rawOutput of [undefined, null, "", "   "]) {
      const { state, entity } = toolState({
        title: "Publish",
        status: "failed",
        ...(rawOutput === undefined ? {} : { rawOutput }),
      });
      const presentation = toolCallPresentation(entity, state.terminals);
      expect(presentation.output).toBe("");
      expect(presentation.failure).toBeUndefined();
    }
  });

  it.each(["pending", "in_progress", "completed", "paused", "cancelled"])(
    "ignores rawOutput for a %s call",
    (status) => {
      const { state, entity } = toolState({
        title: "Publish",
        status,
        rawOutput: { error: { message: "should not be displayed" } },
      });
      const presentation = toolCallPresentation(entity, state.terminals);
      expect(presentation.failure).toBeUndefined();
    },
  );
});
