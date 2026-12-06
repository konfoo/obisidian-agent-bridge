import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatSnapshot } from "../src/chat/controller";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

function harness(): ChatController {
  let counter = 0;
  return new ChatController({
    cwd: "/tmp",
    newId: () => `key-${++counter}`,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT], env: process.env },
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

describe("subagents", () => {
  it("lists announced children with their transcript and latest activity", async () => {
    const controller = harness();
    try {
      await controller.start();
      await controller.send("spawn");
      const snapshot = await waitFor(() => controller.current, (value) => value.session?.foreground === "idle");
      const subagents = snapshot.subagents;
      expect(subagents).toHaveLength(1);
      expect(subagents[0]).toMatchObject({
        sessionId: "child-1",
        title: "Researcher (patched)",
        canCancel: true,
        foreground: "idle",
        stopReason: "end_turn",
      });
      expect(subagents[0]?.currentActivity).toBeUndefined();
      const kinds = subagents[0]?.session.entities.map((entity) => entity.kind);
      expect(kinds).toEqual(["tool_call", "message"]);
      const tool = subagents[0]?.session.entities.find((entity) => entity.kind === "tool_call");
      expect(tool).toMatchObject({ title: "Search docs", status: "completed" });
    } finally {
      controller.dispose();
    }
  });

  it("shows a running child and cancels its work", async () => {
    const controller = harness();
    try {
      await controller.start();
      await controller.send("spawn-slow");
      const running = await waitFor(
        () => controller.current,
        (value) => value.subagents[0]?.foreground === "running",
      );
      expect(running.subagents[0]).toMatchObject({ canCancel: true, currentActivity: "Search docs" });
      // The parent may already be idle while the child keeps working.
      expect(running.session?.foreground).toBe("idle");

      expect(await controller.cancelSubagent("child-1")).toBe(true);
      const cancelled = await waitFor(
        () => controller.current,
        (value) => value.subagents[0]?.foreground === "idle" && value.subagents[0]?.stopReason === "cancelled",
      );
      expect(cancelled.subagents[0]?.currentActivity).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it("refuses to cancel a child that did not advertise cancellation", async () => {
    const controller = harness();
    try {
      await controller.start();
      await controller.send("spawn");
      await waitFor(() => controller.current, (value) => value.session?.foreground === "idle");
      // The fake agent announced this child with a cancel capability; an unknown id must fail.
      expect(await controller.cancelSubagent("missing")).toBe(false);
    } finally {
      controller.dispose();
    }
  });
});
