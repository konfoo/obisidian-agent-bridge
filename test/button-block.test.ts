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
      error: "mode はタスクでは変更できません。",
    });
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", config: { collaboration_mode: "plan" } })).toEqual({
      error: "collaboration_mode はタスクでは変更できません。",
    });
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", config: { model: 1 } })).toEqual({
      error: "config.model は文字列または true/false で指定してください。",
    });
  });

  it("rejects auto approval in note buttons", () => {
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", approval: "auto" })).toEqual({
      error: "approval はノート内ボタンでは指定できません。",
    });
  });

  it("rejects missing required fields", () => {
    expect(parseButtonBlockConfig({ type: "button", prompt: "x" })).toEqual({ error: "text にボタンの表示名を指定してください。" });
    expect(parseButtonBlockConfig({ type: "button", text: "x" })).toEqual({ error: "prompt に実行する内容を指定してください。" });
    expect(parseButtonBlockConfig({ type: "chat", text: "x", prompt: "y" })).toEqual({ error: "type: button を指定してください。" });
  });

  it("rejects invalid workspace and context values", () => {
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", workspace: "other" })).toEqual({
      error: "workspace は configured、vault、または { cwd: ... } を指定してください。",
    });
    expect(parseButtonBlockConfig({ type: "button", text: "x", prompt: "y", context: "active" })).toEqual({
      error: "context は hosting だけ指定できます。",
    });
  });
});
