import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../src/i18n";
import {
  WaitingNoticeManager,
  type WaitingNoticeHost,
  type WaitingNoticeModel,
  type WaitingNoticeSyncInput,
} from "../src/tasks/waiting-notice";

interface FakeNotice {
  model: WaitingNoticeModel;
  hidden: boolean;
  createCount: number;
  hideCalls: number;
  updates: WaitingNoticeModel[];
  click(): void;
}

function createHarness() {
  const notices: FakeNotice[] = [];
  const host: WaitingNoticeHost = {
    create(model, onOpen) {
      const notice: FakeNotice = {
        model,
        hidden: false,
        createCount: 1,
        hideCalls: 0,
        updates: [],
        click: onOpen,
      };
      notices.push(notice);
      return {
        setContent(next) {
          notice.model = next;
          notice.updates.push(next);
        },
        hide() {
          notice.hidden = true;
          notice.hideCalls += 1;
        },
      };
    },
  };
  return { manager: new WaitingNoticeManager(host), notices };
}

function input(overrides: Partial<WaitingNoticeSyncInput> = {}): WaitingNoticeSyncInput {
  return {
    id: "task-1",
    title: "Release review",
    notify: "always",
    status: "waiting",
    pending: {
      kind: "permission",
      title: "Approve step 1",
      message: "Allow the first deterministic action?",
    },
    isActive: false,
    focus: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  setLanguage("en");
});

describe("waiting notice stability", () => {
  it("updates pending content in place while waiting", () => {
    const { manager, notices } = createHarness();
    manager.sync(input());
    expect(notices).toHaveLength(1);
    expect(notices[0]!.model).toEqual({
      title: "Release review: Needs input",
      messages: ["Approve step 1", "Allow the first deterministic action?"],
      openLabel: "Open task",
    });

    manager.sync(input({
      pending: {
        kind: "permission",
        title: "Approve step 2",
        message: "Allow the second deterministic action?",
      },
    }));

    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(false);
    expect(notices[0]!.hideCalls).toBe(0);
    expect(notices[0]!.updates).toHaveLength(1);
    expect(notices[0]!.model).toEqual({
      title: "Release review: Needs input",
      messages: ["Approve step 2", "Allow the second deterministic action?"],
      openLabel: "Open task",
    });
  });

  it("leaves the notice untouched for unchanged synchronization", () => {
    const { manager, notices } = createHarness();
    const value = input();
    manager.sync(value);
    manager.sync(value);
    manager.sync(value);

    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(false);
    expect(notices[0]!.hideCalls).toBe(0);
    expect(notices[0]!.updates).toHaveLength(0);
  });

  it("hides the notice when waiting ends", () => {
    const { manager, notices } = createHarness();
    manager.sync(input());
    manager.sync(input({ status: "running", pending: undefined }));

    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(true);
    expect(notices[0]!.hideCalls).toBe(1);
  });

  it("suppresses the notice when notify is none", () => {
    const { manager, notices } = createHarness();
    manager.sync(input({ notify: "none" }));

    expect(notices).toHaveLength(0);
  });

  it("shows when-hidden notices again after the view hides without dismissal", () => {
    const { manager, notices } = createHarness();
    manager.sync(input({ notify: "when-hidden", isActive: false }));
    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(false);

    manager.sync(input({ notify: "when-hidden", isActive: true }));
    expect(notices[0]!.hidden).toBe(true);

    manager.sync(input({ notify: "when-hidden", isActive: false }));
    expect(notices).toHaveLength(2);
    expect(notices[1]!.hidden).toBe(false);
  });
});

describe("waiting notice dismissal", () => {
  it("focuses the task and hides the notice when Open task is activated", () => {
    const { manager, notices } = createHarness();
    const focus = vi.fn();
    manager.sync(input({ focus }));

    notices[0]!.click();

    expect(focus).toHaveBeenCalledTimes(1);
    expect(notices[0]!.hidden).toBe(true);
    expect(notices[0]!.hideCalls).toBe(1);
  });

  it("defaults to when-hidden", () => {
    const { manager, notices } = createHarness();
    const value = input({ notify: undefined, isActive: true });
    manager.sync(value);
    expect(notices).toHaveLength(0);

    manager.sync({ ...value, isActive: false });
    expect(notices).toHaveLength(1);
  });

  it("does not recreate an opened notice on resynchronization", () => {
    const { manager, notices } = createHarness();
    const focus = vi.fn();
    const value = input({ notify: "when-hidden", focus });
    manager.sync(value);
    notices[0]!.click();

    manager.sync(value);
    manager.sync({ ...value, isActive: true });
    manager.sync({ ...value, isActive: false });

    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("does not recreate an opened notice in always mode", () => {
    const { manager, notices } = createHarness();
    const focus = vi.fn();
    const value = input({ notify: "always", focus });
    manager.sync(value);
    notices[0]!.click();

    manager.sync(value);
    manager.sync({ ...value, isActive: true });
    manager.sync({ ...value, isActive: false });

    expect(notices).toHaveLength(1);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("shows a new notice for a different pending action after dismissal", () => {
    const { manager, notices } = createHarness();
    manager.sync(input());
    notices[0]!.click();
    manager.sync(input());
    expect(notices).toHaveLength(1);

    manager.sync(input({
      pending: {
        kind: "permission",
        title: "Approve step 2",
        message: "Allow the second deterministic action?",
      },
    }));

    expect(notices).toHaveLength(2);
    expect(notices[1]!.hidden).toBe(false);
    expect(notices[1]!.model.messages).toEqual([
      "Approve step 2",
      "Allow the second deterministic action?",
    ]);
  });

  it("shows a new notice in a later waiting episode after dismissal", () => {
    const { manager, notices } = createHarness();
    manager.sync(input());
    notices[0]!.click();
    manager.sync(input({ status: "running", pending: undefined }));
    manager.sync(input());

    expect(notices).toHaveLength(2);
    expect(notices[1]!.hidden).toBe(false);
  });
});

describe("waiting notice display length bounds", () => {
  const codePoints = (value: string) => Array.from(value).length;

  it("shows full display text exactly at the limits", () => {
    const { manager, notices } = createHarness();
    const taskTitle = "t".repeat(60);
    const pendingTitle = "p".repeat(80);
    const message = "m".repeat(120);

    manager.sync(input({
      title: taskTitle,
      pending: { kind: "permission", title: pendingTitle, message },
    }));

    expect(notices[0]!.model.title).toBe(`${taskTitle}: Needs input`);
    expect(notices[0]!.model.messages).toEqual([pendingTitle, message]);
  });

  it("truncates over-limit task name, pending title, and message with an ellipsis inside the limit", () => {
    const { manager, notices } = createHarness();
    const taskTitle = "t".repeat(61);
    const pendingTitle = "p".repeat(81);
    const message = "m".repeat(121);

    manager.sync(input({
      title: taskTitle,
      pending: { kind: "permission", title: pendingTitle, message },
    }));

    const [shownTitle] = notices[0]!.model.title.split(": Needs input");
    const [shownPendingTitle, shownMessage] = notices[0]!.model.messages;
    expect(shownTitle).toBe(`${"t".repeat(59)}…`);
    expect(codePoints(shownTitle!)).toBe(60);
    expect(shownPendingTitle).toBe(`${"p".repeat(79)}…`);
    expect(codePoints(shownPendingTitle!)).toBe(80);
    expect(shownMessage).toBe(`${"m".repeat(119)}…`);
    expect(codePoints(shownMessage!)).toBe(120);
  });

  it("truncates by Unicode code point without splitting surrogate pairs", () => {
    const { manager, notices } = createHarness();

    manager.sync(input({
      pending: {
        kind: "permission",
        title: "😀".repeat(81),
        message: "😀".repeat(121),
      },
    }));

    const [shownPendingTitle, shownMessage] = notices[0]!.model.messages;
    expect(shownPendingTitle).toBe(`${"😀".repeat(79)}…`);
    expect(shownMessage).toBe(`${"😀".repeat(119)}…`);
    expect(codePoints(shownPendingTitle!)).toBe(80);
    expect(codePoints(shownMessage!)).toBe(120);
  });

  it("keeps full underlying task and pending values when display text is truncated", () => {
    const { manager, notices } = createHarness();
    const value = input({
      title: "task-".repeat(20),
      pending: {
        kind: "permission",
        title: "title-".repeat(30),
        message: "message-".repeat(40),
      },
    });
    const originalTitle = value.title;
    const originalPending = { ...value.pending };

    manager.sync(value);

    expect(notices[0]!.model.title).toBe(`${"task-".repeat(11)}task…: Needs input`);
    expect(notices[0]!.model.messages).toEqual([
      `${"title-".repeat(13)}t…`,
      `${"message-".repeat(14)}message…`,
    ]);
    expect(value.title).toBe(originalTitle);
    expect(value.pending).toEqual(originalPending);
  });

  it("updates one handle in place across short, over-limit, and short content", () => {
    const { manager, notices } = createHarness();
    const shortValue = input();
    const longValue = input({
      title: "a very long task name ".repeat(10),
      pending: {
        kind: "permission",
        title: "a very long pending title ".repeat(10),
        message: "unbroken-".repeat(60),
      },
    });

    manager.sync(shortValue);
    manager.sync(longValue);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(false);
    expect(notices[0]!.hideCalls).toBe(0);
    expect(notices[0]!.updates).toHaveLength(1);
    expect(codePoints(notices[0]!.model.title.split(": Needs input")[0]!)).toBe(60);
    expect(codePoints(notices[0]!.model.messages[0]!)).toBe(80);
    expect(codePoints(notices[0]!.model.messages[1]!)).toBe(120);
    expect(notices[0]!.model.messages[1]!.endsWith("…")).toBe(true);

    manager.sync(shortValue);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.hidden).toBe(false);
    expect(notices[0]!.hideCalls).toBe(0);
    expect(notices[0]!.updates).toHaveLength(2);
    expect(notices[0]!.model).toEqual({
      title: "Release review: Needs input",
      messages: ["Approve step 1", "Allow the first deterministic action?"],
      openLabel: "Open task",
    });
  });
});

describe("waiting notice lifecycle and localization", () => {
  it("hides all notices on disposal", () => {
    const { manager, notices } = createHarness();
    manager.sync(input({ id: "task-1" }));
    manager.sync(input({ id: "task-2" }));

    manager.dispose();

    expect(notices).toHaveLength(2);
    expect(notices.every((notice) => notice.hidden && notice.hideCalls === 1)).toBe(true);
  });

  it("uses localized labels for English and Japanese notices", () => {
    const { manager, notices } = createHarness();
    manager.sync(input());
    expect(notices[0]!.model.title).toBe("Release review: Needs input");
    expect(notices[0]!.model.openLabel).toBe("Open task");

    setLanguage("ja");
    manager.sync(input({ id: "task-2", title: undefined }));
    expect(notices[1]!.model.title).toBe("タスク: 確認が必要です");
    expect(notices[1]!.model.openLabel).toBe("タスクを開く");
  });
});
