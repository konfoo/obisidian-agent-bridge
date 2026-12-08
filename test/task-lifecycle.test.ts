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

function userMessages(chat: ChatController): number {
  return chat.current.session?.entities.filter(
    (entity) => entity.kind === "message" && entity.type === "user_message",
  ).length ?? 0;
}

describe("task lifecycle", () => {
  it("runs without a view when presentation is on-demand", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("on-demand", {
        prompt: "hello",
        presentation: "on-demand",
      }, chat);
      expect(task.state.presentation).toBe("on-demand");
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(task.state.sessionId).toBeDefined();
    } finally {
      chat.dispose();
    }
  });

  it("opens the same conversation without resending the first prompt", async () => {
    const chat = controller();
    let opens = 0;
    try {
      const task = new AgentTask("focus", {
        prompt: "hello",
        presentation: "on-demand",
      }, chat, async () => {
        opens += 1;
      });
      await task.start();
      await task.result;
      expect(userMessages(chat)).toBe(1);
      await Promise.all([task.focus(), task.focus()]);
      expect(opens).toBe(1);
      expect(userMessages(chat)).toBe(1);
    } finally {
      chat.dispose();
    }
  });

  it("does not reopen a disposed task", async () => {
    const chat = controller();
    let opens = 0;
    try {
      const task = new AgentTask("disposed", {
        prompt: "hello",
        presentation: "on-demand",
      }, chat, async () => {
        opens += 1;
      });
      chat.dispose();
      await task.focus();
      expect(opens).toBe(0);
    } finally {
      chat.dispose();
    }
  });

  it("is idempotent when start is called twice", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("start-twice", { prompt: "hello" }, chat);
      await Promise.all([task.start(), task.start()]);
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(userMessages(chat)).toBe(1);
    } finally {
      chat.dispose();
    }
  });

  it("reports a pending permission and can be cancelled without a view", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("waiting", {
        prompt: "permission please",
        presentation: "on-demand",
      }, chat);
      const states: TaskSnapshot[] = [];
      let resolveWaiting!: () => void;
      const waiting = new Promise<void>((resolve) => {
        resolveWaiting = resolve;
      });
      task.subscribe((state) => {
        states.push(state);
        if (state.status === "waiting") resolveWaiting();
      });
      void task.start();
      await waiting;
      expect(task.state.pending?.kind).toBe("permission");
      expect(task.state.pending?.title).toBe("Run command?");
      await task.cancel();
      const result = await task.result;
      expect(result.status).toBe("cancelled");
      expect(states.some((state) => state.status === "waiting")).toBe(true);
      expect(states[states.length - 1]?.pending).toBeUndefined();
    } finally {
      chat.dispose();
    }
  });
});
