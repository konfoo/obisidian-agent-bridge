import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers, type ConnectionStatus } from "../src/acp/connection";
import { ChatController, type ChatSnapshot } from "../src/chat/controller";
import { textOf, type MessageEntity } from "../src/session/state";

const isAgentMessage = (entity: unknown): entity is MessageEntity =>
  typeof entity === "object" && entity !== null && (entity as MessageEntity).kind === "message" && (entity as MessageEntity).type === "agent_message";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

interface Harness {
  controller: ChatController;
  statuses: ConnectionStatus[];
  received: unknown[];
  sent: unknown[];
}

function createHarness(agentArgs: string[] = []): Harness {
  const statuses: ConnectionStatus[] = [];
  const received: unknown[] = [];
  const sent: unknown[] = [];
  let counter = 0;
  const controller = new ChatController({
    cwd: "/tmp",
    newId: () => `id-${++counter}`,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT, ...agentArgs], env: process.env },
        {
          ...handlers,
          onStatus: (status, detail) => {
            statuses.push(status);
            handlers.onStatus(status, detail);
          },
          onSessionUpdate: (sessionId, update) => handlers.onSessionUpdate?.(sessionId, update),
          onRawMessage: (direction, message) => (direction === "sent" ? sent : received).push(message),
        },
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
  return { controller, statuses, received, sent };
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
const agentText = (snapshot: ChatSnapshot) =>
  (snapshot.session?.entities ?? [])
    .filter(isAgentMessage)
    .map((entity) => textOf(entity.content))
    .join("");

describe("chat controller over a real stdio connection", () => {
  it("connects, reports capabilities and streams one turn", async () => {
    const { controller, statuses, received, sent } = createHarness();
    try {
      await controller.start();
      const ready = controller.current;
      expect(ready.phase).toBe("ready");
      expect(ready.agent?.name).toBe("fake-agent");
      expect(ready.steeringSupported).toBe(true);
      expect(ready.embeddedContext).toBe(true);
      expect(ready.session?.sessionId).toBe("s1");
      await waitFor(() => controller.current.authState, (value) => value === "authenticated");

      await controller.send("hello");
      await waitFor(() => controller.current, isIdle);

      const snapshot = controller.current;
      expect(snapshot.session?.stopReason).toBe("end_turn");
      expect(snapshot.session?.entities.map((entity) => entity.kind)).toEqual(["message", "tool_call", "message"]);
      expect(agentText(snapshot)).toBe("OK");
      expect(snapshot.inputs).toMatchObject([{ state: "accepted", messageId: "msg-1" }]);
      expect(statuses).toEqual(["connecting", "ready"]);
      expect(sent.some((message) => (message as { method?: string }).method === "initialize")).toBe(true);
      expect(received.some((message) => (message as { method?: string }).method === "session/update")).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("steers a running turn and reports the adapter outcome", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.send("count to ten");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "running");

      await controller.send("stop counting");
      const snapshot = await waitFor(() => controller.current, isIdle);
      expect(snapshot.inputs[1]).toMatchObject({ state: "accepted", via: "steer", steerOutcome: "injected" });
      expect(agentText(snapshot)).toContain("steered");
    } finally {
      controller.dispose();
    }
  });

  it("falls back to a normal prompt when the agent has no steering extension", async () => {
    const { controller } = createHarness(["--no-steering"]);
    try {
      await controller.start();
      expect(controller.current.steeringSupported).toBe(false);
      await controller.send("count to ten");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "running");
      await controller.send("adjust");
      const snapshot = await waitFor(() => controller.current, isIdle);
      // Acceptance is all the protocol guarantees here; whether the running turn was steered is unknown.
      expect(snapshot.inputs[1]).toMatchObject({ state: "accepted", via: "prompt" });
      expect(snapshot.inputs[1]?.steerOutcome).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it("keeps queued input local until the agent is idle, then sends it", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.send("count to ten");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "running");

      await controller.send("afterwards", [], { queue: true });
      expect(controller.current.inputs[1]).toMatchObject({ state: "queued", via: "queue" });

      await controller.cancel();
      const snapshot = await waitFor(() => controller.current, (value) => isIdle(value) && value.inputs[1]?.state === "accepted");
      expect(snapshot.session?.stopReason).toBe("end_turn");
      expect(snapshot.inputs[1]).toMatchObject({ state: "accepted", via: "prompt", messageId: "msg-2" });
    } finally {
      controller.dispose();
    }
  });

  it("shows permission requests and returns the chosen option", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      void controller.send("permission please");
      const pending = await waitFor(() => controller.current.permission, (value) => Boolean(value));
      expect(pending?.request.options.map((option) => option.kind)).toEqual(["allow_once", "reject_once"]);
      expect((pending?.request.subject as { toolCall: { rawInput: { command: string } } }).toolCall.rawInput.command).toBe("ls");

      controller.answerPermission("allow");
      const snapshot = await waitFor(() => controller.current, isIdle);
      expect(agentText(snapshot)).toBe("permission:selected:allow");
      expect(snapshot.permission).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it("answers form elicitations", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      void controller.send("form please");
      const pending = await waitFor(() => controller.current.elicitation, (value) => Boolean(value));
      expect(Object.keys(pending?.request.properties ?? {})).toEqual(["env"]);

      controller.answerElicitation({ action: "accept", content: { env: "staging" } });
      const snapshot = await waitFor(() => controller.current, isIdle);
      expect(agentText(snapshot)).toBe('form:accept:{"env":"staging"}');
    } finally {
      controller.dispose();
    }
  });

  it("reports a crashed agent process", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      void controller.send("exit").catch(() => undefined);
      const snapshot = await waitFor(() => controller.current, (value) => value.phase === "error");
      expect(snapshot.detail).toContain("exited (code 3)");
    } finally {
      controller.dispose();
    }
  });

  it("rejects an agent that speaks an older protocol version", async () => {
    const { controller } = createHarness(["--v1"]);
    try {
      await controller.start();
      expect(controller.current.phase).toBe("error");
      expect(controller.current.detail).toMatch(/ACP v2|protocol version 2/);
    } finally {
      controller.dispose();
    }
  });
});

describe("queued input", () => {
  it("is sent immediately when nothing is running", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.send("right away", [], { queue: true });
      const snapshot = await waitFor(() => controller.current, (value) => isIdle(value) && value.inputs[0]?.state === "accepted");
      expect(snapshot.inputs[0]).toMatchObject({ state: "accepted", via: "prompt", messageId: "msg-1" });
    } finally {
      controller.dispose();
    }
  });
});
