import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type AgentBridgePlugin from "../main";
import type { SessionEntity } from "../session/state";
import { textOf, type SessionState } from "../session/state";

export interface SelfTestStep {
  name: string;
  ok: boolean;
  detail?: string;
}

/**
 * Development aid: connects to the configured agent from inside Obsidian, runs
 * one prompt and records what happened. It lets an automated development loop
 * verify the real stack (process spawning, PATH resolution, protocol handling)
 * without clicking through the interface.
 */
export async function runSelfTest(plugin: AgentBridgePlugin): Promise<void> {
  const steps: SelfTestStep[] = [];
  const record = (step: SelfTestStep): void => {
    steps.push(step);
    plugin.diagnostic.write({ event: "self-test", ...step });
  };
  const controller = plugin.createChatController();
  try {
    await controller.start();
    const snapshot = controller.current;
    record({
      name: "connect",
      ok: snapshot.phase === "ready" && Boolean(snapshot.session),
      detail: snapshot.phase === "error"
        ? snapshot.detail
        : `${snapshot.agent?.name ?? "?"} ${snapshot.agent?.version ?? ""} steering=${snapshot.steeringSupported} auth=${snapshot.authState ?? "?"}`.trim(),
    });

    if (snapshot.session) {
      await controller.send("Reply with exactly the single word OK.");
      const finished = await waitUntil(() => controller.current.session?.foreground === "idle", 240_000);
      const session = controller.current.session;
      const text = lastAgentText(session).trim();
      record({
        name: "prompt",
        ok: finished && /\bOK\b/.test(text),
        detail: `finished=${finished} stop=${session?.stopReason ?? ""} text=${JSON.stringify(text.slice(0, 80))} error=${session?.error?.message ?? ""}`,
      });
      record({
        name: "entities",
        ok: (session?.entities.length ?? 0) >= 2,
        detail: session?.entities.map((entity: SessionEntity) => (entity.kind === "message" ? entity.type : entity.kind)).join(","),
      });
    }
  } catch (error) {
    record({ name: "exception", ok: false, detail: String(error) });
  } finally {
    controller.dispose();
    const report = { at: new Date().toISOString(), steps };
    try {
      writeFileSync(join(plugin.pluginDirectory(), "self-test.json"), JSON.stringify(report, null, 2));
    } catch (error) {
      console.error("Agent Bridge: could not write the self-test report", error);
    }
    plugin.diagnostic.write({ event: "self-test", phase: "done", ok: steps.every((step) => step.ok) });
  }
}

function lastAgentText(session?: SessionState): string {
  const entities = session?.entities ?? [];
  for (let index = entities.length - 1; index >= 0; index--) {
    const entity = entities[index];
    if (entity?.kind === "message" && entity.type === "agent_message") return textOf(entity.content);
  }
  return "";
}

async function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
