import { describe, expect, it } from "vitest";
import { AgentBridgeApiHost } from "../src/api/host";
import type { TaskResult, TaskSnapshot } from "../src/tasks/task";

describe("public API task mapping", () => {
  it("maps approval state and auto-approved result entries", async () => {
    const state: TaskSnapshot = {
      id: "t1",
      presentation: "on-demand",
      approval: "auto",
      status: "running",
      autoApprovedCount: 2,
    };
    const result: TaskResult = {
      id: "t1",
      status: "completed",
      text: "done",
      autoApproved: [{ title: "Run command?", option: "Yes, proceed" }],
    };
    const task = {
      state,
      request: { prompt: "x", approval: "auto" as const },
      result: Promise.resolve(result),
      subscribe: (listener: (snapshot: TaskSnapshot) => void) => {
        listener(state);
        return () => undefined;
      },
      focus: async () => undefined,
      cancel: async () => undefined,
    };
    const plugin = {
      tasks: new Map([["t1", task]]),
      runTask: () => task,
      cancelTasksByOwner: async () => undefined,
    };
    const host = new AgentBridgeApiHost(plugin as never);
    const handle = host.getTask("t1");
    expect(handle?.getState()).toMatchObject({
      approval: "auto",
      autoApprovedCount: 2,
    });
    expect((await handle?.result)?.autoApproved).toEqual([
      { title: "Run command?", option: "Yes, proceed" },
    ]);
    expect(host.capabilities.autoApproval).toBe(true);
  });

  it("maps failure reasons and advertises the capability", async () => {
    const state: TaskSnapshot = {
      id: "t2",
      presentation: "on-demand",
      approval: "auto",
      status: "error",
      failureReason: "needs-input",
      error: "question",
    };
    const result: TaskResult = {
      id: "t2",
      status: "error",
      text: "",
      failureReason: "needs-input",
      error: "question",
    };
    const task = {
      state,
      request: { prompt: "x", approval: "auto" as const },
      result: Promise.resolve(result),
      subscribe: (listener: (snapshot: TaskSnapshot) => void) => {
        listener(state);
        return () => undefined;
      },
      focus: async () => undefined,
      cancel: async () => undefined,
    };
    const plugin = {
      tasks: new Map([["t2", task]]),
      runTask: () => task,
      cancelTasksByOwner: async () => undefined,
    };
    const host = new AgentBridgeApiHost(plugin as never);
    const handle = host.getTask("t2");
    expect(handle?.getState().failureReason).toBe("needs-input");
    expect((await handle?.result)?.failureReason).toBe("needs-input");
    expect(host.capabilities.failureReasons).toBe(true);
    expect(host.capabilities.terminalNotifications).toBe(true);
  });
});
