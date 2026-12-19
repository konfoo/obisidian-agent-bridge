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
const supportsOptions = !args.has("--no-options");
const supportsAdditionalDirectories = !args.has("--no-additional-directories");
const supportsSystemPrompt = !args.has("--no-system-prompt");
const earlyConfigUpdate = args.has("--early-config");
const forgetSessions = args.has("--no-session") || args.has("--forget");
const statePath = process.env.FAKE_AGENT_STATE;
const log = args.has("--log") ? (line) => process.stderr.write(`${line}\n`) : () => {};
const commands = [
  { type: "command", name: "web", description: "Search the web", input: { type: "text", hint: "query" } },
  { type: "command", name: "plan", description: "Create an implementation plan" },
  { type: "skill", name: "review", description: "Review changes", path: "/tmp/review" },
];

// Used to exercise the plain-text to Markdown re-render height change.
const markdownReply = [
  "## Report",
  "",
  "| Item | Value |",
  "| --- | --- |",
  ...Array.from({ length: 20 }, (_, index) => `| Row ${index + 1} | ${"x".repeat(10)} |`),
  "",
  "```js",
  ...Array.from({ length: 25 }, (_, index) => `const line${index + 1} = ${index + 1};`),
  "```",
].join("\n");

// A test can make every new process fail immediately by creating this file.
if (process.env.FAKE_AGENT_CRASH_FILE && existsSync(process.env.FAKE_AGENT_CRASH_FILE)) process.exit(6);

const emptyState = () => ({ sessions: [], history: [], prompts: {}, titles: {}, sessionCwds: {}, configs: {}, cancelRequests: [], nextSession: 1, nextMessage: 1 });
let state = emptyState();
if (statePath && existsSync(statePath) && !forgetSessions) {
  try {
    state = { ...emptyState(), ...JSON.parse(readFileSync(statePath, "utf8")) };
  } catch {
    state = emptyState();
  }
}
state.cancelRequests ??= [];
const save = () => {
  if (statePath && !forgetSessions) writeFileSync(statePath, JSON.stringify(state));
};

const defaultConfigValues = () => ({
  mode: "agent",
  collaboration_mode: "default",
  model: "model-1",
  reasoning_effort: "medium",
  "fast-mode": false,
});
const configValues = (sessionId) => (state.configs[sessionId] ??= defaultConfigValues());
const configValuesIn = (options) =>
  options.flatMap((choice) => (Array.isArray(choice.options) ? choice.options : [choice]));
const configOptionsFor = (sessionId) => {
  const values = configValues(sessionId);
  return [
    {
      configId: "mode",
      name: "Mode",
      description: "Approval and sandboxing preset for the session",
      category: "mode",
      type: "select",
      currentValue: values.mode,
      options: [
        { value: "read-only", name: "Read only" },
        { value: "agent", name: "Auto review" },
        { value: "agent-full-access", name: "Full access" },
      ],
    },
    {
      configId: "collaboration_mode",
      name: "Collaboration mode",
      category: "collaboration_mode",
      type: "select",
      currentValue: values.collaboration_mode,
      options: [
        { value: "default", name: "Default" },
        { value: "plan", name: "Plan", description: "Plan before making changes" },
      ],
    },
    {
      configId: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: values.model,
      options: [
        { groupId: "standard", name: "Standard", options: [{ value: "model-1", name: "Model 1" }] },
        { groupId: "powerful", name: "Powerful", options: [{ value: "model-2", name: "Model 2" }] },
      ],
    },
    {
      configId: "reasoning_effort",
      name: "Reasoning effort",
      category: "thought_level",
      type: "select",
      currentValue: values.reasoning_effort,
      options: values.model === "model-2"
        ? [{ value: "low", name: "Low" }, { value: "high", name: "High" }]
        : [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }],
    },
    {
      configId: "fast-mode",
      name: "Fast mode",
      category: "speed",
      type: "boolean",
      currentValue: values["fast-mode"],
    },
  ];
};
const applyInitialConfigOptions = (sessionId, entries) => {
  if (!Array.isArray(entries)) return;
  const values = configValues(sessionId);
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || typeof entry.configId !== "string") continue;
    if (!(entry.configId in values)) continue;
    if (typeof entry.value !== typeof values[entry.configId]) continue;
    values[entry.configId] = entry.value;
  }
};

const app = acp.agent({ name: "fake-agent" });
let running = false;
let currentSession;
let backgroundSnapshot;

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
  capabilities: {
    session: {
      prompt: { embeddedContext: {}, image: {}, skill: { inline: {} } },
      ...(supportsOptions ? { options: {} } : {}),
      ...(supportsAdditionalDirectories ? { additionalDirectories: {} } : {}),
      ...(supportsSystemPrompt ? { systemPrompt: {} } : {}),
      delete: {},
      fork: {},
    },
  },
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
  backgroundSnapshot = undefined;
  state.configs[sessionId] = defaultConfigValues();
  applyInitialConfigOptions(sessionId, ctx.params.configOptions);
  save();
  if (earlyConfigUpdate) {
    await ctx.client.notify(acp.methods.client.session.update, {
      sessionId,
      update: { sessionUpdate: "config_option_update", configOptions: configOptionsFor(sessionId) },
    });
  }
  return { sessionId, configOptions: configOptionsFor(sessionId), availableCommands: commands };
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
  state.configs[forkedId] = { ...configValues(sessionId) };
  state.titles[forkedId] = `${state.titles[sessionId] ?? "Session"} (fork)`;
  // Cursor announcements belong to the turns they precede; a fork recomputes them.
  for (const entry of copied.filter((entry) => entry.update.sessionUpdate !== "cursor_update")) {
    state.history.push({ ...entry, sessionId: forkedId });
  }
  save();
  return { sessionId: forkedId, configOptions: configOptionsFor(forkedId), availableCommands: commands };
});

app.onRequest(acp.methods.agent.session.resume, async (ctx) => {
  const { sessionId, replayFrom } = ctx.params;
  if (!state.sessions.includes(sessionId)) {
    throw new acp.RequestError(-32002, "Session not found", { sessionId });
  }
  currentSession = sessionId;
  applyInitialConfigOptions(sessionId, ctx.params.configOptions);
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
  return { configOptions: configOptionsFor(sessionId), availableCommands: commands };
});

app.onRequest(acp.methods.agent.session.setConfigOption, (ctx) => {
  const { sessionId, configId, type, value } = ctx.params;
  if (!state.sessions.includes(sessionId)) {
    throw new acp.RequestError(-32002, "Session not found", { sessionId });
  }
  const values = configValues(sessionId);
  if (!(configId in values)) {
    throw new acp.RequestError(-32602, "Unknown config option", { configId });
  }
  const expected = typeof values[configId] === "boolean" ? "boolean" : "id";
  if (type !== expected || typeof value !== typeof values[configId]) {
    throw new acp.RequestError(-32602, "Invalid config option value", { configId });
  }
  const option = configOptionsFor(sessionId).find((candidate) => candidate.configId === configId);
  if (option?.type === "select" && !configValuesIn(option.options).some((candidate) => candidate.value === value)) {
    throw new acp.RequestError(-32602, "Unknown config option value", { configId });
  }
  values[configId] = value;
  if (configId === "model" && value === "model-2" && values.reasoning_effort === "medium") {
    values.reasoning_effort = "high";
  }
  save();
  return { configOptions: configOptionsFor(sessionId) };
});

app.onNotification(acp.methods.agent.session.cancel, (ctx) => {
  const sessionId = ctx.params.sessionId;
  state.cancelRequests.push({ method: "session/cancel", sessionId });
  save();
  // Background subagent cancellation is accepted without an automatic confirmation.
  if (sessionId.startsWith("bg-sub")) return;
  running = false;
  send(ctx.client, sessionId, { sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
});

app.onRequest(acp.methods.agent.terminal.cancel, (ctx) => {
  const { sessionId, terminalId } = ctx.params;
  state.cancelRequests.push({ method: "terminal/cancel", sessionId, terminalId });
  save();
  if (terminalId === "bg-term-fail") {
    throw new acp.RequestError(-32602, "Terminal cannot be cancelled", { terminalId });
  }
  return {};
});

app.onRequest(acp.methods.agent.toolCall.cancel, (ctx) => {
  const { sessionId, toolCallId } = ctx.params;
  state.cancelRequests.push({ method: "tool_call/cancel", sessionId, toolCallId });
  save();
  if (toolCallId === "bg-tool-fail") {
    throw new acp.RequestError(-32602, "Tool call cannot be cancelled", { toolCallId });
  }
  return {};
});

app.onRequest(acp.methods.agent.session.close, () => ({}));

app.onRequest(acp.methods.agent.session.prompt, async (ctx) => {
  const { sessionId, prompt, idempotencyKey } = ctx.params;
  const message = text(prompt);
  const skillNames = (prompt ?? []).flatMap((block) => block.type === "skill" && typeof block.name === "string" ? [block.name] : []);
  const resourceCount = (prompt ?? []).filter((block) => block.type === "resource").length;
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
  update({ sessionUpdate: "state_update", state: "running", ...(backgroundSnapshot !== undefined ? { background: backgroundSnapshot } : {}) });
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

  if (message.startsWith("permission-no-allow")) {
    const response = await ctx.client.request(acp.methods.client.session.requestPermission, {
      sessionId,
      title: "Run command?",
      description: "May I run `ls`?",
      subject: { type: "tool_call", toolCall: { toolCallId: "c1", title: "ls", kind: "execute", rawInput: { command: "ls", cwd: "/tmp" } } },
      options: [
        { optionId: "reject", name: "No", kind: "reject_once" },
      ],
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `permission-no-allow:${response.outcome.outcome}:${response.outcome.optionId ?? ""}` } });
  } else if (message.startsWith("permission-always-only")) {
    const response = await ctx.client.request(acp.methods.client.session.requestPermission, {
      sessionId,
      title: "Run command?",
      description: "May I run `ls`?",
      subject: { type: "tool_call", toolCall: { toolCallId: "c1", title: "ls", kind: "execute", rawInput: { command: "ls", cwd: "/tmp" } } },
      options: [
        { optionId: "allow-always", name: "Always allow", kind: "allow_always" },
        { optionId: "reject", name: "No", kind: "reject_once" },
      ],
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `permission-always-only:${response.outcome.outcome}:${response.outcome.optionId ?? ""}` } });
  } else if (message.startsWith("permission")) {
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
  } else if (message.startsWith("form-multi")) {
    const ask = (label) => ctx.client.request(acp.methods.client.elicitation.create, {
      sessionId,
      mode: "form",
      message: label,
      requestedSchema: { type: "object", properties: { env: { type: "string", title: "Environment" } }, required: ["env"] },
    });
    await Promise.all([ask("First question"), ask("Second question")]);
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "form-multi:done" } });
  } else if (message.startsWith("form-long")) {
    const properties = {};
    for (let i = 1; i <= 30; i += 1) {
      properties[`field${i}`] = { type: "string", title: `Field ${i}` };
    }
    const response = await ctx.client.request(acp.methods.client.elicitation.create, {
      sessionId,
      mode: "form",
      message: "Long form",
      requestedSchema: { type: "object", properties, required: ["field1"] },
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `form-long:${response.action}` } });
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
  } else if (message.startsWith("markdown-anchor")) {
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: markdownReply } });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a2", content: { type: "text", text: "Done." } });
    update({
      sessionUpdate: "agent_message_chunk",
      messageId: "a3",
      content: { type: "text", text: Array.from({ length: 80 }, (_, index) => `Tail line ${index + 1}`).join("\n\n") },
    });
    if (message === "markdown-anchor-slow") await new Promise((resolve) => setTimeout(resolve, 1500));
  } else if (message === "markdown" || message === "markdown-slow") {
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: markdownReply } });
    if (message === "markdown-slow") await new Promise((resolve) => setTimeout(resolve, 1500));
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
  } else if (message === "config-update") {
    const values = configValues(sessionId);
    values.collaboration_mode = values.collaboration_mode === "plan" ? "default" : "plan";
    save();
    update({ sessionUpdate: "config_option_update", configOptions: configOptionsFor(sessionId) });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `collaboration=${values.collaboration_mode}` } });
  } else if (message.startsWith("background")) {
    const full = [
      { type: "terminal", terminalId: "bg-term-1" },
      { type: "tool_call", toolCallId: "bg-tool-1" },
      { type: "subagent", sessionId: "bg-sub-1" },
    ];
    if (message === "background") {
      update({ sessionUpdate: "tool_call_update", toolCallId: "bg-tool-1", title: "Index notes", kind: "search", status: "in_progress", capabilities: { cancel: {} } });
      update({ sessionUpdate: "terminal_update", terminalId: "bg-term-1", command: "npm run watch", cwd: "/workspace/demo", capabilities: { cancel: {} } });
      update({ sessionUpdate: "subagent_update", sessionId: "bg-sub-1", title: "Research agent", description: "Watches notes.", capabilities: { cancel: {} }, state: { state: "running" } });
      backgroundSnapshot = full;
      update({ sessionUpdate: "state_update", state: "running", background: backgroundSnapshot });
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background started" } });
      setTimeout(() => {
        void send(ctx.client, sessionId, { sessionUpdate: "tool_call_update", toolCallId: "bg-tool-1", title: "Index notes (updated)" });
      }, 80);
    } else if (message === "background-update") {
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background ongoing" } });
    } else if (message === "background-shrink") {
      backgroundSnapshot = full.slice(1);
      update({ sessionUpdate: "state_update", state: "running", background: backgroundSnapshot });
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background updated" } });
    } else if (message === "background-omit" || message === "background-null") {
      backgroundSnapshot = undefined;
      update({ sessionUpdate: "state_update", state: "running", ...(message === "background-null" ? { background: null } : {}) });
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background hidden" } });
    } else if (message === "background-empty") {
      backgroundSnapshot = [];
      update({ sessionUpdate: "state_update", state: "running", background: [] });
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background cleared" } });
    } else if (message === "background-fail") {
      backgroundSnapshot = [
        { type: "terminal", terminalId: "bg-term-fail" },
        { type: "tool_call", toolCallId: "bg-tool-fail" },
      ];
      update({ sessionUpdate: "terminal_update", terminalId: "bg-term-fail", command: "Fail terminal", capabilities: { cancel: {} } });
      update({ sessionUpdate: "tool_call_update", toolCallId: "bg-tool-fail", title: "Fail tool", status: "in_progress", capabilities: { cancel: {} } });
      update({ sessionUpdate: "state_update", state: "running", background: backgroundSnapshot });
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background fail ready" } });
    } else if (message.startsWith("background-capabilities-")) {
      const step = message.slice("background-capabilities-".length);
      backgroundSnapshot = [
        { type: "terminal", terminalId: "bg-term-cap" },
        { type: "tool_call", toolCallId: "bg-tool-cap" },
        { type: "subagent", sessionId: "bg-sub-cap" },
      ];
      if (step === "init" || step === "restore") {
        update({ sessionUpdate: "terminal_update", terminalId: "bg-term-cap", command: "Capable terminal", capabilities: { cancel: {} } });
        update({ sessionUpdate: "tool_call_update", toolCallId: "bg-tool-cap", title: "Capable tool", status: "in_progress", capabilities: { cancel: {} } });
        update({ sessionUpdate: "subagent_update", sessionId: "bg-sub-cap", title: "Capable subagent", capabilities: { cancel: {} }, state: { state: "running" } });
      } else if (step === "omit") {
        update({ sessionUpdate: "terminal_update", terminalId: "bg-term-cap" });
        update({ sessionUpdate: "tool_call_update", toolCallId: "bg-tool-cap" });
        update({ sessionUpdate: "subagent_update", sessionId: "bg-sub-cap" });
      } else if (step === "null") {
        update({ sessionUpdate: "terminal_update", terminalId: "bg-term-cap", capabilities: null });
        update({ sessionUpdate: "tool_call_update", toolCallId: "bg-tool-cap", capabilities: null });
        update({ sessionUpdate: "subagent_update", sessionId: "bg-sub-cap", capabilities: null });
      } else if (step === "replace") {
        update({ sessionUpdate: "terminal_update", terminalId: "bg-term-cap", capabilities: { cancel: null } });
        update({ sessionUpdate: "tool_call_update", toolCallId: "bg-tool-cap", capabilities: {} });
        update({ sessionUpdate: "subagent_update", sessionId: "bg-sub-cap", capabilities: { cancel: null } });
      }
      update({ sessionUpdate: "state_update", state: "running", background: backgroundSnapshot });
      update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `capabilities ${step}` } });
    }
  } else if (message.startsWith("probe-resources")) {
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: `resources:${resourceCount};text:${message}` } });
  } else if (message === "probe-background-only") {
    update({ sessionUpdate: "tool_call_update", toolCallId: "bg-task-tool", title: "Background index", kind: "search", status: "in_progress" });
    backgroundSnapshot = [{ type: "tool_call", toolCallId: "bg-task-tool" }];
    update({ sessionUpdate: "state_update", state: "running", background: backgroundSnapshot });
    await new Promise((resolve) => setTimeout(resolve, 80));
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "background task done" } });
  } else if (message === "probe-background-mixed") {
    update({ sessionUpdate: "tool_call_update", toolCallId: "fg-task-tool", title: "Foreground tool", kind: "edit", status: "in_progress" });
    await new Promise((resolve) => setTimeout(resolve, 40));
    update({ sessionUpdate: "tool_call_update", toolCallId: "bg-task-tool2", title: "Background tool", kind: "search", status: "in_progress" });
    backgroundSnapshot = [{ type: "tool_call", toolCallId: "bg-task-tool2" }];
    update({ sessionUpdate: "state_update", state: "running", background: backgroundSnapshot });
    await new Promise((resolve) => setTimeout(resolve, 80));
    update({ sessionUpdate: "tool_call_update", toolCallId: "fg-task-tool", status: "completed" });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "mixed task done" } });
  } else if (message === "probe-plan") {
    update({
      sessionUpdate: "plan_update",
      plan: {
        type: "items",
        planId: "probe-plan",
        entries: [
          { content: "First step", priority: "high", status: "in_progress" },
          { content: "Second step", priority: "medium", status: "pending" },
        ],
      },
    });
    update({ sessionUpdate: "tool_call_update", toolCallId: "probe-tool", title: "probe tool", kind: "other", status: "in_progress" });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "probe-plan:done" } });
  } else if (message === "probe-agent-error") {
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "probe-agent-error:before" } });
    running = false;
    update({
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "error",
      error: { message: "probe agent error" },
    });
    return { messageId };
  } else {
    update({ sessionUpdate: "tool_call_update", toolCallId: "c1", title: "echo hi", kind: "execute", status: "in_progress" });
    update({
      sessionUpdate: "tool_call_content_chunk",
      toolCallId: "c1",
      content: { type: "content", content: { type: "text", text: "hi" } },
    });
    update({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "OK" } });
  }

  running = false;
  update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn", ...(backgroundSnapshot !== undefined ? { background: backgroundSnapshot } : {}) });
  return { messageId };
});

app.onRequest("_session/steering", (params) => params, async (ctx) => {
  const { sessionId, prompt } = ctx.params;
  const update = (value) => send(ctx.client, sessionId, value);
  if (running) {
    const steerText = text(prompt);
    update({
      sessionUpdate: "user_message_chunk",
      messageId: `steer-${Date.now()}`,
      content: { type: "text", text: steerText },
    });
    update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: " steered" } });
    running = false;
    update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    return { outcome: "injected" };
  }
  update({ sessionUpdate: "agent_message_chunk", messageId: "a2", content: { type: "text", text: text(prompt) } });
  return { outcome: "startedNewTurn" };
});

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
