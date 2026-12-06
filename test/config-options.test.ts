import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatControllerOptions, type ChatSnapshot } from "../src/chat/controller";
import type { SessionUsage } from "../src/session/state";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function createHarness(options: Partial<ChatControllerOptions> = {}, agentArgs: string[] = []) {
  const sent: unknown[] = [];
  const controller = new ChatController({
    cwd: "/tmp",
    ...options,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT, ...agentArgs], env: process.env },
        {
          ...handlers,
          onRawMessage: (direction, message) => {
            if (direction === "sent") sent.push(message);
          },
        },
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
  return { controller, sent };
}

async function waitFor<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const isIdle = (snapshot: ChatSnapshot | undefined) => snapshot?.session?.foreground === "idle";
const option = (snapshot: ChatSnapshot, configId: string) =>
  snapshot.session?.configOptions.find((candidate) => candidate.configId === configId);

describe("session config options over a real stdio connection", () => {
  it("shows the options from session/new and applies select and boolean changes", async () => {
    const { controller, sent } = createHarness();
    try {
      await controller.start();
      const initial = controller.current;
      expect(initial.session?.configOptions.map((candidate) => candidate.configId)).toEqual([
        "mode",
        "collaboration_mode",
        "model",
        "reasoning_effort",
        "fast-mode",
      ]);
      expect(option(initial, "model")?.options[0]).toMatchObject({ groupId: "standard" });

      const select = await controller.setConfigOption("collaboration_mode", "plan");
      expect(select.ok).toBe(true);
      expect(option(controller.current, "collaboration_mode")?.currentValue).toBe("plan");

      const boolean = await controller.setConfigOption("fast-mode", true);
      expect(boolean.ok).toBe(true);
      expect(option(controller.current, "fast-mode")?.currentValue).toBe(true);

      const methods = sent.map((message) => (message as { method?: string }).method);
      expect(methods.filter((method) => method === "session/set_config_option")).toHaveLength(2);
    } finally {
      controller.dispose();
    }
  });

  it("passes configured initial values to an agent that advertises session.options", async () => {
    const { controller } = createHarness({ configOptions: { model: "model-2", collaboration_mode: "plan" } });
    try {
      await controller.start();
      expect(option(controller.current, "model")?.currentValue).toBe("model-2");
      expect(option(controller.current, "collaboration_mode")?.currentValue).toBe("plan");
    } finally {
      controller.dispose();
    }
  });

  it("replaces dependent options when the model changes", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      const result = await controller.setConfigOption("model", "model-2");
      expect(result.ok).toBe(true);
      const reasoning = option(controller.current, "reasoning_effort");
      expect(reasoning?.currentValue).toBe("high");
      expect(
        reasoning?.options.flatMap((choice) => ("groupId" in choice ? choice.options : [choice])).map((choice) => choice.value),
      ).toEqual(["low", "high"]);
    } finally {
      controller.dispose();
    }
  });

  it("restores config options on resume and keeps them session-scoped", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.setConfigOption("collaboration_mode", "plan");
      await controller.newSession();
      expect(option(controller.current, "collaboration_mode")?.currentValue).toBe("default");

      const restored = await controller.restoreSession("s1");
      expect(restored).toBe(true);
      expect(option(controller.current, "collaboration_mode")?.currentValue).toBe("plan");
    } finally {
      controller.dispose();
    }
  });

  it("rejects locked mode options while allowing model changes", async () => {
    const { controller } = createHarness({ lockedConfig: { categories: ["mode", "collaboration_mode"], configIds: ["collaboration_mode"] } });
    try {
      await controller.start();
      expect((await controller.setConfigOption("mode", "read-only")).ok).toBe(false);
      expect((await controller.setConfigOption("collaboration_mode", "plan")).ok).toBe(false);
      expect((await controller.setConfigOption("model", "model-2")).ok).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("restores accumulated token usage on resume", async () => {
    const usage: SessionUsage = { total: { totalTokens: 120, inputTokens: 80, outputTokens: 40 } };
    const { controller } = createHarness({ loadUsage: (sessionId) => (sessionId === "s1" ? usage : undefined) });
    try {
      await controller.start();
      await controller.newSession();
      const restored = await controller.restoreSession("s1");
      expect(restored).toBe(true);
      expect(controller.current.session?.usage?.total).toEqual(usage.total);
    } finally {
      controller.dispose();
    }
  });

  it("holds config updates that arrive before session/new resolves", async () => {
    const { controller } = createHarness({}, ["--early-config"]);
    try {
      await controller.start();
      expect(option(controller.current, "model")?.currentValue).toBe("model-1");
      expect(controller.current.subagents).toHaveLength(0);
    } finally {
      controller.dispose();
    }
  });

  it("does not send initial values when the agent does not advertise session.options", async () => {
    const { controller, sent } = createHarness({ configOptions: { model: "model-2" } }, ["--no-options"]);
    try {
      await controller.start();
      const request = sent.find((message) => (message as { method?: string }).method === "session/new") as
        | { params?: { configOptions?: unknown } }
        | undefined;
      expect(request?.params?.configOptions).toBeUndefined();
      // The controller applies the configured default after setup instead.
      expect(option(controller.current, "model")?.currentValue).toBe("model-2");
      expect(
        sent.some((message) => (message as { method?: string; params?: { configId?: string } }).method === "session/set_config_option"
          && (message as { params?: { configId?: string } }).params?.configId === "model"),
      ).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("applies boolean defaults after session setup", async () => {
    const { controller } = createHarness({ configOptions: { "fast-mode": "true" } }, ["--no-options"]);
    try {
      await controller.start();
      expect(option(controller.current, "fast-mode")?.currentValue).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("reflects a config_option_update sent by the agent during a turn", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.send("config-update");
      await waitFor(() => controller.current, isIdle);
      expect(option(controller.current, "collaboration_mode")?.currentValue).toBe("plan");
    } finally {
      controller.dispose();
    }
  });

  it("rejects an unknown option and leaves the current values unchanged", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      const before = controller.current.session?.configOptions.map((candidate) => candidate.currentValue);
      const result = await controller.setConfigOption("missing", "value");
      expect(result.ok).toBe(false);
      expect(controller.current.session?.configOptions.map((candidate) => candidate.currentValue)).toEqual(before);
    } finally {
      controller.dispose();
    }
  });
});
