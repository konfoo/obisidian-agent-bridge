import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController } from "../src/chat/controller";
import { AgentTask, TASK_LOCKED_CONFIG, type TaskApproval } from "../src/tasks/task";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function createTask(prompt: string, approval: TaskApproval) {
  let task: AgentTask | undefined;
  const chat = new ChatController({
    cwd: "/tmp",
    lockedConfig: TASK_LOCKED_CONFIG,
    autoApprovePermissions: approval === "auto",
    stopOnElicitation: approval === "auto",
    onPermissionAutoApproved: (request, option) => task?.recordAutoApproved(request, option),
    onAutoApprovalBlocked: (_reason, detail) => {
      void task?.failAndStop(detail);
    },
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT], env: process.env },
        handlers,
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
  task = new AgentTask(`approval-${approval}`, { prompt, approval }, chat);
  return { chat, task };
}

describe("task auto approval", () => {
  it("auto-selects allow_once and records the approved permission", async () => {
    const { chat, task } = createTask("permission please", "auto");
    try {
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.autoApproved).toEqual([
        { title: "Run command?", option: "Yes, proceed" },
      ]);
      expect(task.state.approval).toBe("auto");
      expect(task.state.autoApprovedCount).toBe(1);
    } finally {
      chat.dispose();
    }
  });

  it("fails when the agent offers no allow_once option", async () => {
    const { chat, task } = createTask("permission-no-allow", "auto");
    try {
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("error");
      expect(result.error).toContain("allow_once");
      expect(task.state.status).toBe("error");
    } finally {
      chat.dispose();
    }
  });

  it("never selects an allow_always option", async () => {
    const { chat, task } = createTask("permission-always-only", "auto");
    try {
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("error");
      expect(result.error).toContain("allow_once");
      expect(result.autoApproved).toBeUndefined();
    } finally {
      chat.dispose();
    }
  });

  it("stops instead of waiting when the agent asks a question", async () => {
    const { chat, task } = createTask("form", "auto");
    try {
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("error");
      expect(result.error).toContain("質問");
      expect(task.state.pending).toBeUndefined();
    } finally {
      chat.dispose();
    }
  });

  it("keeps manual approval waiting for the user", async () => {
    const { chat, task } = createTask("permission please", "manual");
    try {
      void task.start();
      await new Promise<void>((resolve) => {
        task.subscribe((state) => {
          if (state.status === "waiting") resolve();
        });
      });
      expect(task.state.approval).toBe("manual");
      expect(task.state.pending?.kind).toBe("permission");
      await task.cancel();
      expect((await task.result).status).toBe("cancelled");
    } finally {
      chat.dispose();
    }
  });
});
