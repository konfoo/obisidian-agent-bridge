import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers, type ConnectionStatus } from "../src/acp/connection";
import { ChatController, type ChatControllerOptions, type ChatSnapshot } from "../src/chat/controller";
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

function createHarness(agentArgs: string[] = [], options: Partial<ChatControllerOptions> = {}): Harness {
  const statuses: ConnectionStatus[] = [];
  const received: unknown[] = [];
  const sent: unknown[] = [];
  let counter = 0;
  const controller = new ChatController({
    cwd: "/tmp",
    newId: () => `id-${++counter}`,
    ...options,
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
      expect(ready.imageSupported).toBe(true);
      expect(ready.skillSupported).toBe(true);
      expect(ready.skillInline).toBe(true);
      expect(ready.session?.sessionId).toBe("s1");
      await waitFor(() => controller.current.authState, (value) => value === "authenticated");

      await controller.send("hello");
      await waitFor(() => controller.current, isIdle);

      const snapshot = controller.current;
      expect(snapshot.session?.stopReason).toBe("end_turn");
      expect(snapshot.session?.entities.map((entity) => entity.kind)).toEqual(["message", "tool_call", "message"]);
      expect(agentText(snapshot)).toBe("OK");
      // Once the message is in the transcript, the receipt chip is no longer needed.
      expect(snapshot.inputs).toEqual([]);
      expect(statuses).toEqual(["connecting", "ready"]);
      const initialize = sent.find((message) => (message as { method?: string }).method === "initialize") as
        | { params?: { capabilities?: { session?: { commands?: { skill?: unknown } } } } }
        | undefined;
      expect(initialize?.params?.capabilities?.session?.commands?.skill).toEqual({});
      expect(sent.some((message) => (message as { method?: string }).method === "initialize")).toBe(true);
      expect(received.some((message) => (message as { method?: string }).method === "session/update")).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("steers a running turn and links the echoed message to its input", async () => {
    const { controller } = createHarness();
    const snapshots: ChatSnapshot[] = [];
    controller.subscribe((snapshot) => snapshots.push(snapshot));
    try {
      await controller.start();
      await controller.send("count to ten");
      await waitFor(() => controller.current, (snapshot) => snapshot.session?.foreground === "running");

      await controller.send("stop counting");
      const snapshot = await waitFor(() => controller.current, isIdle);
      expect(agentText(snapshot)).toContain("steered");
      expect(snapshot.inputs).toEqual([]);
      expect(snapshots.some((state) => state.inputs.some((input) => input.steerMessageId))).toBe(true);
      const userMessages = snapshot.session?.entities
        .filter((entity) => entity.kind === "message" && entity.type === "user_message")
        .map((entity) => entity.kind === "message" ? textOf(entity.content) : "");
      expect(userMessages).toContain("stop counting");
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
      expect(agentText(snapshot)).toContain("OK");
      expect(snapshot.inputs).toEqual([]);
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
      expect(controller.current.inputs[0]).toMatchObject({ state: "queued", via: "queue" });

      await controller.cancel();
      const snapshot = await waitFor(() => controller.current, (value) => isIdle(value) && agentText(value).includes("OK"));
      expect(snapshot.session?.stopReason).toBe("end_turn");
      expect(snapshot.inputs).toEqual([]);
      expect(
        snapshot.session?.entities.some(
          (entity) => entity.kind === "message" && entity.type === "user_message" && textOf(entity.content) === "afterwards",
        ),
      ).toBe(true);
    } finally {
      controller.dispose();
    }
  });


  it("does not bring accepted receipts back in later turns", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.send("hello");
      await waitFor(() => controller.current, isIdle);
      expect(controller.current.inputs).toEqual([]);

      await controller.send("count to ten");
      const running = await waitFor(
        () => controller.current,
        (snapshot) => snapshot.session?.foreground === "running",
      );
      expect(running.inputs.some((input) => input.label === "hello")).toBe(false);
    } finally {
      controller.dispose();
    }
  });


  it("notifies when a turn ends, once per active turn", async () => {
    let turns = 0;
    const { controller } = createHarness([], { onTurnEnd: () => { turns += 1; } });
    try {
      await controller.start();
      await controller.send("first");
      await waitFor(() => controller.current, isIdle);
      expect(turns).toBe(1);
      await controller.send("second");
      await waitFor(() => controller.current, isIdle);
      expect(turns).toBe(2);
    } finally {
      controller.dispose();
    }
  });


  it("loads advertised slash commands and replaces them on update", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      expect(controller.current.session?.commands.map((command) => `${command.type}:${command.name}`)).toEqual([
        "command:web",
        "command:plan",
        "skill:review",
      ]);

      await controller.send("commands");
      const snapshot = await waitFor(() => controller.current, isIdle);
      expect(snapshot.session?.commands.map((command) => command.name)).toEqual(["test", "status"]);
    } finally {
      controller.dispose();
    }
  });


  it("sends structured skill blocks and labels a skill-only input", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      await controller.send("", [{ type: "skill", name: "review" }], { label: "$review" });
      const snapshot = await waitFor(() => controller.current, (value) => isIdle(value) && agentText(value) === "skills:review");
      expect(snapshot.inputs).toEqual([]);
    } finally {
      controller.dispose();
    }
  });


  it("orders skill blocks before text and image blocks after it", async () => {
    const { controller, sent } = createHarness();
    try {
      await controller.start();
      await controller.send("hello", [{ type: "skill", name: "review" }], {
        afterText: [{ type: "image", mimeType: "image/png", data: "AA==" }],
      });
      await waitFor(() => controller.current, isIdle);
      const prompt = sent.find((message) => (message as { method?: string }).method === "session/prompt") as
        | { params?: { prompt?: { type: string }[] } }
        | undefined;
      expect(prompt?.params?.prompt?.map((block) => block.type)).toEqual(["skill", "text", "image"]);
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

  it("reports the number of queued elicitations", async () => {
    const { controller } = createHarness();
    try {
      await controller.start();
      void controller.send("form-multi");
      await waitFor(() => controller.current.elicitationCount, (value) => value === 2);
      controller.answerElicitation({ action: "accept", content: { env: "one" } });
      await waitFor(() => controller.current.elicitationCount, (value) => value === 1);
      controller.answerElicitation({ action: "accept", content: { env: "two" } });
      const snapshot = await waitFor(() => controller.current, isIdle);
      expect(snapshot.elicitationCount).toBeUndefined();
      expect(agentText(snapshot)).toBe("form-multi:done");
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
      const snapshot = await waitFor(() => controller.current, (value) => isIdle(value) && agentText(value).includes("OK"));
      expect(snapshot.inputs).toEqual([]);
    } finally {
      controller.dispose();
    }
  });
});
