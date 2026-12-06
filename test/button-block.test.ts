import { describe, expect, it } from "vitest";
import { parseButtonBlockConfig } from "../src/button-block";

describe("agent-bridge button block", () => {
  it("parses a button block", () => {
    const result = parseButtonBlockConfig({
      type: "button",
      text: " 予定ノートを作成 ",
      prompt: " 今日の予定をまとめる ",
      title: " Google Calendar ",
      workspace: "vault",
      context: "hosting",
    });
    expect(result).toEqual({
      config: {
        type: "button",
        text: "予定ノートを作成",
        prompt: "今日の予定をまとめる",
        title: "Google Calendar",
        workspace: "vault",
        context: "hosting",
      },
    });
  });

  it("accepts a cwd workspace", () => {
    const result = parseButtonBlockConfig({
      type: "button",
      text: "Run",
      prompt: "Do it",
      workspace: { cwd: "/tmp/work" },
    });
    expect("config" in result && result.config.workspace).toEqual({ cwd: "/tmp/work" });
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
