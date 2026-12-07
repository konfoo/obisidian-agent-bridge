# Agent Bridge Plugin API

Agent Bridge exposes a small, versioned API so other Obsidian plugins and
scripts can start agent tasks and observe their progress. Tasks run in their own
chat tabs in the right sidebar, and permission or elicitation prompts are
answered in those tabs.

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
  };

  runTask(request: AgentBridgeTaskRequest): Promise<AgentBridgeTaskHandle>;
  getTask(taskId: string): AgentBridgeTaskHandle | undefined;
  listTasks(): AgentBridgeTaskHandle[];
  cancelTask(taskId: string): Promise<void>;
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

`runTask()` returns after the task tab has been requested. Rendering and agent
startup continue asynchronously. Use the returned handle to observe progress.

### Request fields

| Field | Required | Description |
| --- | --- | --- |
| `prompt` | Yes | Instruction for the agent. Must be non-empty. |
| `title` | No | Task and tab title. |
| `workspace` | No | `configured` (default), `vault`, or `{ cwd: "/abs/path" }`. |
| `config` | No | ACP `configOptions` overrides for this task only. |
| `metadata` | No | Caller-owned data returned on the handle and result. |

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
  status: "starting" | "running" | "waiting" | "completed" | "cancelled" | "error";
  sessionId?: string;
  pending?: {
    kind: "permission" | "elicitation";
    title?: string;
    message?: string;
  };
  error?: string;
}
```

`subscribe()` immediately calls the listener with the current state. `waiting`
means the user must respond in the task's chat tab. The API never answers
permissions or elicitations.

### Result

```ts
export interface AgentBridgeTaskResult {
  taskId: string;
  status: "completed" | "cancelled" | "error";
  sessionId?: string;
  stopReason?: string;
  text: string; // final assistant message
  error?: string;
  config?: {
    requested: Record<string, string | boolean>;
    applied: Record<string, string | boolean>;
    ignored: string[];
  };
  metadata?: Record<string, unknown>;
}
```

`result` resolves for task failures as well. It rejects only if the caller
ignores the promise contract or the handle is used after the plugin unloads.
`runTask()` itself rejects for invalid requests or startup failures.

### Focus and cancel

```ts
await task.focus(); // reveal and activate the task's sidebar tab
await task.cancel(); // ask the agent to stop
```

Closing the task's chat tab cancels the task.

## Multiple tasks

Each call to `runTask()` opens a new chat tab in the right sidebar. Tasks have
independent sessions, controllers, and config overrides.

```ts
const tasks = await Promise.all([
  api.runTask({ prompt: "Task A", title: "A" }),
  api.runTask({ prompt: "Task B", title: "B" }),
]);

for (const task of tasks) {
  task.subscribe((state) => console.log(task.id, state.status));
}
```

When a task needs user action, Agent Bridge shows a persistent notice containing
the task title and a "タスクを開く" button. Clicking it reveals the corresponding
tab. If multiple tasks are waiting, each has its own notice.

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
| `invalid-request` | Missing prompt, invalid config, unknown task ID. |
| `failed` | The task view or controller could not be started. |
| `unavailable` | Reserved for a host that is not loaded. |

## Security and UX

- The API does not auto-approve tool calls or elicitations.
- Permissions and questions always appear in the task's chat tab.
- A note button block is untrusted Markdown: it can contain a prompt. Review
  shared notes before clicking.
- A task can request `workspace: "vault"`. This gives the agent access to the
  vault for that task only; the global setting is unchanged.
- `mode` and `collaboration_mode` are locked to defaults for tasks.
- Closing the task tab cancels the task.
- The API exposes no raw `ChatController` or view internals.

## Compatibility

- `version: 1` is the current public contract.
- Additive fields may be added without changing the version.
- Consumers should ignore unknown fields.
- Consumers should check `api.version` and handle `AgentBridgeApiError`.
- The API is available while the Agent Bridge plugin is enabled.

## Button blocks

Note authors can start the same kind of task without writing plugin code:

````md
```agent-bridge
type: button
text: 今日の予定ノートを作成
prompt: |
  Google Calendar の今日の予定と会議 URL をまとめて、
  Calendar/2026-12-07.md を作成してください。
workspace: vault
config:
  model: gpt-6-luna
```
````

The command “タスクボタンを作成” inserts a button block with an automatically
generated `id`. The ID is written once at authoring time; the plugin never
rewrites the note when the task runs.

See the main README for the block options. Button blocks use the same task
pipeline and the same `mode` / `collaboration_mode` restrictions.
