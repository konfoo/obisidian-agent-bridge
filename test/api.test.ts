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
    expect(validateTaskRequest({ prompt: "  " })).toBe("Specify what to run in prompt.");
  });

  it("accepts presentation, notify and approval", () => {
    expect(validateTaskRequest({
      prompt: "x",
      presentation: "on-demand",
      notify: "none",
      approval: "auto",
    })).toBeUndefined();
  });

  it("rejects an explicit owner", () => {
    expect(validateTaskRequest({
      prompt: "x",
      owner: "google-calendar",
    } as never)).toBe("owner is not supported.");
    expect(validateTaskRequest({
      prompt: "x",
      owner: undefined,
    } as never)).toBe("owner is not supported.");
  });

  it("rejects invalid presentation, notify, terminalNotify and approval values", () => {
    expect(validateTaskRequest({ prompt: "x", presentation: "background" as never })).toBe("presentation must be tab or on-demand.");
    expect(validateTaskRequest({ prompt: "x", notify: "silent" as never })).toBe("notify must be always, when-hidden, or none.");
    expect(validateTaskRequest({ prompt: "x", terminalNotify: "silent" as never })).toBe("terminalNotify must be always, when-hidden, or none.");
    expect(validateTaskRequest({ prompt: "x", approval: "always" as never })).toBe("approval must be manual or auto.");
  });

  it("accepts terminalNotify", () => {
    expect(validateTaskRequest({ prompt: "x", terminalNotify: "always" })).toBeUndefined();
    expect(validateTaskRequest({ prompt: "x", terminalNotify: "when-hidden" })).toBeUndefined();
    expect(validateTaskRequest({ prompt: "x", terminalNotify: "none" })).toBeUndefined();
  });

  it("rejects mode and collaboration_mode overrides", () => {
    expect(validateTaskRequest({ prompt: "x", config: { mode: "agent" } })).toBe("mode cannot be changed in a task.");
    expect(validateTaskRequest({ prompt: "x", config: { collaboration_mode: "plan" } })).toBe("collaboration_mode cannot be changed in a task.");
  });

  it("rejects malformed config values", () => {
    expect(validateTaskRequest({ prompt: "x", config: { model: 1 as never } })).toBe("config.model must be a string or true/false.");
  });
});
