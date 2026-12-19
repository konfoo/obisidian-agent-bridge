import { afterEach, describe, expect, it } from "vitest";
import { applySessionUpdate } from "../src/session/reducer";
import {
  createSessionState,
  entityKey,
  type BackgroundItem,
  type SessionState,
} from "../src/session/state";
import { setLanguage } from "../src/i18n";
import { backgroundWorkRows } from "../src/ui/background-presentation";
import type { SubagentView } from "../src/chat/controller";

afterEach(() => setLanguage("en"));

const chunk = (sessionUpdate: string, rest: Record<string, unknown>) => ({ sessionUpdate, ...rest });

function subagent(overrides: Partial<SubagentView> = {}): SubagentView {
  return {
    sessionId: "sub-1",
    title: "Research agent",
    canCancel: false,
    foreground: "running",
    session: createSessionState("sub-1"),
    ...overrides,
  };
}

describe("background work presentation", () => {
  it("lists a known background terminal by command and running status", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("terminal_update", {
      terminalId: "t1",
      command: "npm run watch",
      cwd: "/workspace/demo",
    }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "running",
      background: [{ type: "terminal", terminalId: "t1" }],
    }));

    const rows = backgroundWorkRows(session, []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "terminal",
      kind: "Terminal",
      label: "npm run watch",
      status: "Running",
    });
  });

  it("lists a known background tool call by title and localized tool status", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("tool_call_update", {
      toolCallId: "c1",
      title: "Index notes",
      kind: "search",
      status: "in_progress",
    }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "idle",
      background: [{ type: "tool_call", toolCallId: "c1" }],
    }));

    const rows = backgroundWorkRows(session, []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "tool_call",
      kind: "Tool call",
      label: "Index notes",
      status: "Running",
    });
  });

  it("lists a known background subagent with title, status, and current activity", () => {
    const session = createSessionState("s1");
    const view = subagent({ foreground: "requires_action", currentActivity: "Search docs" });
    session.background = [{ type: "subagent", sessionId: "sub-1" }];

    const rows = backgroundWorkRows(session, [view]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "subagent",
      kind: "Subagent",
      label: "Research agent",
      status: "Waiting for input",
      activity: "Search docs",
    });
  });

  it("keeps rows usable with id fallbacks when referenced state is missing", () => {
    const session = createSessionState("s1");
    session.background = [
      { type: "terminal", terminalId: "missing-term" },
      { type: "tool_call", toolCallId: "missing-tool" },
      { type: "subagent", sessionId: "missing-sub" },
    ];

    const rows = backgroundWorkRows(session, []);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ type: "terminal", label: "missing-term", status: "Running" });
    expect(rows[1]).toMatchObject({ type: "tool_call", label: "missing-tool", status: "Pending" });
    expect(rows[2]).toMatchObject({ type: "subagent", label: "missing-sub", status: "Unknown state" });
  });

  it("shows unknown item types generically without exposing raw payload fields", () => {
    const session = createSessionState("s1");
    session.background = [
      { type: "_custom", payload: { secret: "raw-json" }, _meta: { token: "hidden-token" } },
      { type: "" },
      { payload: "not-a-type" } as unknown as BackgroundItem,
    ];

    const rows = backgroundWorkRows(session, []);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ type: "unknown", kind: "Other work", label: "_custom" });
    expect(rows[0]?.status).toBeUndefined();
    expect(rows[1]).toMatchObject({ type: "unknown", kind: "Other work", label: "Unknown work item" });
    expect(rows[2]).toMatchObject({ type: "unknown", kind: "Other work", label: "Unknown work item" });
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain("raw-json");
    expect(serialized).not.toContain("hidden-token");
    expect(serialized).not.toContain("payload");
  });

  it("filters entries whose final outcome is already confirmed", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-done", command: "old", exitStatus: { exitCode: 0 } }));
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-live", command: "watch" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-done", title: "Done", status: "completed" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-failed", title: "Failed", status: "failed" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-cancelled", title: "Cancelled", status: "cancelled" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-live", title: "Watching", status: "paused" }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "idle",
      background: [
        { type: "terminal", terminalId: "t-done" },
        { type: "terminal", terminalId: "t-live" },
        { type: "tool_call", toolCallId: "c-done" },
        { type: "tool_call", toolCallId: "c-failed" },
        { type: "tool_call", toolCallId: "c-cancelled" },
        { type: "tool_call", toolCallId: "c-live" },
      ],
    }));

    const rows = backgroundWorkRows(session, []);
    expect(rows.map((row) => `${row.type}:${row.label}`)).toEqual([
      "terminal:watch",
      "tool_call:Watching",
    ]);
    expect(rows[1]?.status).toBe("Paused");
  });

  it("keeps a background-listed idle subagent because nested background work can remain", () => {
    const session = createSessionState("s1");
    const view = subagent({ foreground: "idle", stopReason: "end_turn" });
    session.background = [
      { type: "subagent", sessionId: "sub-1" },
      { type: "subagent", sessionId: "sub-1" },
    ];

    const rows = backgroundWorkRows(session, [view]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ label: "Research agent", status: "Completed" });
  });

  it("hides the section by returning no rows when background work is empty or unreported", () => {
    const session = createSessionState("s1");
    expect(backgroundWorkRows(session, [])).toEqual([]);
    expect(backgroundWorkRows(undefined, [])).toEqual([]);
    session.background = [];
    expect(backgroundWorkRows(session, [])).toEqual([]);
  });

  it("updates and hides rows as snapshots change without touching the timeline or subagent views", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c1", title: "Index notes", status: "in_progress" }));
    session = applySessionUpdate(session, chunk("agent_message_chunk", { messageId: "a1", content: { type: "text", text: "hello" } }));
    const view = subagent();
    const views = [view];
    const beforeEntities = session.entities.map((entity) => ({ key: entityKey(entity), rev: entity.rev }));

    session = applySessionUpdate(session, chunk("state_update", {
      state: "running",
      background: [
        { type: "tool_call", toolCallId: "c1" },
        { type: "subagent", sessionId: "sub-1" },
      ],
    }));
    expect(backgroundWorkRows(session, views).map((row) => row.type)).toEqual(["tool_call", "subagent"]);
    expect(session.entities.map((entity) => ({ key: entityKey(entity), rev: entity.rev }))).toEqual(beforeEntities);
    expect(views).toEqual([view]);

    const updated: SessionState = applySessionUpdate(session, chunk("state_update", {
      background: [{ type: "subagent", sessionId: "sub-1" }],
    }));
    expect(backgroundWorkRows(updated, views).map((row) => row.type)).toEqual(["subagent"]);

    const hidden = applySessionUpdate(updated, chunk("state_update", { background: [] }));
    expect(backgroundWorkRows(hidden, views)).toEqual([]);
    const omitted = applySessionUpdate(updated, chunk("state_update", {}));
    expect(backgroundWorkRows(omitted, views)).toEqual([]);
  });

  it("offers cancel controls only for advertised, active work", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t1", command: "watch", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c1", title: "Index", status: "pending", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c2", title: "Paused", status: "paused", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c3", title: "Done", status: "completed", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "idle",
      background: [
        { type: "terminal", terminalId: "t1" },
        { type: "tool_call", toolCallId: "c1" },
        { type: "tool_call", toolCallId: "c2" },
        { type: "tool_call", toolCallId: "c3" },
        { type: "subagent", sessionId: "sub-running" },
        { type: "subagent", sessionId: "sub-waiting" },
        { type: "subagent", sessionId: "sub-idle" },
        { type: "_custom" },
      ],
    }));
    const views = [
      subagent({ sessionId: "sub-running", canCancel: true, foreground: "running" }),
      subagent({ sessionId: "sub-waiting", canCancel: true, foreground: "requires_action" }),
      subagent({ sessionId: "sub-idle", canCancel: true, foreground: "idle", stopReason: "end_turn" }),
    ];

    const rows = backgroundWorkRows(session, views);
    expect(rows.map((row) => row.cancel)).toEqual([
      { kind: "terminal", id: "t1" },
      { kind: "tool_call", id: "c1" },
      { kind: "tool_call", id: "c2" },
      { kind: "subagent", id: "sub-running" },
      { kind: "subagent", id: "sub-waiting" },
      undefined,
      undefined,
    ]);
    expect(rows.map((row) => row.type)).toEqual([
      "terminal", "tool_call", "tool_call", "subagent", "subagent", "subagent", "unknown",
    ]);
  });

  it("hides cancel controls when cancellation is not advertised or has been cleared", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-no", command: "plain" }));
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-cleared", command: "cleared", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-cleared", capabilities: null }));
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-replaced", command: "replaced", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t-replaced", capabilities: {} }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-no", title: "No cancel", status: "in_progress" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-cleared", title: "Cleared", status: "in_progress", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-cleared", capabilities: null }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-replaced", title: "Replaced", status: "in_progress", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c-replaced", capabilities: { cancel: null } }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "idle",
      background: [
        { type: "terminal", terminalId: "t-no" },
        { type: "terminal", terminalId: "t-cleared" },
        { type: "terminal", terminalId: "t-replaced" },
        { type: "tool_call", toolCallId: "c-no" },
        { type: "tool_call", toolCallId: "c-cleared" },
        { type: "tool_call", toolCallId: "c-replaced" },
        { type: "terminal", terminalId: "missing" },
        { type: "tool_call", toolCallId: "missing" },
        { type: "subagent", sessionId: "sub-no-cancel" },
        { type: "subagent", sessionId: "missing" },
      ],
    }));
    const views = [
      subagent({ sessionId: "sub-no-cancel", canCancel: false, foreground: "running" }),
    ];

    const rows = backgroundWorkRows(session, views);
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.cancel === undefined)).toBe(true);
  });

  it("preserves cancellation through an omitted capability update", () => {
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t1", command: "watch", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c1", title: "Index", status: "in_progress", capabilities: { cancel: {} } }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "idle",
      background: [
        { type: "terminal", terminalId: "t1" },
        { type: "tool_call", toolCallId: "c1" },
      ],
    }));
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t1", command: "watch --all" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c1", title: "Index notes" }));

    const rows = backgroundWorkRows(session, []);
    expect(rows.map((row) => row.cancel)).toEqual([
      { kind: "terminal", id: "t1" },
      { kind: "tool_call", id: "c1" },
    ]);
  });

  it("localizes labels and statuses while keeping agent-provided text unchanged", () => {
    setLanguage("ja");
    let session = createSessionState("s1");
    session = applySessionUpdate(session, chunk("terminal_update", { terminalId: "t1", command: "npm run watch" }));
    session = applySessionUpdate(session, chunk("tool_call_update", { toolCallId: "c1", title: "Index notes", status: "in_progress" }));
    session = applySessionUpdate(session, chunk("state_update", {
      state: "idle",
      background: [
        { type: "terminal", terminalId: "t1" },
        { type: "tool_call", toolCallId: "c1" },
        { type: "subagent", sessionId: "sub-1" },
        { type: "_custom" },
      ],
    }));
    const view = subagent({ foreground: "requires_action", currentActivity: "Search docs" });

    const rows = backgroundWorkRows(session, [view]);
    expect(rows[0]).toMatchObject({ kind: "ターミナル", label: "npm run watch", status: "実行中" });
    expect(rows[1]).toMatchObject({ kind: "ツール呼び出し", label: "Index notes", status: "実行中" });
    expect(rows[2]).toMatchObject({ kind: "サブエージェント", label: "Research agent", status: "確認待ち", activity: "Search docs" });
    expect(rows[3]).toMatchObject({ kind: "その他の作業", label: "_custom" });
  });
});
