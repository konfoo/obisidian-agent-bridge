import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController } from "../src/chat/controller";
import { textOf } from "../src/session/state";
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
      expect(result.failureReason).toBeUndefined();
      expect(task.state.failureReason).toBeUndefined();
      expect(task.state.sessionId).toBeDefined();
    } finally {
      chat.dispose();
    }
  });

  it("sends API prompts verbatim and attaches no notes", async () => {
    const chat = controller();
    try {
      const prompt = "probe-resources [[Note]] $openspec";
      const task = new AgentTask("verbatim", {
        prompt,
        presentation: "on-demand",
      }, chat);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.text).toBe(`resources:0;text:${prompt}`);
      const user = chat.current.session?.entities.find(
        (entity) => entity.kind === "message" && entity.type === "user_message",
      );
      if (user?.kind === "message") expect(textOf(user.content)).toBe(prompt);
    } finally {
      chat.dispose();
    }
  });

  it("attaches only the hosting note and keeps the prompt verbatim", async () => {
    const chat = controller();
    try {
      const prompt = "probe-resources [[Other]] $openspec";
      const task = new AgentTask("hosting", {
        prompt,
        presentation: "on-demand",
        context: { path: "Project.md", text: "Hosting body" },
      }, chat);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.text).toBe(`resources:1;text:${prompt}`);
      const user = chat.current.session?.entities.find(
        (entity) => entity.kind === "message" && entity.type === "user_message",
      );
      if (user?.kind === "message") expect(textOf(user.content)).toBe(prompt);
    } finally {
      chat.dispose();
    }
  });

  it("does not expose ACP plan updates as task progress", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("plan", {
        prompt: "probe-plan",
        presentation: "on-demand",
      }, chat);
      const states: TaskSnapshot[] = [];
      task.subscribe((state) => states.push(state));
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.text).toBe("probe-plan:done");
      expect(states.some((state) => state.currentTool?.title === "probe tool")).toBe(true);
      expect(states.every((state) => !("plan" in state))).toBe(true);
      expect("plan" in result).toBe(false);
    } finally {
      chat.dispose();
    }
  });

  it("reports a background tool call as not current task progress", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("background-only", {
        prompt: "probe-background-only",
        presentation: "on-demand",
      }, chat);
      const states: TaskSnapshot[] = [];
      const listedWithTool: string[] = [];
      task.subscribe((state) => {
        states.push(state);
        const listed = chat.current.session?.background?.some((entry) =>
          entry.type === "tool_call" && entry.toolCallId === "bg-task-tool");
        if (listed && state.currentTool) listedWithTool.push(state.currentTool.id);
      });
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.text).toBe("background task done");
      expect(listedWithTool).toEqual([]);
      expect(states.some((state) => state.currentTool === undefined)).toBe(true);
      expect(states.every((state) => !("background" in state))).toBe(true);
      expect("background" in result).toBe(false);
      expect(states.some((state) => state.status === "running")).toBe(true);
    } finally {
      chat.dispose();
    }
  });

  it("reports only the foreground tool when background and foreground tools are active", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("background-mixed", {
        prompt: "probe-background-mixed",
        presentation: "on-demand",
      }, chat);
      const states: TaskSnapshot[] = [];
      const listedWithTool: string[] = [];
      task.subscribe((state) => {
        states.push(state);
        const listed = chat.current.session?.background?.some((entry) =>
          entry.type === "tool_call" && entry.toolCallId === "bg-task-tool2");
        if (listed && state.currentTool) listedWithTool.push(state.currentTool.id);
      });
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.text).toBe("mixed task done");
      expect(states.some((state) => state.currentTool?.id === "fg-task-tool")).toBe(true);
      expect(listedWithTool.length).toBeGreaterThan(0);
      expect(listedWithTool.every((id) => id === "fg-task-tool")).toBe(true);
      expect(states.every((state) => !("background" in state))).toBe(true);
      expect("background" in result).toBe(false);
    } finally {
      chat.dispose();
    }
  });

  it("completes the task when the foreground turn ends while background remains listed", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("background-outlives", {
        prompt: "background",
        presentation: "on-demand",
      }, chat);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      expect(result.text).toBe("background started");
      expect("background" in result).toBe(false);
      expect("background" in task.state).toBe(false);
      expect(chat.current.session?.background?.length).toBe(3);
    } finally {
      chat.dispose();
    }
  });

  it("reports a lost connection with its failure reason", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("connection-lost", {
        prompt: "crash",
        presentation: "on-demand",
      }, chat);
      void task.start();
      const result = await task.result;
      expect(result.status).toBe("error");
      expect(result.failureReason).toBe("connection-lost");
      expect(task.state.failureReason).toBe("connection-lost");
    } finally {
      chat.dispose();
    }
  });

  it("reports an unknown failure reason for an unavailable config", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("unknown-error", {
        prompt: "hello",
        presentation: "on-demand",
        config: { "not-a-config": "x" },
      }, chat);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("error");
      expect(result.failureReason).toBe("unknown");
      expect(task.state.failureReason).toBe("unknown");
    } finally {
      chat.dispose();
    }
  });

  it("reports an agent error with its failure reason", async () => {
    const chat = controller();
    try {
      const task = new AgentTask("agent-error", {
        prompt: "probe-agent-error",
        presentation: "on-demand",
      }, chat);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("error");
      expect(result.failureReason).toBe("agent-error");
      expect(task.state.failureReason).toBe("agent-error");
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
      expect(result.failureReason).toBeUndefined();
      expect(task.state.failureReason).toBeUndefined();
      expect(states.some((state) => state.status === "waiting")).toBe(true);
      expect(states[states.length - 1]?.pending).toBeUndefined();
    } finally {
      chat.dispose();
    }
  });
});
