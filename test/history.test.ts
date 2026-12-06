import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatControllerOptions, type ChatSnapshot } from "../src/chat/controller";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function harness(statePath: string, options: Partial<ChatControllerOptions> = {}): ChatController {
  let counter = 0;
  return new ChatController({
    cwd: "/tmp",
    newId: () => `key-${++counter}`,
    ...options,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT], env: { ...process.env, FAKE_AGENT_STATE: statePath } },
        handlers,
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

describe("session history", () => {
  it("lists the agent's sessions and restores one with its history", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath);
    try {
      await controller.start();
      await controller.send("first question");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "idle");
      await controller.newSession();
      await controller.send("second question");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "idle");
      expect(controller.current.session?.sessionId).toBe("s2");

      const page = await controller.listSessions({});
      expect(page.sessions.map((session) => [session.sessionId, session.title, session.cwd])).toEqual([
        ["s1", "first question", "/tmp"],
        ["s2", "second question", "/tmp"],
      ]);
      const filtered = await controller.listSessions({ cwd: "/elsewhere" });
      expect(filtered.sessions).toHaveLength(0);

      expect(await controller.restoreSession("s1")).toBe(true);
      const restored = await waitFor(() => controller.current, (snapshot) => snapshot.session?.sessionId === "s1" && snapshot.phase === "ready");
      expect(messages(restored)).toEqual(["user_message:first question", "agent_message:OK"]);
      expect(restored.inputs).toHaveLength(0);
    } finally {
      controller.dispose();
    }
  }, 20000);

  it("opens the remembered session on start instead of creating a new one", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const first = harness(statePath);
    try {
      await first.start();
      await first.send("remember me");
      await waitFor(() => first.current, (snapshot) => snapshot.session?.foreground === "idle");
    } finally {
      first.dispose();
    }

    const second = harness(statePath, { restoreSessionId: "s1" });
    try {
      await second.start();
      const restored = await waitFor(() => second.current, (snapshot) => snapshot.phase === "ready" && snapshot.session?.sessionId === "s1");
      expect(messages(restored)).toEqual(["user_message:remember me", "agent_message:OK"]);
      // No new session was created: the list still holds only s1.
      expect((await second.listSessions({})).sessions.map((session) => session.sessionId)).toEqual(["s1"]);
    } finally {
      second.dispose();
    }
  }, 20000);

  it("keeps the current transcript when a session cannot be loaded", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath);
    try {
      await controller.start();
      await controller.send("hello");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "idle");

      expect(await controller.restoreSession("missing")).toBe(false);
      expect(controller.current.session?.sessionId).toBe("s1");
      expect(messages(controller.current)).toEqual(["user_message:hello", "agent_message:OK"]);
      expect(controller.current.detail).toContain("読み込めませんでした");
    } finally {
      controller.dispose();
    }
  }, 20000);
});
