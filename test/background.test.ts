import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatSnapshot } from "../src/chat/controller";
import { backgroundWorkRows } from "../src/ui/background-presentation";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function harness(options: {
  statePath?: string;
  restoreSessionId?: string;
  onTurnEnd?: () => void;
} = {}): ChatController {
  let counter = 0;
  return new ChatController({
    cwd: "/tmp",
    newId: () => `key-${++counter}`,
    restoreSessionId: options.restoreSessionId,
    onTurnEnd: options.onTurnEnd,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        {
          command: process.execPath,
          args: [FAKE_AGENT],
          env: {
            ...process.env,
            ...(options.statePath ? { FAKE_AGENT_STATE: options.statePath } : {}),
          },
        },
        { ...handlers, onSessionUpdate: (sessionId, update) => handlers.onSessionUpdate?.(sessionId, update) },
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
}

async function waitFor<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function sendTurn(controller: ChatController, text: string): Promise<ChatSnapshot> {
  const rev = controller.current.session?.rev ?? 0;
  await controller.send(text);
  return waitFor(
    () => controller.current,
    (snapshot) => snapshot.session?.foreground === "idle" && (snapshot.session?.rev ?? 0) > rev,
  );
}

function cancels(snapshot: ChatSnapshot) {
  return backgroundWorkRows(snapshot.session, snapshot.subagents).map((row) => row.cancel);
}

const agentText = (snapshot: ChatSnapshot): string =>
  (snapshot.session?.entities ?? [])
    .filter((entity) => entity.kind === "message" && entity.type === "agent_message")
    .flatMap((entity) => entity.kind === "message" ? entity.content : [])
    .map((block) => block.text ?? "")
    .join("");

describe("background work snapshots", () => {
  it("keeps reported background work separate from foreground turns and queued input", { timeout: 15000 }, async () => {
    let turnEnds = 0;
    const controller = harness({ onTurnEnd: () => { turnEnds += 1; } });
    const states: ChatSnapshot[] = [];
    controller.subscribe((snapshot) => states.push(snapshot));
    try {
      await controller.start();
      expect(controller.current.session?.background).toBeUndefined();

      await controller.send("background");
      const started = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle"
          && snapshot.session.background?.length === 3
          && snapshot.session.entities.some((entity) => entity.kind === "tool_call" && entity.id === "bg-tool-1"),
      );
      expect(started.session?.background).toEqual([
        { type: "terminal", terminalId: "bg-term-1" },
        { type: "tool_call", toolCallId: "bg-tool-1" },
        { type: "subagent", sessionId: "bg-sub-1" },
      ]);
      expect(started.session?.stopReason).toBe("end_turn");
      expect(turnEnds).toBe(1);

      // A later background entity update must not reactivate the idle foreground.
      await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.entities.some((entity) =>
          entity.kind === "tool_call" && entity.id === "bg-tool-1" && entity.title === "Index notes (updated)") === true,
      );
      expect(controller.current.session?.foreground).toBe("idle");
      expect(controller.current.session?.background).toHaveLength(3);

      // Starting another turn works while background work remains listed.
      await controller.send("background-update");
      const nextTurn = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle"
          && agentText(snapshot).includes("background ongoing"),
      );
      expect(nextTurn.session?.background).toHaveLength(3);
      expect(nextTurn.session?.entities.some((entity) =>
        entity.kind === "message" && entity.type === "user_message"
        && entity.content.some((block) => block.text === "background-update"))).toBe(true);
      expect(states.some((snapshot) => snapshot.session?.foreground === "running" && snapshot.session.background?.length === 3)).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("clears stale entries on shrink, empty, omitted, and null snapshots", { timeout: 15000 }, async () => {
    const controller = harness();
    try {
      await controller.start();
      await controller.send("background");
      await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background?.length === 3,
      );

      await controller.send("background-shrink");
      const shrunk = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background?.length === 2,
      );
      expect(shrunk.session?.background).toEqual([
        { type: "tool_call", toolCallId: "bg-tool-1" },
        { type: "subagent", sessionId: "bg-sub-1" },
      ]);

      await controller.send("background-empty");
      const empty = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle"
          && Array.isArray(snapshot.session.background)
          && snapshot.session.background.length === 0,
      );
      expect(empty.session?.background).toEqual([]);

      await controller.send("background-omit");
      const omitted = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background === undefined,
      );
      expect(omitted.session?.background).toBeUndefined();

      await controller.send("background");
      await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background?.length === 3,
      );
      await controller.send("background-null");
      const nulled = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background === undefined,
      );
      expect(nulled.session?.background).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it("starts replayed and new sessions without stale background entries", { timeout: 20000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-bg-")), "state.json");
    const controller = harness({ statePath });
    try {
      await controller.start();
      const firstSession = controller.current.session?.sessionId;
      expect(firstSession).toBe("s1");
      await controller.send("background");
      await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background?.length === 3,
      );

      // Simulate a lost connection and replay of history.
      void controller.send("exit").catch(() => undefined);
      await waitFor(() => controller.current, (snapshot) => snapshot.phase === "error");
      await controller.reconnect();
      const replayed = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.phase === "ready" && snapshot.session?.foreground === "idle",
        15000,
      );
      expect(replayed.session?.sessionId).toBe(firstSession);
      expect(replayed.session?.background).toBeUndefined();

      await controller.send("background");
      await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background?.length === 3,
      );
      await controller.newSession();
      const replaced = await waitFor(
        () => controller.current,
        (snapshot) => Boolean(snapshot.session) && snapshot.session?.sessionId !== firstSession,
      );
      expect(replaced.session?.background).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it("keeps background cancel controls aligned with advertised and active capabilities", { timeout: 15000 }, async () => {
    const controller = harness();
    const expected = [
      { kind: "terminal", id: "bg-term-cap" },
      { kind: "tool_call", id: "bg-tool-cap" },
      { kind: "subagent", id: "bg-sub-cap" },
    ];
    try {
      await controller.start();
      await sendTurn(controller, "background-capabilities-init");
      expect(cancels(controller.current)).toEqual(expected);

      await sendTurn(controller, "background-capabilities-omit");
      expect(cancels(controller.current)).toEqual(expected);

      await sendTurn(controller, "background-capabilities-replace");
      expect(cancels(controller.current)).toEqual([undefined, undefined, undefined]);
      // A control that is not advertised must not send a request.
      expect(await controller.cancelBackgroundTerminal("bg-term-cap")).toBe(false);
      expect(await controller.cancelBackgroundToolCall("bg-tool-cap")).toBe(false);
      expect(await controller.cancelSubagent("bg-sub-cap")).toBe(false);

      await sendTurn(controller, "background-capabilities-init");
      expect(cancels(controller.current)).toEqual(expected);

      await sendTurn(controller, "background-capabilities-null");
      expect(cancels(controller.current)).toEqual([undefined, undefined, undefined]);
    } finally {
      controller.dispose();
    }
  });

  it("sends item-specific cancellation requests without locally confirming accepted work", { timeout: 15000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-bg-")), "state.json");
    const controller = harness({ statePath });
    try {
      await controller.start();
      const listed = await sendTurn(controller, "background-capabilities-init");
      expect(listed.session?.background).toEqual([
        { type: "terminal", terminalId: "bg-term-cap" },
        { type: "tool_call", toolCallId: "bg-tool-cap" },
        { type: "subagent", sessionId: "bg-sub-cap" },
      ]);

      expect(await controller.cancelBackgroundTerminal("bg-term-cap")).toBe(true);
      expect(await controller.cancelBackgroundToolCall("bg-tool-cap")).toBe(true);
      expect(await controller.cancelSubagent("bg-sub-cap")).toBe(true);

      const after = controller.current;
      expect(after.session?.background).toEqual(listed.session?.background);
      expect(after.session?.terminals["bg-term-cap"]).toMatchObject({ command: "Capable terminal" });
      expect(after.session?.terminals["bg-term-cap"]?.exitStatus).toBeUndefined();
      const tool = after.session?.entities.find((entity) => entity.kind === "tool_call" && entity.id === "bg-tool-cap");
      expect(tool).toMatchObject({ title: "Capable tool", status: "in_progress" });
      const child = after.subagents.find((view) => view.sessionId === "bg-sub-cap");
      expect(child).toMatchObject({ canCancel: true, foreground: "running" });
      expect(cancels(after)).toEqual([
        { kind: "terminal", id: "bg-term-cap" },
        { kind: "tool_call", id: "bg-tool-cap" },
        { kind: "subagent", id: "bg-sub-cap" },
      ]);

      const saved = await waitFor(
        () => JSON.parse(readFileSync(statePath, "utf8")).cancelRequests as unknown[],
        (requests) => requests.length === 3,
      );
      expect(saved).toEqual([
        { method: "terminal/cancel", sessionId: "s1", terminalId: "bg-term-cap" },
        { method: "tool_call/cancel", sessionId: "s1", toolCallId: "bg-tool-cap" },
        { method: "session/cancel", sessionId: "bg-sub-cap" },
      ]);
    } finally {
      controller.dispose();
    }
  });

  it("leaves entries and status unchanged when cancellation requests fail", { timeout: 15000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-bg-")), "state.json");
    const controller = harness({ statePath });
    try {
      await controller.start();
      const listed = await sendTurn(controller, "background-fail");
      expect(listed.session?.background).toEqual([
        { type: "terminal", terminalId: "bg-term-fail" },
        { type: "tool_call", toolCallId: "bg-tool-fail" },
      ]);
      expect(cancels(listed)).toEqual([
        { kind: "terminal", id: "bg-term-fail" },
        { kind: "tool_call", id: "bg-tool-fail" },
      ]);

      expect(await controller.cancelBackgroundTerminal("bg-term-fail")).toBe(false);
      expect(await controller.cancelBackgroundToolCall("bg-tool-fail")).toBe(false);

      const after = controller.current;
      expect(after.session?.background).toEqual(listed.session?.background);
      expect(after.session?.terminals["bg-term-fail"]).toMatchObject({ command: "Fail terminal" });
      expect(after.session?.terminals["bg-term-fail"]?.exitStatus).toBeUndefined();
      const tool = after.session?.entities.find((entity) => entity.kind === "tool_call" && entity.id === "bg-tool-fail");
      expect(tool).toMatchObject({ title: "Fail tool", status: "in_progress" });
      expect(cancels(after)).toEqual([
        { kind: "terminal", id: "bg-term-fail" },
        { kind: "tool_call", id: "bg-tool-fail" },
      ]);

      const saved = JSON.parse(readFileSync(statePath, "utf8"));
      expect(saved.cancelRequests).toEqual([
        { method: "terminal/cancel", sessionId: "s1", terminalId: "bg-term-fail" },
        { method: "tool_call/cancel", sessionId: "s1", toolCallId: "bg-tool-fail" },
      ]);
    } finally {
      controller.dispose();
    }
  });

  it("restores a remembered session without stale background entries", { timeout: 20000 }, async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), "agent-bridge-bg-")), "state.json");
    const first = harness({ statePath });
    let restoredId: string | undefined;
    try {
      await first.start();
      restoredId = first.current.session?.sessionId;
      await first.send("background");
      await waitFor(
        () => first.current,
        (snapshot) => snapshot.session?.foreground === "idle" && snapshot.session.background?.length === 3,
      );
    } finally {
      first.dispose();
    }

    const second = harness({ statePath, restoreSessionId: restoredId });
    try {
      await second.start();
      const restored = await waitFor(
        () => second.current,
        (snapshot) => snapshot.phase === "ready" && snapshot.session?.foreground === "idle",
        15000,
      );
      expect(restored.session?.sessionId).toBe(restoredId);
      expect(restored.session?.background).toBeUndefined();
    } finally {
      second.dispose();
    }
  });
});
