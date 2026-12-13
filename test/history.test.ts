import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatControllerOptions, type ChatSnapshot } from "../src/chat/controller";
import { forkCursorBefore } from "../src/session/state";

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
  it("silently starts a new session when the remembered session cannot be restored", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const failed: string[] = [];
    const controller = harness(statePath, {
      restoreSessionId: "missing",
      onRestoreFailed: (sessionId) => failed.push(sessionId),
    });
    try {
      await controller.start();
      expect(failed).toEqual(["missing"]);
      expect(controller.current.phase).toBe("ready");
      expect(controller.current.detail).toBeUndefined();
      expect(controller.current.session?.sessionId).toBeTruthy();
    } finally {
      controller.dispose();
    }
  });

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
      expect(controller.current.detail).toContain("Could not load history");
    } finally {
      controller.dispose();
    }
  }, 20000);
});

describe("session fork and delete", () => {
  it("forks at a cursor, then deletes past and current sessions", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath);
    try {
      await controller.start();
      await controller.send("first question");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "idle");
      await controller.send("second question");
      const current = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.sessionId === "s1",
      );
      const state = current.session!;
      const second = state.entities.find(
        (entity) => entity.kind === "message" && entity.type === "user_message" && entity.content.some((block) => block.text === "second question"),
      );
      expect(second).toBeDefined();
      const cursor = forkCursorBefore(state, (second as { id: string }).id);
      expect(cursor).toMatchObject({ canFork: true, position: "before" });

      expect(await controller.forkSession({ sessionId: state.sessionId, cwd: "/tmp", cursorId: cursor!.cursorId })).toBe(true);
      const forked = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.sessionId === "s2" && snapshot.phase === "ready",
      );
      // The fork contains the first turn only: the cursor sits before the second question.
      expect(messages(forked)).toEqual(["user_message:first question", "agent_message:OK"]);
      expect((await controller.listSessions({})).sessions.map((session) => session.sessionId)).toEqual(["s1", "s2"]);

      expect(await controller.deleteSession("s1")).toBe(true);
      expect((await controller.listSessions({})).sessions.map((session) => session.sessionId)).toEqual(["s2"]);

      expect(await controller.deleteSession("s2")).toBe(true);
      const fresh = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.sessionId === "s3" && snapshot.phase === "ready",
      );
      expect(messages(fresh)).toEqual([]);
      // Deleting the open session starts a replacement, which is now the only one left.
      expect((await controller.listSessions({})).sessions.map((session) => session.sessionId)).toEqual(["s3"]);
    } finally {
      controller.dispose();
    }
  }, 20000);

  it("duplicates a whole session when no cursor is given", async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-")), "state.json");
    const controller = harness(statePath);
    try {
      await controller.start();
      await controller.send("keep this");
      const current = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.sessionId === "s1",
      );
      expect(await controller.forkSession({ sessionId: current.session!.sessionId, cwd: "/tmp" })).toBe(true);
      const forked = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.sessionId === "s2" && snapshot.phase === "ready",
      );
      expect(messages(forked)).toEqual(["user_message:keep this", "agent_message:OK"]);
      expect(forked.previousSessions).toEqual([]);
    } finally {
      controller.dispose();
    }
  }, 20000);
});
