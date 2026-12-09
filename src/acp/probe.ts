import type { SpawnSpec } from "./command";
import { resolveCommand } from "./command";
import {
  AgentConnection,
  describeError,
  type AgentHandlers,
  type InitializeInfo,
} from "./connection";

export type AgentProbeErrorKind =
  | "not-found"
  | "protocol"
  | "auth"
  | "timeout"
  | "spawn"
  | "unknown";

export interface AgentProbeResult {
  ok: boolean;
  info?: InitializeInfo;
  authState?: string;
  error?: string;
  kind?: AgentProbeErrorKind;
}

export interface AgentProbeOptions {
  /** Maximum time for the initialize handshake. */
  timeoutMs?: number;
  /** Maximum time for the optional auth/status query. */
  authTimeoutMs?: number;
}

class ProbeTimeoutError extends Error {
  constructor() {
    super("The agent did not answer in time.");
    this.name = "ProbeTimeoutError";
  }
}

function probeHandlers(onAuthState: (state: string) => void): AgentHandlers {
  return {
    onStatus: () => undefined,
    onAuthState,
    requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    requestElicitation: async () => ({ action: "cancel" }),
  };
}

/**
 * Starts the configured agent just far enough to perform the ACP initialize
 * handshake. It deliberately does not create a session or send a prompt, so a
 * setup check costs no tokens and leaves no conversation behind.
 */
export async function probeAgent(
  spec: SpawnSpec,
  clientInfo: { name: string; version: string },
  options: AgentProbeOptions = {},
): Promise<AgentProbeResult> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const authTimeoutMs = options.authTimeoutMs ?? 3_000;
  let connection: AgentConnection | undefined;
  let pushedAuthState: string | undefined;
  const deadline = Date.now() + timeoutMs;
  try {
    const executable = await withTimeout(resolveCommand(spec.command, spec.env), timeoutMs);
    connection = new AgentConnection(
      { ...spec, command: executable },
      probeHandlers((state) => {
        pushedAuthState = state;
      }),
      clientInfo,
    );
    const info = await withTimeout(
      connection.connect(),
      Math.max(1, deadline - Date.now()),
    );
    const authState = await readAuthState(connection, () => pushedAuthState, authTimeoutMs);
    return {
      ok: true,
      info,
      ...(authState !== undefined ? { authState } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      error: describeError(error),
      kind: classifyProbeError(error),
    };
  } finally {
    connection?.dispose();
  }
}

function classifyProbeError(error: unknown): AgentProbeErrorKind {
  if (error instanceof ProbeTimeoutError) return "timeout";
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|not executable|agent command is empty/i.test(message)) return "not-found";
  if (/protocol version|speaks acp v|requires an acp v2 agent/i.test(message)) return "protocol";
  if (/auth|login|unauthorized/i.test(message)) return "auth";
  if (/failed to start the agent|spawn|enoent/i.test(message)) return "spawn";
  return "unknown";
}

async function readAuthState(
  connection: AgentConnection,
  readPushed: () => string | undefined,
  timeoutMs: number,
): Promise<string | undefined> {
  try {
    const status = await withTimeout(connection.authStatus(), timeoutMs);
    return status.state !== "unknown"
      ? status.state
      : readPushed()
        ?? await waitForAuthState(readPushed, timeoutMs)
        ?? status.state;
  } catch {
    // Authentication is optional; a missing answer does not invalidate the
    // protocol check.
    return readPushed();
  }
}

function waitForAuthState(
  read: () => string | undefined,
  timeoutMs: number,
): Promise<string | undefined> {
  const existing = read();
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const state = read();
      if (state || Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        resolve(state);
      }
    }, 50);
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ProbeTimeoutError()), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
