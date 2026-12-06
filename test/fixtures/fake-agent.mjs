// A minimal ACP v2 agent used by the tests. It speaks real JSON-RPC over stdio
// so the connection layer is exercised end to end without a model or network.
//
// With FAKE_AGENT_STATE set, it keeps a small session history on disk so a
// second process can resume and replay the session after the first one dies.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";

const args = new Set(process.argv.slice(2));
const supportsSteering = !args.has("--no-steering");
const forgetSessions = args.has("--no-session") || args.has("--forget");
const statePath = process.env.FAKE_AGENT_STATE;
const log = args.has("--log") ? (line) => process.stderr.write(`${line}\n`) : () => {};
const commands = [
  { type: "command", name: "web", description: "Search the web", input: { type: "text", hint: "query" } },
  { type: "command", name: "plan", description: "Create an implementation plan" },
  { type: "skill", name: "review", description: "Review changes", path: "/tmp/review" },
];

// A test can make every new process fail immediately by creating this file.
if (process.env.FAKE_AGENT_CRASH_FILE && existsSync(process.env.FAKE_AGENT_CRASH_FILE)) process.exit(6);

const emptyState = () => ({ sessions: [], history: [], prompts: {}, titles: {}, sessionCwds: {}, nextSession: 1, nextMessage: 1 });
let state = emptyState();
if (statePath && existsSync(statePath) && !forgetSessions) {
  try {
    state = { ...emptyState(), ...JSON.parse(readFileSync(statePath, "utf8")) };
  } catch {
    state = emptyState();
  }
}
const save = () => {
  if (statePath && !forgetSessions) writeFileSync(statePath, JSON.stringify(state));
};

const app = acp.agent({ name: "fake-agent" });
let running = false;
let currentSession;
let sessionServerId;
let sessionTools = [];

const send = (client, sessionId, update) => {
  state.history.push({ sessionId, update });
  save();
  return client.notify(acp.methods.client.session.update, { sessionId, update });
};
const text = (blocks) => (blocks ?? []).map((block) => block.text ?? "").join("");
const recordMessage = (message) => {
  const messageId = `msg-${state.nextMessage++}`;
  return messageId;
};

app.onRequest(acp.methods.agent.initialize, () => ({
  protocolVersion: args.has("--v1") ? 1 : acp.PROTOCOL_VERSION,
  capabilities: { session: { prompt: { embeddedContext: {}, image: {}, skill: { inline: {} } }, mcp: { acp: {} }, delete: {}, fork: {} } },
  info: { name: "fake-agent", version: "0.0.1" },
  ...(supportsSteering ? { _meta: { steering: { supported: true } } } : {}),
}));

app.onRequest(acp.methods.agent.auth.status, (ctx) => {
  ctx.client.notify(acp.methods.client.auth.statusUpdate, { state: "authenticated", accounts: [] });
  return { state: "unknown", accounts: [] };
});

app.onRequest(acp.methods.agent.session.new, async (ctx) => {
  const sessionId = `s${state.nextSession++}`;
  state.sessions.push(sessionId);
  state.sessionCwds[sessionId] = ctx.params.cwd;
  currentSession = sessionId;
  save();
  const declared = (ctx.params.mcpServers ?? []).find((server) => server.type === "acp");
  if (declared) {
    const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
    await ctx.client.request("mcp/message", { serverId: declared.serverId, requestId: "r-discover", method: "server/discover", params: { _meta: meta } });
    sessionServerId = declared.serverId;
    sessionTools = (await ctx.client.request("mcp/message", { serverId: declared.serverId, requestId: "r-list", method: "tools/list", params: { _meta: meta } })).result?.tools?.map((tool) => tool.name) ?? [];
  }
  return { sessionId, configOptions: [], availableCommands: commands };
});

app.onRequest(acp.methods.agent.session.list, (ctx) => {
  const sessions = state.sessions
    .filter((id) => !ctx.params.cwd || state.sessionCwds[id] === ctx.params.cwd)
    .map((id) => ({
      sessionId: id,
      cwd: state.sessionCwds[id] ?? "/tmp",
      title: state.titles[id] ?? null,
      updatedAt: new Date().toISOString(),
    }));
  return { sessions };
});

app.onRequest(acp.methods.agent.session.delete, (ctx) => {
  const { sessionId } = ctx.params;
  state.sessions = state.sessions.filter((id) => id !== sessionId);
  state.history = state.history.filter((entry) => entry.sessionId !== sessionId);
  delete state.titles[sessionId];
  delete state.sessionCwds[sessionId];
  save();
  return {};
});

app.onRequest(acp.methods.agent.session.fork, (ctx) => {
  const { sessionId, cwd, cursorId } = ctx.params;
  if (!state.sessions.includes(sessionId)) {
    throw new acp.RequestError(-32002, "Session not found", { sessionId });
  }
  const entries = state.history.filter((entry) => entry.sessionId === sessionId);
  let copied = entries;
  if (cursorId) {
    const prefix = "before:";
    if (!cursorId.startsWith(prefix)) throw new acp.RequestError(-32602, "Invalid cursor", { cursorId });
    const messageId = cursorId.slice(prefix.length);
    const index = entries.findIndex(
      (entry) => entry.update.sessionUpdate === "user_message_chunk" && entry.update.messageId === messageId,
    );
    if (index < 0) throw new acp.RequestError(-32602, "Invalid cursor", { cursorId });
    copied = entries.slice(0, index);
  }
  const forkedId = `s${state.nextSession++}`;
  state.sessions.push(forkedId);
  state.sessionCwds[forkedId] = cwd;
  state.titles[forkedId] = `${state.titles[sessionId] ?? "Session"} (fork)`;
  // Cursor announcements belong to the turns they precede; a fork recomputes them.
  for (const entry of copied.filter((entry) => entry.update.sessionUpdate !== "cursor_update")) {
    state.history.push({ ...entry, sessionId: forkedId });
  }
  save();
  return { sessionId: forkedId, configOptions: [], availableCommands: commands };
});

app.onRequest(acp.methods.agent.session.resume, async (ctx) => {
  const { sessionId, replayFrom } = ctx.params;
  if (!state.sessions.includes(sessionId)) {
    throw new acp.RequestError(-32002, "Session not found", { sessionId });
  }
  currentSession = sessionId;
  if (replayFrom) {
    // Replay retained conversation history, then mark the end of the replay.
    for (const entry of state.history) {
      if (entry.sessionId !== sessionId) continue;
      if (entry.update.sessionUpdate === "state_update") continue;
      await ctx.client.notify(acp.methods.client.session.update, { sessionId, update: entry.update });
    }
    await ctx.client.notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: "replay_complete" } });
  }
  // Current-state synchronization: an idle snapshot after replay, before the response.
  running = false;
  await ctx.client.notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: "state_update", state: "idle" } });
  return { availableCommands: commands };
});

app.onNotification(acp.methods.agent.session.cancel, (ctx) => {
  running = false;
  send(ctx.client, ctx.params.sessionId, { sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
});

app.onRequest(acp.methods.agent.session.close, () => ({}));

app.onRequest(acp.methods.agent.session.prompt, async (ctx) => {
  const { sessionId, prompt, idempotencyKey } = ctx.params;
  const message = text(prompt);
  const skillNames = (prompt ?? []).flatMap((block) => block.type === "skill" && typeof block.name === "string" ? [block.name] : []);
  log(`prompt: ${message} skills=${skillNames.join(",") || "-"} key=${idempotencyKey ?? "-"}`);
  currentSession = sessionId;

  // A retry of an already inserted submission must not insert it again.
  if (idempotencyKey && state.prompts[idempotencyKey]) {
    return { messageId: state.prompts[idempotencyKey] };
  }

  const update = (value) => send(ctx.client, sessionId, value);

  if (message === "exit") process.exit(3);

  if (!state.titles[sessionId]) state.titles[sessionId] = message.slice(0, 60);
  const messageId = recordMessage(message);
  if (idempotencyKey) {
    state.prompts[idempotencyKey] = messageId;
    save();
  }
  update({ sessionUpdate: "state_update", state: "running" });
  const priorTurns = state.history.filter(
    (entry) => entry.sessionId === sessionId && entry.update.sessionUpdate === "user_message_chunk",
  ).length;
  if (priorTurns > 0) {
    update({
      sessionUpdate: "cursor_update",
      cursorId: `before:${messageId}`,
      capabilities: { fork: {} },
      anchor: { type: "user_message", messageId, position: "before" },
    });
  }
  update({ sessionUpdate: "user_message_chunk", messageId, content: { type: "text", text: message } });

  if (message === "crash") {
    // The message was inserted, then the process dies before responding.
    // The short delay lets the updates reach the client before the pipe closes.
    save();
    await new Promise((resolve) => setTimeout(resolve, 50));
    process.exit(5);
  }

  if (message.startsWith("permission")) {
    const response = await ctx.client.request(acp.methods.client.session.requestPermission, {
      sessionId,
      title: "Run command?",
      description: "May I run `ls`?",
      subject: { type: "tool_call", toolCall: { toolCallId: "c1", title: "ls", kind: "execute", rawInput: { command: "ls", cwd: "/tmp" } } },
      options: [
        { optionId: "allow", name: "Yes, proceed", kind: "allow_once" },
        { optionId: "reject", name: "No", kind: "reject_once" },
      ],
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `permission:${response.outcome.outcome}:${response.outcome.optionId ?? ""}` } });
  } else if (message.startsWith("form")) {
    const response = await ctx.client.request(acp.methods.client.elicitation.create, {
      sessionId,
      mode: "form",
      message: "Which environment?",
      requestedSchema: { type: "object", properties: { env: { type: "string", title: "Environment", anyOf: [{ const: "staging", title: "Staging" }, { const: "prod", title: "Production" }] } }, required: ["env"] },
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `form:${response.action}:${JSON.stringify(response.content ?? {})}` } });
  } else if (message.startsWith("count")) {
    running = true;
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "1 2 3" } });
    return { messageId };
  } else if (message.startsWith("spawn")) {
    const childId = "child-1";
    const slow = message === "spawn-slow";
    // Announce the child on the parent, then report its work on the child session.
    update({ sessionUpdate: "subagent_update", sessionId: childId, title: "Researcher", description: "Investigates things.", capabilities: { cancel: {} }, state: { state: "running" } });
    update({ sessionUpdate: "subagent_update", sessionId: childId, title: "Researcher (patched)" });
    send(ctx.client, childId, { sessionUpdate: "state_update", state: "running" });
    send(ctx.client, childId, { sessionUpdate: "tool_call_update", toolCallId: "ct1", title: "Search docs", kind: "search", status: "in_progress" });
    send(ctx.client, childId, { sessionUpdate: "agent_message_chunk", messageId: "cm1", content: { type: "text", text: "child working" } });
    if (!slow) {
      send(ctx.client, childId, { sessionUpdate: "tool_call_update", toolCallId: "ct1", status: "completed" });
      update({ sessionUpdate: "subagent_update", sessionId: childId, state: { state: "idle", stopReason: "end_turn" } });
      send(ctx.client, childId, { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    }
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "spawned" } });
  } else if (skillNames.length > 0) {
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `skills:${skillNames.join(",")}` } });
  } else if (message === "commands") {
    update({
      sessionUpdate: "available_commands_update",
      availableCommands: [
        { type: "command", name: "test", description: "Run the test suite" },
        { type: "command", name: "status", description: "Show session status" },
      ],
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "commands updated" } });
  } else if (message.startsWith("call ")) {
    const [, toolName, ...rest] = message.split(/\s+/);
    const serverId = sessionServerId;
    update({ sessionUpdate: "tool_call_update", toolCallId: "c9", title: `${serverId}: ${toolName}`, kind: "execute", status: "in_progress" });
    const outcome = await ctx.client.request("mcp/message", {
      serverId,
      requestId: `r-${Date.now()}`,
      sessionId,
      toolCallId: "c9",
      method: "tools/call",
      params: { name: toolName, arguments: { message: rest.join(" ") }, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } },
    });
    update({ sessionUpdate: "tool_call_update", toolCallId: "c9", status: "completed" });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `tools=${sessionTools.join(",")}; result=${outcome.result?.content?.[0]?.text ?? JSON.stringify(outcome).slice(0, 120)}` } });
  } else {
    update({ sessionUpdate: "tool_call_update", toolCallId: "c1", title: "echo hi", kind: "execute", status: "in_progress" });
    update({ sessionUpdate: "tool_call_content_chunk", toolCallId: "c1", content: { type: "text", text: "hi" } });
    update({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "OK" } });
  }

  running = false;
  update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
  return { messageId };
});

app.onRequest("_session/steering", (params) => params, async (ctx) => {
  const { sessionId, prompt } = ctx.params;
  const update = (value) => send(ctx.client, sessionId, value);
  if (running) {
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: " steered" } });
    running = false;
    update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    return { outcome: "injected" };
  }
  update({ sessionUpdate: "agent_message_chunk", messageId: "a2", content: { type: "text", text: text(prompt) } });
  return { outcome: "startedNewTurn" };
});

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
