import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatSnapshot } from "../src/chat/controller";
import { effectiveToolStatus, type ToolCallEntity } from "../src/session/state";
import { displayTextOf } from "../src/ui/message-text";

const SCENARIO_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "activity-scenario.mjs");

function harness(): ChatController {
  let counter = 0;
  return new ChatController({
    cwd: "/tmp",
    newId: () => `key-${++counter}`,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        {
          command: process.execPath,
          args: [SCENARIO_AGENT],
          env: { ...process.env, ACTIVITY_SCENARIO_SCALE: "0" },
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
    if (Date.now() > deadline) throw new Error(`Timed out waiting; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("deterministic activity scenario", () => {
  it("streams the mixed work fixture through the existing controller update path", { timeout: 12000 }, async () => {
    const controller = harness();
    try {
      await controller.start();
      await controller.send("Prepare release notes and verify the notes.");
      const snapshot = await waitFor(
        () => controller.current,
        (value: ChatSnapshot) =>
          value.session?.foreground === "idle"
          && (value.session?.entities ?? []).some((entity) =>
            entity.kind === "message" && entity.type === "agent_message"
            && displayTextOf(entity.content).includes("Done. The release notes are ready for review.")),
      );
      const entities = snapshot.session?.entities ?? [];
      expect(entities.map((entity) =>
        entity.kind === "tool_call" ? entity.id : entity.kind === "message" ? `${entity.type}:${entity.id}` : "unknown")).toEqual([
        "user_message:u1",
        "agent_thought:thought-1",
        "agent_thought:thought-2",
        "activity-command-1",
        "activity-edit-1",
        "activity-edit-2",
        "activity-edit-3",
        "activity-edit-4",
        "activity-web-1",
        "activity-skill-1",
        "activity-tool-1",
        "activity-tool-2",
        "activity-command-2",
        "activity-delete-1",
        "agent_thought:thought-3",
        "agent_message:a2",
        "agent_thought:thought-4",
        "agent_thought:thought-5",
        "agent_thought:thought-6",
        "agent_message:final-review",
      ]);
      const tools = entities.filter((entity): entity is ToolCallEntity => entity.kind === "tool_call");
      expect(tools.map((tool) => `${tool.id}:${tool.toolKind}:${effectiveToolStatus(tool.status)}`)).toEqual([
        "activity-command-1:execute:completed",
        "activity-edit-1:edit:completed",
        "activity-edit-2:edit:completed",
        "activity-edit-3:modify:completed",
        "activity-edit-4:edit:completed",
        "activity-web-1:web_search:completed",
        "activity-skill-1:skill_load:completed",
        "activity-tool-1:search:completed",
        "activity-tool-2:custom_preview:completed",
        "activity-command-2:execute:failed",
        "activity-delete-1:delete:cancelled",
      ]);
      const terminal = snapshot.session?.terminals["activity-term-1"];
      expect(terminal?.command).toBe("npm test -- release-notes");
      expect(new TextDecoder().decode(terminal?.output)).toContain("3 checks passed");
      expect(snapshot.session?.terminals["activity-term-2"]?.exitStatus).toEqual({ exitCode: 1 });
      expect(snapshot.session?.cursors).toEqual({});
      expect(snapshot.session?.background).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });
});
