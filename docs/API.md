# Agent Bridge Plugin API

Agent Bridge exposes a small, versioned API so other Obsidian plugins and
scripts can start agent tasks, observe their progress, and open the same
conversation when the user needs to act.

Tasks can run in a chat tab (`presentation: "tab"`) or without a tab
(`presentation: "on-demand"`). With on-demand tasks, the calling plugin owns the
task UI and Agent Bridge only provides execution, state, and the API handle.

## Version

```ts
api.version === 1
```

`version` is an integer and changes only when the public API breaks. Plugins
should check it before calling the API.

## Access

Other plugins can read the plugin instance from Obsidian's plugin registry:

```ts
// Copy the public types from src/api/types.ts, or publish them as a shared
// type package later.
type AgentBridgeHost = {
  api?: import("./agent-bridge-api").AgentBridgeApi;
};

const host = (this.app as unknown as {
  plugins: { plugins: Record<string, AgentBridgeHost | undefined> };
}).plugins.plugins["agent-bridge"];

if (!host?.api || host.api.version !== 1) {
  new Notice("Agent Bridge API is not available");
  return;
}
```

`app.plugins` is not part of Obsidian's public typings, so the cast is required.
The plugin also exposes the same object as `window.agentBridgeApi` for consoles,
Templater/QuickAdd scripts, and debugging. The global is removed on unload.

The global is per Obsidian window. Prefer `plugin.api` when both sides are
plugins; use `window.agentBridgeApi` only when direct plugin access is awkward.

## Types

The canonical TypeScript definitions live in
[`src/api/types.ts`](../src/api/types.ts).

```ts
export interface AgentBridgeApi {
  readonly version: 1;
  readonly capabilities: {
    tasks: true;
    progress: true;
    permissionsInChat: true;
    workspaceOverride: true;
    taskConfig: true;
    multipleTasks: true;
    onDemandTasks: true;
    autoApproval: true;
  };

  runTask(request: AgentBridgeTaskRequest): Promise<AgentBridgeTaskHandle>;
  getTask(taskId: string): AgentBridgeTaskHandle | undefined;
  listTasks(owner?: string): AgentBridgeTaskHandle[];
  cancelTask(taskId: string): Promise<void>;
  cancelTasksByOwner(owner: string): Promise<void>;
}
```

## Starting a task

```ts
const task = await api.runTask({
  prompt: `
    Google Calendar の今日の予定と会議 URL をまとめて、
    Calendar/2026-12-07.md を作成してください。
  `,
  title: "今日の予定ノート",
  owner: "google-calendar",
  presentation: "on-demand",
  notify: "none",
  approval: "auto",
  workspace: "vault",
  config: {
    model: "gpt-6-luna",
    reasoning_effort: "high",
  },
  metadata: {
    source: "google-calendar",
    requestId: crypto.randomUUID(),
  },
});
```

`runTask()` returns after the task has been requested. For `tab` tasks, this
means the task tab has been requested; for `on-demand` tasks, the agent starts
headless. Rendering and agent startup continue asynchronously. Use the returned
handle to observe progress.

### Request fields

| Field | Required | Description |
| --- | --- | --- |
| `prompt` | Yes | Instruction for the agent. Must be non-empty. |
| `title` | No | Task and tab title. Used in notices and tab labels. |
| `owner` | No | Calling plugin ID, used for owner-scoped listing and cleanup. |
| `presentation` | No | `tab` (default) or `on-demand`. |
| `notify` | No | `always`, `when-hidden` (default), or `none`. |
| `approval` | No | `manual` (default) or `auto`. Auto is API-only. |
| `workspace` | No | `configured` (default), `vault`, or `{ cwd: "/abs/path" }`. |
| `config` | No | ACP `configOptions` overrides for this task only. |
| `metadata` | No | Caller-owned data returned on the handle and result. |

### Presentation

| Value | Behavior |
| --- | --- |
| `tab` | Opens a task chat tab in the right sidebar and starts there. |
| `on-demand` | Starts without opening a tab. Nothing is shown until you call `focus()` or Agent Bridge shows a waiting notice. |

Omitting `presentation` keeps the original behavior (`tab`). Note button blocks
and existing callers therefore continue to open a tab.

### Auto approval

`approval: "auto"` lets a trusted caller run a task without permission prompts.
It is available only through the public API; note button blocks reject it.

Auto approval has deliberately narrow semantics:

- Only permission options whose `kind` is `allow_once` are selected.
- `allow_always` options are never selected. They may persist rules or change
  the agent mode.
- If no `allow_once` option exists, the task ends with `error`.
- Elicitation questions are cancelled, the turn is stopped, and the task ends
  with `error`. Auto approval does not answer questions.
- `mode`, `collaboration_mode`, and the agent sandbox are never changed.

Auto approval does not override an agent's read-only mode or sandbox. If the
task's configured mode cannot perform the work, the task will still fail.

For `tab` tasks, closing the task tab cancels the task, as before.

For `on-demand` tasks:

- The task keeps running when no tab is open.
- `focus()` opens the same conversation in a new tab.
- Closing that tab detaches the view but does not cancel the task.
- Only `cancel()` / `cancelTask()` stop it.

### Config options

`config` is a map of ACP config IDs to string or boolean values.

```ts
config: {
  model: "gpt-6-luna",
  reasoning_effort: "high",
  "fast-mode": true,
}
```

Precedence:

```text
task config
  > Agent Bridge default configOptions (settings)
  > agent defaults
```

`mode` and `collaboration_mode` cannot be overridden per task. Tasks always use
the default configured for normal chat. A request containing either key is
rejected before the prompt is sent.

### Workspace

- `configured`: use the plugin's workspace settings.
- `vault`: use the vault root. Use this when the agent should create or update
  vault notes directly.
- `{ cwd }`: use an absolute directory for this task.

The workspace override is scoped to the task. It does not change global plugin
settings.

## Task handle

```ts
const unsubscribe = task.subscribe((state) => {
  // Show progress in your own UI.
});

const result = await task.result;
unsubscribe();
```

### State

```ts
export interface AgentBridgeTaskState {
  taskId: string;
  title?: string;
  owner?: string;
  presentation: "tab" | "on-demand";
  approval: "manual" | "auto";
  status: "starting" | "running" | "waiting" | "completed" | "cancelled" | "error";
  sessionId?: string;
  currentTool?: {
    id: string;
    title: string;
    kind?: string;
    status?: string;
  };
  pending?: {
    kind: "permission" | "elicitation";
    title?: string;
    message?: string;
  };
  autoApprovedCount?: number;
  error?: string;
}
```

`subscribe()` immediately calls the listener with the current state and returns
an unsubscribe function. Calling the returned function more than once is safe.

Notifications are sent only when the state changes:

- `status`
- `currentTool`
- `pending`
- `autoApprovedCount`
- `error`

Streaming assistant text and tool output chunks do not emit state changes. This
keeps the API cheap for callers that display a status line or a small badge.

`currentTool` describes the tool that is currently pending or in progress. It is
cleared when the task finishes or no tool is active. `status: "waiting"` means
the user must answer a permission or elicitation in the task's chat.

By default the API never approves permissions or answers questions by itself.
Call `focus()` so the user can respond in the chat. With `approval: "auto"`,
only `allow_once` permissions are approved automatically; questions still stop
the task.

### Result

```ts
export interface AgentBridgeTaskResult {
  taskId: string;
  status: "completed" | "cancelled" | "error";
  sessionId?: string;
  stopReason?: string;
  text: string; // final assistant message
  error?: string;
  autoApproved?: Array<{
    title: string;
    option: string;
  }>;
  config?: {
    requested: Record<string, string | boolean>;
    applied: Record<string, string | boolean>;
    ignored: string[];
  };
  metadata?: Record<string, unknown>;
}
```

`result` resolves for task failures as well. `runTask()` itself rejects for
invalid requests or startup failures.

After an `on-demand` task completes, `focus()` still opens the same
conversation. Any further messages typed there are normal chat messages and do
not change the task result.

### Focus and cancel

```ts
await task.focus(); // reveal the tab, opening it if necessary
await task.cancel(); // stop the task
```

`focus()` is safe to call repeatedly:

- If the task's tab is already open, it is revealed and focused.
- If no tab is open, the same controller and session are attached to a new tab.
- The initial prompt is not sent again.
- Concurrent calls do not open multiple tabs.

For an `on-demand` task, closing the focused tab leaves the task running. The
calling plugin can show its own UI and call `focus()` again later.

Cancelling also dismisses any pending permission or elicitation.

## Owner-based management

Use `owner` to namespace tasks by calling plugin.

```ts
const task = await api.runTask({
  prompt: "...",
  owner: "google-calendar",
  presentation: "on-demand",
  notify: "none",
});
```

- `listTasks(owner)` returns only that owner's tasks.
- `listTasks()` returns all tasks.
- `cancelTasksByOwner(owner)` cancels every task with that owner.

Recommended cleanup in the calling plugin:

```ts
override async onunload() {
  await host?.api?.cancelTasksByOwner("google-calendar");
}
```

Agent Bridge also watches the owner plugin while it has tasks. If the owner
plugin disappears from Obsidian's plugin registry (disabled, unloaded, or
removed), its tasks are cancelled automatically. A task started with an
unregistered owner ID is not watched.

Agent Bridge's own task UI and notices are not a task list. Callers that use
`on-demand` are responsible for displaying their own tasks and state.

## Notifications

When a task needs user action, Agent Bridge can show a persistent notice with
the task title and a "タスクを開く" button. Clicking it calls `focus()`.

`notify` controls this safety net only; it does not affect `subscribe()`.

| Value | Behavior |
| --- | --- |
| `always` | Show a notice whenever the task is waiting. |
| `when-hidden` | Show a notice only when the task's chat is not the active view. Default. |
| `none` | Never show an Agent Bridge notice. |

Use `none` when the calling plugin already displays "waiting" in its own UI. Use
`when-hidden` when the caller has no UI of its own, or only displays it while a
note is open.

If multiple tasks are waiting, each has its own notice.

## Multiple tasks

Each call to `runTask()` creates an independent session, controller, and config
override. Multiple `tab` tasks each open their own tab in the right sidebar.

```ts
const tasks = await Promise.all([
  api.runTask({ prompt: "Task A", title: "A" }),
  api.runTask({ prompt: "Task B", title: "B", presentation: "on-demand" }),
]);

for (const task of tasks) {
  task.subscribe((state) => console.log(task.id, state.status));
}
```

## Errors

`runTask()` and `cancelTask()` reject with `AgentBridgeApiError`:

```ts
import { AgentBridgeApiError } from "./api/types";

try {
  await api.runTask({ prompt: "" });
} catch (error) {
  if (error instanceof AgentBridgeApiError) {
    console.error(error.code, error.message);
  }
}
```

Codes:

| Code | Meaning |
| --- | --- |
| `invalid-request` | Missing prompt, invalid presentation/notify/owner, invalid config, unknown task ID. |
| `failed` | The task view or controller could not be started. |
| `unavailable` | Reserved for a host that is not loaded. |

## Security and UX

- By default, the API does not auto-approve tool calls or elicitations.
- With `approval: "auto"`, only `allow_once` permissions are approved
  automatically. `allow_always`, mode changes, and questions are not
  auto-approved.
- In manual mode, permissions and questions appear in the task's chat tab. Call
  `focus()` when `status` becomes `waiting`.
- Auto approval is API-only. Note button blocks reject `approval`.
- A note button block is untrusted Markdown: it can contain a prompt. Review
  shared notes before clicking.
- A task can request `workspace: "vault"`. This gives the agent access to the
  vault for that task only; the global setting is unchanged.
- `mode` and `collaboration_mode` are locked to defaults for tasks.
- `on-demand` tasks keep running without a visible tab. The calling plugin is
  responsible for showing that they exist and for cancelling them when no
  longer needed.
- Closing a `tab` task's chat tab cancels the task.
- Closing an `on-demand` task's chat tab only detaches the view.
- The API exposes no raw `ChatController` or view internals.

## Compatibility

- `version: 1` is the current public contract.
- Additive fields may be added without changing the version.
