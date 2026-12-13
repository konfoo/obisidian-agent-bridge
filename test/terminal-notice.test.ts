import { describe, expect, it } from "vitest";
import { TerminalNoticeGate } from "../src/tasks/terminal-notice";
import { strings } from "../src/i18n";

function take(
  gate: TerminalNoticeGate,
  overrides: Partial<Parameters<TerminalNoticeGate["take"]>[0]> = {},
) {
  return gate.take({
    taskId: "task-1",
    title: "Daily note",
    status: "completed",
    terminalNotify: "always",
    isActive: false,
    ...overrides,
  });
}

describe("terminal task notices", () => {
  it("shows one completion notice with always", () => {
    const gate = new TerminalNoticeGate();
    const notice = take(gate, { isActive: true });
    expect(notice?.status).toBe("completed");
    expect(notice?.text).toContain("Daily note");
    expect(notice?.text).toContain(strings.taskNotice.completed("Daily note"));
    expect(take(gate, { isActive: true })).toBeUndefined();
  });

  it("shows an error notice with its failure reason when hidden", () => {
    const gate = new TerminalNoticeGate();
    const notice = take(gate, {
      status: "error",
      failureReason: "needs-input",
      terminalNotify: "when-hidden",
      isActive: false,
    });
    expect(notice?.status).toBe("error");
    expect(notice?.text).toContain(strings.taskNotice.reason["needs-input"]);
  });

  it("skips a visible task with when-hidden and does not replay it later", () => {
    const gate = new TerminalNoticeGate();
    expect(take(gate, { terminalNotify: "when-hidden", isActive: true })).toBeUndefined();
    expect(take(gate, { terminalNotify: "when-hidden", isActive: false })).toBeUndefined();
  });

  it("does not notify when terminalNotify is none", () => {
    const gate = new TerminalNoticeGate();
    expect(take(gate, { terminalNotify: "none" })).toBeUndefined();
  });

  it("defaults to no terminal notice", () => {
    const gate = new TerminalNoticeGate();
    expect(take(gate, { terminalNotify: undefined })).toBeUndefined();
  });

  it("does not notify for cancelled tasks", () => {
    const gate = new TerminalNoticeGate();
    expect(take(gate, { status: "cancelled" })).toBeUndefined();
  });
});
