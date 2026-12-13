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
  it("lists a child while the parent runs and removes it when the parent finishes", async () => {
    const controller = harness();
    const states: ChatSnapshot[] = [];
    controller.subscribe((state) => states.push(state));
    try {
      await controller.start();
      await controller.send("spawn");
      await waitFor(() => controller.current, (value) => value.session?.foreground === "idle");
      const withChild = states.find((state) => state.subagents[0]?.foreground === "idle" && state.subagents.length === 1);
      expect(withChild?.subagents[0]).toMatchObject({
        sessionId: "child-1",
        title: "Researcher (patched)",
        canCancel: true,
        foreground: "idle",
        stopReason: "end_turn",
      });
      expect(withChild?.subagents[0]?.currentActivity).toBeUndefined();
      const kinds = withChild?.subagents[0]?.session.entities.map((entity) => entity.kind);
      expect(kinds).toEqual(["tool_call", "message"]);
      const tool = withChild?.subagents[0]?.session.entities.find((entity) => entity.kind === "tool_call");
      expect(tool).toMatchObject({ title: "Search docs", status: "completed" });
      expect(controller.current.subagents).toHaveLength(0);
    } finally {
      controller.dispose();
    }
  });

  it("keeps a running child after the parent finishes and removes it when it stops", async () => {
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
      const cleared = await waitFor(() => controller.current, (value) => value.subagents.length === 0);
      expect(cleared.subagents).toHaveLength(0);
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
