import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type AutoReconnectOptions, type ChatSnapshot } from "../src/chat/controller";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function harness(statePath: string, agentArgs: string[] = [], autoReconnect: Partial<AutoReconnectOptions> = { enabled: false }): ChatController {
  let counter = 0;
  return new ChatController({
    cwd: "/tmp",
    newId: () => `key-${++counter}`,
    autoReconnect,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        {
          command: process.execPath,
          args: [FAKE_AGENT, ...agentArgs],
          env: { ...process.env, FAKE_AGENT_STATE: statePath },
        },
        { ...handlers, onSessionUpdate: (sessionId, update) => handlers.onSessionUpdate?.(sessionId, update) },
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
}

async function waitFor<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 10000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function messages(snapshot: ChatSnapshot): string[] {
  return (snapshot.session?.entities ?? []).flatMap((entity) =>
    entity.kind === "message" && (entity.type === "user_message" || entity.type === "agent_message")
      ? [`${entity.type}:${entity.content.map((block) => block.text ?? "").join("")}`]
      : [],
  );
}

describe("reconnecting to an agent", () => {
  it("resumes the session, replays history and retries the unconfirmed prompt with the same key", { timeout: 20000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath);
    try {
      await controller.start();
      const firstSession = controller.current.session?.sessionId;
      expect(firstSession).toBe("s1");

      void controller.send("crash").catch(() => undefined);
      await waitFor(() => controller.current, (snapshot) => snapshot.phase === "error");
      const unconfirmed = controller.current.inputs[0];
      expect(unconfirmed).toMatchObject({ state: "unconfirmed" });
      expect(unconfirmed?.idempotencyKey).toBeTruthy();

      await controller.reconnect();
      const restored = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.phase === "ready" && snapshot.session?.foreground === "idle",
        15000,
      );

      // Resumed, not replaced. Delivery is still unconfirmed until the user resends.
      expect(restored.session?.sessionId).toBe(firstSession);
      expect(restored.previousSessions).toHaveLength(0);
      expect(messages(restored)).toEqual(["user_message:crash"]);
      expect(restored.inputs[0]?.state).toBe("unconfirmed");

      await controller.retryUnconfirmedPrompts();
      const retried = await waitFor(() => controller.current, (snapshot) => snapshot.inputs[0]?.state === "accepted");
      expect(retried.inputs[0]).toMatchObject({ state: "accepted", messageId: "msg-1" });
      // The resend reused the key, so the message is still there only once.
      expect(messages(retried)).toEqual(["user_message:crash"]);

      const state = JSON.parse(readFileSync(statePath, "utf8"));
      expect(Object.keys(state.prompts)).toEqual([unconfirmed?.idempotencyKey]);
    } finally {
      controller.dispose();
    }
  });

  it("starts a new session and keeps the old transcript when the agent cannot resume", { timeout: 20000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath, ["--no-session"]);
    try {
      await controller.start();
      void controller.send("crash").catch(() => undefined);
      await waitFor(() => controller.current, (snapshot) => snapshot.phase === "error");

      await controller.reconnect();
      const restored = await waitFor(() => controller.current, (snapshot) => snapshot.phase === "ready" && Boolean(snapshot.session), 15000);

      expect(restored.session?.sessionId).toBeTruthy();
      expect(restored.previousSessions).toHaveLength(1);
      expect(restored.previousSessions[0]?.entities.length).toBeGreaterThan(0);
      expect(restored.detail).toContain("新しい会話");
      expect(restored.inputs[0]?.state).toBe("failed");
    } finally {
      controller.dispose();
    }
  });

  it("restores a finished conversation without duplicating messages", { timeout: 20000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath);
    try {
      await controller.start();
      await controller.send("hello");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "idle");
      expect(messages(controller.current)).toEqual(["user_message:hello", "agent_message:OK"]);

      void controller.send("crash").catch(() => undefined);
      await waitFor(() => controller.current, (snapshot) => snapshot.phase === "error");
      await controller.reconnect();
      const restored = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.phase === "ready" && snapshot.session?.foreground === "idle",
        15000,
      );

      expect(messages(restored)).toEqual(["user_message:hello", "agent_message:OK", "user_message:crash"]);
      expect(restored.session?.entities.some((entity) => entity.kind === "tool_call")).toBe(true);

      controller.discardUnconfirmedPrompts();
      expect(controller.current.inputs.find((input) => input.label === "crash")).toMatchObject({ state: "failed" });
    } finally {
      controller.dispose();
    }
  });
});

describe("automatic reconnect", () => {
  it("reattaches without user action and restores the session", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath, [], { enabled: true, maxAttempts: 3, initialDelayMs: 20, maxDelayMs: 40 });
    try {
      await controller.start();
      void controller.send("crash").catch(() => undefined);
      await waitFor(() => controller.current, (snapshot) => snapshot.phase === "error");
      expect(controller.current.autoReconnectPending).toBe(true);

      const restored = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.phase === "ready" && snapshot.session?.foreground === "idle",
        15000,
      );
      expect(restored.session?.sessionId).toBe("s1");
      expect(restored.autoReconnectPending).toBe(false);
      expect(restored.reconnectAttempt).toBe(0);
      expect(messages(restored)).toEqual(["user_message:crash"]);
    } finally {
      controller.dispose();
    }
  }, 20000);

  it("stops after the configured number of attempts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-bridge-"));
    const statePath = join(dir, "state.json");
    const crashFile = join(dir, "crash-on-start");
    const controller = new ChatController({
      cwd: "/tmp",
      newId: () => `key-${Math.random()}`,
      autoReconnect: { enabled: true, maxAttempts: 2, initialDelayMs: 10, maxDelayMs: 20 },
      createAgent: (handlers: AgentHandlers) =>
        new AgentConnection(
          { command: process.execPath, args: [FAKE_AGENT], env: { ...process.env, FAKE_AGENT_STATE: statePath, FAKE_AGENT_CRASH_FILE: crashFile } },
          handlers,
          { name: "agent-bridge-test", version: "0.0.0" },
        ),
    });
    try {
      await controller.start();
      // From now on every new agent process exits before initializing.
      writeFileSync(crashFile, "1");
      void controller.send("crash").catch(() => undefined);
      await waitFor(() => controller.current, (snapshot) => snapshot.phase === "error");

      const exhausted = await waitFor(() => controller.current, (snapshot) => snapshot.autoReconnectExhausted, 15000);
      expect(exhausted.autoReconnectPending).toBe(false);
      expect(exhausted.reconnectAttempt).toBe(2);
      expect(exhausted.phase).toBe("error");
    } finally {
      controller.dispose();
    }
  }, 20000);
});
