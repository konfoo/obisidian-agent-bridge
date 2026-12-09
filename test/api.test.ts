import { describe, expect, it } from "vitest";
import { validateTaskRequest } from "../src/api/validate";

describe("public API request validation", () => {
  it("accepts a task with config and metadata", () => {
    expect(validateTaskRequest({
      prompt: "Run",
      title: "Task",
      workspace: "vault",
      config: { model: "gpt-6-luna", "fast-mode": true },
      metadata: { source: "test" },
    })).toBeUndefined();
  });

  it("requires a prompt", () => {
    expect(validateTaskRequest({ prompt: "  " })).toBe("prompt に実行する内容を指定してください。");
  });

  it("accepts presentation, notify, owner and approval", () => {
    expect(validateTaskRequest({
      prompt: "x",
      owner: "google-calendar",
      presentation: "on-demand",
      notify: "none",
      approval: "auto",
    })).toBeUndefined();
  });

  it("rejects invalid presentation, notify and approval values", () => {
    expect(validateTaskRequest({ prompt: "x", presentation: "background" as never })).toBe("presentation は tab または on-demand を指定してください。");
    expect(validateTaskRequest({ prompt: "x", notify: "silent" as never })).toBe("notify は always、when-hidden、none のいずれかを指定してください。");
    expect(validateTaskRequest({ prompt: "x", approval: "always" as never })).toBe("approval は manual または auto を指定してください。");
  });

  it("rejects mode and collaboration_mode overrides", () => {
    expect(validateTaskRequest({ prompt: "x", config: { mode: "agent" } })).toBe("mode はタスクでは変更できません。");
    expect(validateTaskRequest({ prompt: "x", config: { collaboration_mode: "plan" } })).toBe("collaboration_mode はタスクでは変更できません。");
  });

  it("rejects malformed config values", () => {
    expect(validateTaskRequest({ prompt: "x", config: { model: 1 as never } })).toBe("config.model は文字列または true/false で指定してください。");
  });
});
