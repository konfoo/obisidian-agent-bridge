import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController } from "../src/chat/controller";
import { AgentTask, TASK_LOCKED_CONFIG, type TaskSnapshot } from "../src/tasks/task";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function controller(): ChatController {
  return new ChatController({
    cwd: "/tmp",
    lockedConfig: TASK_LOCKED_CONFIG,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT], env: process.env },
        handlers,
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
}

describe("task config", () => {
  it("applies an allowed per-task config before sending the prompt", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("t1", {
        prompt: "hello",
        config: { model: "model-2" },
      }, chat);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.config?.applied.model).toBe("model-2");
      expect(chat.current.session?.configOptions.find((option) => option.configId === "model")?.currentValue).toBe("model-2");
    } finally {
      chat.dispose();
    }
  });

  it("rejects mode and collaboration_mode before sending the prompt", async () => {
    const configs: Record<string, string | boolean>[] = [{ mode: "read-only" }, { collaboration_mode: "plan" }];
    for (const config of configs) {
      const chat = controller();
      try {
        const task = new AgentTask("t2", { prompt: "hello", config }, chat);
        await task.start();
        const result = await task.result;
        expect(result.status).toBe("error");
        expect(result.error).toContain("cannot be changed in a task");
        expect(chat.current.session?.entities).toHaveLength(0);
      } finally {
        chat.dispose();
      }
    }
  });

  it("reports the current tool only while it is active", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("t3", { prompt: "hello" }, chat);
      const states: TaskSnapshot[] = [];
      task.subscribe((state) => states.push(state));
      await task.start();
      await task.result;
      expect(states.some((state) => state.currentTool?.status === "in_progress")).toBe(true);
      expect(states.some((state) => state.presentation === "tab")).toBe(true);
      expect(states[states.length - 1]?.currentTool).toBeUndefined();
    } finally {
      chat.dispose();
    }
  });
});
