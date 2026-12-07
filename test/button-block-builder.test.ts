import { describe, expect, it } from "vitest";
import { buildButtonBlock, createButtonId, draftFromConfig } from "../src/button-block-builder";

describe("button block builder", () => {
  it("builds a button block with a generated id and multiline prompt", () => {
    const block = buildButtonBlock({
      id: "task-test",
      text: "予定ノート",
      prompt: "1行目\n2行目",
      workspace: "vault",
      context: "hosting",
      config: { model: "gpt-6-luna", "fast-mode": true },
    });
    expect(block).toContain("```agent-bridge");
    expect(block).toContain('id: "task-test"');
    expect(block).toContain('text: "予定ノート"');
    expect(block).toContain("prompt: |-");
    expect(block).toContain("  1行目");
    expect(block).toContain("  2行目");
    expect(block).toContain("workspace: vault");
    expect(block).toContain("context: hosting");
    expect(block).toContain('model: "gpt-6-luna"');
    expect(block).toContain("fast-mode: true");
    expect(block.endsWith("```")).toBe(true);
  });

  it("creates unique ids", () => {
    const first = createButtonId();
    const second = createButtonId();
    expect(first).toMatch(/^task-/);
    expect(second).not.toBe(first);
  });

  it("converts a parsed config into a draft", () => {
    const draft = draftFromConfig({
      type: "button",
      text: "Run",
      prompt: "Do it",
      workspace: "configured",
    }, "fixed-id");
    expect(draft).toMatchObject({ id: "fixed-id", text: "Run", prompt: "Do it", workspace: "configured" });
  });
});
