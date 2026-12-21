import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { AgentBridgeApiHost } from "../src/api/host";
import {
  type AgentBridgeApi,
  type AgentBridgeApiErrorCode,
  type AgentBridgeTaskRequest,
  type AgentBridgeTaskResult,
  type AgentBridgeTaskStatus,
} from "../src/api/types";
import type { TaskSnapshot } from "../src/tasks/task";

type TaskStatus = AgentBridgeTaskStatus;

function createTask(
  id: string,
  owner: string | undefined,
  status: TaskStatus = "running",
) {
  let state: TaskSnapshot = {
    id,
    ...(owner !== undefined ? { owner } : {}),
    presentation: "tab",
    approval: "manual",
    status,
  };
  const task = {
    id,
    request: {
      prompt: "test",
      ...(owner !== undefined ? { owner } : {}),
    },
    get state(): TaskSnapshot {
      return state;
    },
    result: Promise.resolve<AgentBridgeTaskResult>({
      taskId: id,
      status: "completed",
      text: "",
    }),
    subscribe: (listener: (snapshot: TaskSnapshot) => void) => {
      listener(state);
      return () => undefined;
    },
    focus: async () => undefined,
    cancel: vi.fn(async () => {
      state = { ...state, status: "cancelled" };
    }),
  };
  return task;
}

function createHost(initialTasks: ReturnType<typeof createTask>[] = []) {
  const tasks = new Map(initialTasks.map((task) => [task.id, task]));
  let nextId = 1;
  const runTask = vi.fn((request: { prompt: string; owner?: string }) => {
    const task = createTask(`new-task-${nextId++}`, request.owner);
    tasks.set(task.id, task);
    return task;
  });
  const cancelTasksByOwner = vi.fn(async (owner: string) => {
    const owned = [...tasks.values()].filter(
      (task) => task.request.owner === owner
        && !["completed", "cancelled", "error"].includes(task.state.status),
    );
    await Promise.all(owned.map((task) => task.cancel()));
  });
  const plugin = { tasks, runTask, cancelTasksByOwner };
  const host = new AgentBridgeApiHost(plugin as never);
  return { host, plugin, tasks, runTask, cancelTasksByOwner };
}

function captureError(callback: () => unknown): unknown {
  try {
    callback();
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectApiError(error: unknown, code: AgentBridgeApiErrorCode): void {
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({ name: "AgentBridgeApiError", code });
}

describe("plugin-scoped task API", () => {
  it("exposes version 1 and the plugin-scoped task capability", () => {
    const { host } = createHost();
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });

    expect(host.version).toBe(1);
    expect(scope.version).toBe(1);
    expect(host.capabilities.pluginScopedTasks).toBe(true);
    expect(scope.capabilities.pluginScopedTasks).toBe(true);
  });

  it("omits root task operations and owner-taking legacy methods", () => {
    const { host } = createHost();
    const root: AgentBridgeApi = host;

    expect(typeof root.forPlugin).toBe("function");
    // @ts-expect-error root task operations were removed
    expect(root.runTask).toBeUndefined();
    // @ts-expect-error root task operations were removed
    expect(root.getTask).toBeUndefined();
    // @ts-expect-error root task operations were removed
    expect(root.listTasks).toBeUndefined();
    // @ts-expect-error root task operations were removed
    expect(root.cancelTask).toBeUndefined();
    // @ts-expect-error root task operations were removed
    expect(root.cancelTasksByOwner).toBeUndefined();
    // @ts-expect-error root task operations were removed
    expect(root.forOwner).toBeUndefined();
  });

  it("does not expose a script-global task API", () => {
    const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
    expect(source).not.toContain("agentBridgeApi");
  });

  it("rejects a missing or empty plugin manifest id", () => {
    const { host } = createHost();
    const invalidIdentities: unknown[] = [
      undefined,
      {},
      { manifest: {} },
      { manifest: { id: "" } },
      { manifest: { id: "   " } },
      { manifest: { id: 42 } },
    ];

    for (const identity of invalidIdentities) {
      const error = captureError(() => host.forPlugin(identity as never));
      expectApiError(error, "invalid-request");
    }
  });

  it("derives the task owner from the calling plugin and forwards the prompt", async () => {
    const { host, runTask } = createHost();
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });

    const handle = await scope.runTask({ prompt: "  summarize today  " });

    expect(handle.id).toBe("new-task-1");
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(runTask).toHaveBeenCalledWith({
      prompt: "summarize today",
      owner: "calendar-plugin",
    });
  });

  it("rejects an explicit owner in a scoped task request", async () => {
    const { host, runTask } = createHost();
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });
    const request = {
      prompt: "summarize today",
      owner: "other-plugin",
    } satisfies Record<string, unknown>;

    const error = await scope.runTask(request as unknown as AgentBridgeTaskRequest)
      .catch((cause: unknown) => cause);

    expectApiError(error, "invalid-request");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("lists and looks up only tasks owned by the scope", () => {
    const ownTask = createTask("own", "calendar-plugin");
    const otherTask = createTask("other", "mail-plugin");
    const ownerlessTask = createTask("button", undefined);
    const { host } = createHost([ownTask, otherTask, ownerlessTask]);
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });

    expect(scope.listTasks().map((handle) => handle.id)).toEqual(["own"]);
    expect(scope.getTask("own")?.id).toBe("own");
    expect(scope.getTask("own")).toBe(scope.listTasks()[0]);
    expect(scope.getTask("other")).toBeUndefined();
    expect(scope.getTask("button")).toBeUndefined();
    expect((scope as unknown as Record<string, unknown>).cancelTasksByOwner).toBeUndefined();
  });

  it("rejects cancellation of another plugin's task or an unknown task with not-found", async () => {
    const ownTask = createTask("own", "calendar-plugin");
    const otherTask = createTask("other", "mail-plugin");
    const { host } = createHost([ownTask, otherTask]);
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });

    const otherError = await scope.cancelTask("other").catch((cause: unknown) => cause);
    const missingError = await scope.cancelTask("missing").catch((cause: unknown) => cause);

    expectApiError(otherError, "not-found");
    expectApiError(missingError, "not-found");
    expect(otherTask.cancel).not.toHaveBeenCalled();
  });

  it("cancels an owned task", async () => {
    const ownTask = createTask("own", "calendar-plugin");
    const { host } = createHost([ownTask]);
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });

    await scope.cancelTask("own");

    expect(ownTask.cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels only non-terminal tasks owned by the scope", async () => {
    const running = createTask("running", "calendar-plugin", "running");
    const waiting = createTask("waiting", "calendar-plugin", "waiting");
    const completed = createTask("completed", "calendar-plugin", "completed");
    const other = createTask("other", "mail-plugin", "running");
    const { host, cancelTasksByOwner } = createHost([running, waiting, completed, other]);
    const scope = host.forPlugin({ manifest: { id: "calendar-plugin" } });

    await scope.cancelAll();

    expect(cancelTasksByOwner).toHaveBeenCalledWith("calendar-plugin");
    expect(running.cancel).toHaveBeenCalledTimes(1);
    expect(waiting.cancel).toHaveBeenCalledTimes(1);
    expect(completed.cancel).not.toHaveBeenCalled();
    expect(other.cancel).not.toHaveBeenCalled();
  });

  it("removes owner from the public request type", () => {
    // @ts-expect-error owner is not part of the public task request
    const request: AgentBridgeTaskRequest = { prompt: "x", owner: "calendar-plugin" };
    expect(request.prompt).toBe("x");
  });
});
