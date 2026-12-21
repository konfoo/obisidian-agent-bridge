// Deterministic ACP v2 agent for activity-grouping acceptance checks and
// Before/After visual capture. It uses only generic, non-personal content.
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";

const scale = Number(process.env.ACTIVITY_SCENARIO_SCALE ?? "1");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms * scale)));
const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
const app = acp.agent({ name: "activity-scenario-agent" });
let currentSession = "activity-session";
let nextMessage = 1;
let promptRound = 0;

app.onRequest(acp.methods.agent.initialize, () => ({
  protocolVersion: acp.PROTOCOL_VERSION,
  capabilities: {
    session: {
      prompt: { embeddedContext: {}, image: {} },
      options: {},
      additionalDirectories: {},
      systemPrompt: {},
      delete: {},
      fork: {},
    },
  },
  info: { name: "activity-scenario-agent", version: "1.0.0" },
}));

app.onRequest(acp.methods.agent.auth.status, (ctx) => {
  ctx.client.notify(acp.methods.client.auth.statusUpdate, { state: "authenticated", accounts: [] });
  return { state: "unknown", accounts: [] };
});

app.onRequest(acp.methods.agent.session.new, () => ({
  sessionId: currentSession,
  configOptions: [],
  availableCommands: [],
}));

app.onRequest(acp.methods.agent.session.resume, () => ({
  configOptions: [],
  availableCommands: [],
}));

app.onRequest(acp.methods.agent.session.close, () => ({}));
app.onNotification(acp.methods.agent.session.cancel, () => {});

function diffItem(id, operation, path, patch, oldPath) {
  return {
    type: "diff",
    changes: [{
      operation,
      path,
      ...(oldPath ? { oldPath } : {}),
    }],
    patch: { format: "diff", text: patch },
  };
}

app.onRequest(acp.methods.agent.session.prompt, async (ctx) => {
  const { sessionId, prompt } = ctx.params;
  const round = ++promptRound;
  const prefix = round === 1 ? "" : `${round}-`;
  const messageId = `u${nextMessage++}`;
  const replyId = `a${nextMessage++}`;
  const update = (value) => ctx.client.notify(acp.methods.client.session.update, { sessionId, update: value });
  const promptText = (prompt ?? []).map((block) => block.text ?? "").join("");

  await update({ sessionUpdate: "state_update", state: "running" });
  await update({
    sessionUpdate: "user_message_chunk",
    messageId,
    content: { type: "text", text: promptText || "Prepare release notes and verify the notes." },
  });

  // Two consecutive thoughts: one nested reasoning disclosure in the group.
  await update({
    sessionUpdate: "agent_thought_chunk",
    messageId: `${prefix}thought-1`,
    content: { type: "text", text: "I should inspect the release notes first." },
  });
  await delay(250);
  await update({
    sessionUpdate: "agent_thought_chunk",
    messageId: `${prefix}thought-2`,
    content: { type: "text", text: " Verification needs one small edit." },
  });
  await delay(300);

  // Command with terminal content and streamed output.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-command-1`,
    title: "Run release checks",
    kind: "execute",
    status: "in_progress",
    content: [{ type: "terminal", terminalId: `${prefix}activity-term-1` }],
  });
  await update({
    sessionUpdate: "terminal_update",
    terminalId: `${prefix}activity-term-1`,
    command: "npm test -- release-notes",
    cwd: "/workspace/demo",
  });
  await update({
    sessionUpdate: "terminal_output_chunk",
    terminalId: `${prefix}activity-term-1`,
    data: b64("PASS release-notes\n"),
  });
  await delay(300);
  await update({
    sessionUpdate: "terminal_output_chunk",
    terminalId: `${prefix}activity-term-1`,
    data: b64("3 checks passed\n"),
  });
  await delay(300);

  // Adjacent file changes: the same file twice, another file, then a pathless call.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-edit-1`,
    title: "Update release note",
    kind: "edit",
    status: "in_progress",
  });
  await update({
    sessionUpdate: "tool_call_content_chunk",
    toolCallId: `${prefix}activity-edit-1`,
    content: diffItem(`${prefix}activity-edit-1`, "modify", "Notes/Release.md", [
      "@@ -1,2 +1,3 @@",
      " Release notes",
      "+Status: ready",
      " Owner: docs",
    ].join("\n")),
  });
  await delay(250);
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-edit-2`,
    title: "Refine release note",
    kind: "edit",
    status: "in_progress",
    content: [diffItem(`${prefix}activity-edit-2`, "modify", "Notes/Release.md", [
      "@@ -3,2 +3,2 @@",
      "-Owner: docs",
      "+Owner: release team",
    ].join("\n"))],
  });
  await delay(250);
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-edit-3`,
    title: "Update summary",
    kind: "modify",
    status: "in_progress",
    content: [diffItem(`${prefix}activity-edit-3`, "modify", "Notes/Summary.md", [
      "@@ -1,1 +1,2 @@",
      " Summary",
      "+Release ready",
    ].join("\n"))],
  });
  await delay(250);
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-edit-4`,
    title: "Format snippets",
    kind: "edit",
    status: "in_progress",
  });
  await delay(220);
  for (const id of [`${prefix}activity-edit-1`, `${prefix}activity-edit-2`, `${prefix}activity-edit-3`, `${prefix}activity-edit-4`]) {
    await update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
  }
  await update({ sessionUpdate: "terminal_update", terminalId: `${prefix}activity-term-1`, exitStatus: { exitCode: 0 } });
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-command-1`, status: "completed" });
  await delay(200);

  // Explicit web search identifier.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-web-1`,
    title: "Search release checklist",
    kind: "web_search",
    status: "in_progress",
  });
  await delay(180);
  await update({
    sessionUpdate: "tool_call_content_chunk",
    toolCallId: `${prefix}activity-web-1`,
    content: { type: "content", content: { type: "text", text: "Found 2 checklist references." } },
  });
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-web-1`, status: "completed" });
  await delay(180);

  // Explicit skill-load identifier.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-skill-1`,
    title: "$release-notes",
    kind: "skill_load",
    status: "in_progress",
  });
  await delay(180);
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-skill-1`, status: "completed" });
  await delay(180);

  // Generic search is a tool, not an explicit web search.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-tool-1`,
    title: "Find related notes",
    kind: "search",
    status: "in_progress",
  });
  await delay(160);
  await update({
    sessionUpdate: "tool_call_content_chunk",
    toolCallId: `${prefix}activity-tool-1`,
    content: { type: "content", content: { type: "text", text: "Matched 4 notes." } },
  });
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-tool-1`, status: "completed" });
  await delay(160);

  // Unclassified vendor-facing tool remains a tool.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-tool-2`,
    title: "Render preview",
    kind: "custom_preview",
    status: "in_progress",
  });
  await delay(180);
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-tool-2`, status: "completed" });
  await delay(160);

  // Failed command remains in the command count and adds one failed count.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-command-2`,
    title: "Run linter",
    kind: "execute",
    status: "in_progress",
    content: [{ type: "terminal", terminalId: `${prefix}activity-term-2` }],
  });
  await update({
    sessionUpdate: "terminal_update",
    terminalId: `${prefix}activity-term-2`,
    command: "npm run lint",
    cwd: "/workspace/demo",
  });
  await update({
    sessionUpdate: "terminal_output_chunk",
    terminalId: `${prefix}activity-term-2`,
    data: b64("lint: one line is too long\n"),
  });
  await delay(220);
  await update({
    sessionUpdate: "terminal_update",
    terminalId: `${prefix}activity-term-2`,
    exitStatus: { exitCode: 1 },
  });
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-command-2`, status: "failed" });
  await delay(180);

  // Cancelled file change remains counted but is not a failure.
  await update({
    sessionUpdate: "tool_call_update",
    toolCallId: `${prefix}activity-delete-1`,
    title: "Remove draft",
    kind: "delete",
    status: "in_progress",
    content: [diffItem(`${prefix}activity-delete-1`, "delete", "Drafts/Old.md", "")],
  });
  await delay(180);
  await update({ sessionUpdate: "tool_call_update", toolCallId: `${prefix}activity-delete-1`, status: "cancelled" });
  await delay(220);

  // A later thought after tools stays a separate nested reasoning row.
  await update({
    sessionUpdate: "agent_thought_chunk",
    messageId: `${prefix}thought-3`,
    content: { type: "text", text: "I have the verification results." },
  });
  await delay(280);

  // Visible agent text ends the first activity group.
  await update({
    sessionUpdate: "agent_message_chunk",
    messageId: replyId,
    content: { type: "text", text: "I reviewed the notes and prepared the release update." },
  });
  await delay(300);

  // Thought-only run after visible text: one reasoning disclosure with no outer group.
  await update({
    sessionUpdate: "agent_thought_chunk",
    messageId: `${prefix}thought-4`,
    content: { type: "text", text: "A short summary will make the next step clear." },
  });
  await delay(170);
  await update({
    sessionUpdate: "agent_thought_chunk",
    messageId: `${prefix}thought-5`,
    content: { type: "text", text: " No further tool changes are needed." },
  });
  await delay(170);
  await update({
    sessionUpdate: "agent_thought_chunk",
    messageId: `${prefix}thought-6`,
    content: { type: "text", text: " I can finish with the checklist." },
  });
  await delay(300);

  await update({
    sessionUpdate: "agent_message_chunk",
    messageId: "final-review",
    content: { type: "text", text: "Done. The release notes are ready for review." },
  });
  await delay(220);
  await update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
  return { messageId };
});

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
