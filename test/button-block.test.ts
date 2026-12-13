import { describe, expect, it } from "vitest";
import { parseButtonBlockConfig } from "../src/button-block";

describe("agent-bridge button block", () => {
  it("parses a button block", () => {
    const result = parseButtonBlockConfig({
      type: "button",
      id: "daily-calendar",
      text: " 予定ノートを作成 ",
      prompt: " 今日の予定をまとめる ",
      title: " Google Calendar ",
      workspace: "vault",
      context: "hosting",
    });
    expect(result).toEqual({
      config: {
        type: "button",
        id: "daily-calendar",
        text: "予定ノートを作成",
        prompt: "今日の予定をまとめる",
        title: "Google Calendar",
        workspace: "vault",
        context: "hosting",
      },
    });
  });

  it("keeps prompt text verbatim", () => {
    const prompt = "[[Note]] $openspec";
    const result = parseButtonBlockConfig({ type: "button", text: "Run", prompt });
    expect("config" in result && result.config.prompt).toBe(prompt);
  });

  it("accepts a cwd workspace and config overrides", () => {
    const result = parseButtonBlockConfig({
      type: "button",
      text: "Run",
      prompt: "Do it",
      workspace: { cwd: "/tmp/work" },
      config: { model: "gpt-6-luna", "fast-mode": true },
    });
    expect("config" in result && result.config.workspace).toEqual({ cwd: "/tmp/work" });
    expect("config" in result && result.config.config).toEqual({ model: "gpt-6-luna", "fast-mode": true });
  });

  it("rejects mode and collaboration_mode overrides", () => {
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", config: { mode: "agent" } })).toEqual({
      error: { code: "configLocked", params: { key: "mode" } },
    });
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", config: { collaboration_mode: "plan" } })).toEqual({
      error: { code: "configLocked", params: { key: "collaboration_mode" } },
    });
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", config: { model: 1 } })).toEqual({
      error: { code: "configValue", params: { key: "model" } },
    });
  });

  it("rejects auto approval in note buttons", () => {
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", approval: "auto" })).toEqual({
      error: { code: "approval" },
    });
  });

  it("rejects missing required fields", () => {
    expect(parseButtonBlockConfig({ type: "button", prompt: "x" })).toEqual({ error: { code: "text" } });
    expect(parseButtonBlockConfig({ type: "button", text: "x" })).toEqual({ error: { code: "prompt" } });
    expect(parseButtonBlockConfig({ type: "chat", text: "x", prompt: "y" })).toEqual({ error: { code: "type" } });
  });

  it("rejects invalid workspace and context values", () => {
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", workspace: "other" })).toEqual({
      error: { code: "workspace" },
    });
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", context: "active" })).toEqual({
      error: { code: "context" },
    });
  });
});
