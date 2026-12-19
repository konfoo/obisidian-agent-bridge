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
