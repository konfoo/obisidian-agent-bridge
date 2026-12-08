import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { probeAgent } from "../src/acp/probe";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

const clientInfo = { name: "agent-bridge-test", version: "0.0.0" };

function spec(args: string[], command = process.execPath) {
  return {
    command,
    args,
    env: process.env,
  };
}

describe("agent probe", () => {
  it("performs the ACP v2 initialize handshake without creating a session", async () => {
    const result = await probeAgent(spec([FAKE_AGENT]), clientInfo);
    expect(result.ok).toBe(true);
    expect(result.info?.agentName).toBe("fake-agent");
    expect(result.info?.protocolVersion).toBe(2);
    expect(result.authState).toBe("authenticated");
    expect(result.kind).toBeUndefined();
  });

  it("does not create a session during the probe", async () => {
    const directory = mkdtempSync(join(tmpdir(), "agent-bridge-probe-"));
    const statePath = join(directory, "state.json");
    try {
      const result = await probeAgent({
        command: process.execPath,
        args: [FAKE_AGENT],
        env: { ...process.env, FAKE_AGENT_STATE: statePath },
      }, clientInfo);
      expect(result.ok).toBe(true);
      if (existsSync(statePath)) {
        const state = JSON.parse(readFileSync(statePath, "utf8")) as { sessions?: unknown[] };
        expect(state.sessions ?? []).toHaveLength(0);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reports an ACP v1 agent as a protocol mismatch", async () => {
    const result = await probeAgent(spec([FAKE_AGENT, "--v1"]), clientInfo);
    expect(result.ok).toBe(false);
    expect(result.kind).toBe("protocol");
    expect(result.error).toContain("protocol version");
  });

  it("reports a missing executable", async () => {
    const result = await probeAgent(spec([], "/nonexistent/agent-bridge-probe"), clientInfo);
    expect(result.ok).toBe(false);
    expect(result.kind).toBe("not-found");
  });

  it("times out when the process never answers", async () => {
    const result = await probeAgent(
      spec(["-e", "setTimeout(() => {}, 10000)"]),
      clientInfo,
      { timeoutMs: 100 },
    );
    expect(result.ok).toBe(false);
    expect(result.kind).toBe("timeout");
  });
});
