import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatSnapshot } from "../src/chat/controller";
import { McpBridge, type AgentToolCall } from "../src/mcp/bridge";
import { UpstreamServer } from "../src/mcp/upstream";
import { textOf, type MessageEntity } from "../src/session/state";

const FIXTURES = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");
const CLIENT = { name: "agent-bridge-test", version: "0.0.0" };

describe("MCP bridge", () => {
  it("fronts a legacy stdio server for the agent and reports tool calls with attribution", async () => {
    const upstream = await UpstreamServer.connect(
      { type: "stdio", name: "legacy", command: process.execPath, args: [join(FIXTURES, "legacy-server.mjs")] },
      CLIENT,
      process.env,
    );
    const bridge = new McpBridge(CLIENT);
    bridge.addServer(upstream);
    const calls: AgentToolCall[] = [];
    bridge.onAgentToolCall = (call) => calls.push(call);

    const controller = new ChatController({
      cwd: "/tmp",
      createAgent: (handlers: AgentHandlers) =>
        new AgentConnection({ command: process.execPath, args: [join(FIXTURES, "fake-agent.mjs")], env: process.env }, handlers, CLIENT, bridge),
    });

    try {
      // The upstream connection speaks an older protocol revision.
      const names = (await upstream.tools()).map((tool) => tool.name);
      expect(names).toEqual(["echo"]);
      expect(upstream.client.getNegotiatedProtocolVersion()).not.toBe("2026-07-28");

      await controller.start();
      expect(bridge.declarations()).toHaveLength(1);

      await controller.send("call echo through the bridge");
      const snapshot = await waitUntil(() => controller.current, (value) => value.session?.foreground === "idle");

      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ serverName: "legacy", toolName: "echo", sessionId: "s1", toolCallId: "c9", args: { message: "through the bridge" } });
      expect(await calls[0]?.result).toMatchObject({ content: [{ type: "text", text: "legacy:through the bridge" }] });
      expect(agentText(snapshot)).toBe("tools=echo; result=legacy:through the bridge");
    } finally {
      controller.dispose();
      await bridge.close();
    }
  });
});

async function waitUntil<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function agentText(snapshot: ChatSnapshot): string {
  return (snapshot.session?.entities ?? [])
    .filter((entity): entity is MessageEntity => entity.kind === "message" && entity.type === "agent_message")
    .map((entity) => textOf(entity.content))
    .join("");
}
