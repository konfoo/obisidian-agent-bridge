# Agent Bridge Plugin API

Agent Bridge exposes a small, versioned API so other Obsidian plugins can start
agent tasks, observe their progress, and open the same conversation when the
user needs to act.

Tasks can run in a chat tab (`presentation: "tab"`) or without a tab
(`presentation: "on-demand"`). With on-demand tasks, the calling plugin owns the
task UI and Agent Bridge only provides execution, state, and the API handle.

## Version

```ts
api.version === 1
```

`version` is an integer and changes only when the public API breaks. Plugins
should check it before calling the API. Check `capabilities.pluginScopedTasks`
to confirm that the plugin-scoped API is available.

## Access

Other plugins can download `agent-bridge-api.d.ts` from the GitHub Release
matching the Agent Bridge version they target, then read the plugin instance
from Obsidian's plugin registry:

```ts
// Keep agent-bridge-api.d.ts from the matching release next to your source.
type AgentBridgeHost = {
  api?: import("./agent-bridge-api").AgentBridgeApi;
};

const host = (this.app as unknown as {
  plugins: { plugins: Record<string, AgentBridgeHost | undefined> };
}).plugins.plugins["agent-bridge"];

if (
  !host?.api
  || host.api.version !== 1
  || !host.api.capabilities.pluginScopedTasks
) {
  new Notice("Agent Bridge API is not available");
  return;
}

const scope = host.api.forPlugin(this);
```

`app.plugins` is not part of Obsidian's public typings, so the cast is required.
`forPlugin(this)` derives the task owner from `this.manifest.id` and returns an
API scope whose task operations affect only that plugin's tasks. Pass the actual
plugin instance (`this`), not a hard-coded owner string.

There is no `window.agentBridgeApi` global and no task API for Templater,
console, or other script callers. The plugin-scoped API prevents accidental
manifest-id collisions and cross-plugin use of the documented API. It is not an
adversarial security boundary because plugins share the same renderer and can
pass a forged object with another manifest id.

## Types

Download `agent-bridge-api.d.ts` from the GitHub Release matching the Agent
Bridge version you target and keep it with your plugin source. The file is a
self-contained, type-only declaration: it has no imports and exposes no runtime
values or classes. Use `import type` to consume it.

The canonical source used to generate the release asset is
[`src/api/types.ts`](../src/api/types.ts).

```ts
export interface AgentBridgeApiCapabilities {
  tasks: true;
  progress: true;
  permissionsInChat: true;
  workspaceOverride: true;
  taskConfig: true;
  multipleTasks: true;
  onDemandTasks: true;
  autoApproval: true;
  failureReasons: true;
  terminalNotifications: true;
  pluginScopedTasks: true;
}

export interface AgentBridgePluginIdentity {
  readonly manifest: {
    readonly id: string;
  };
}

export interface AgentBridgeApi {
  readonly version: 1;
  readonly capabilities: AgentBridgeApiCapabilities;
  forPlugin(plugin: AgentBridgePluginIdentity): AgentBridgeScopedApi;
}

export interface AgentBridgeScopedApi {
  readonly version: 1;
  readonly capabilities: AgentBridgeApiCapabilities;
  runTask(request: AgentBridgeTaskRequest): Promise<AgentBridgeTaskHandle>;
  getTask(taskId: string): AgentBridgeTaskHandle | undefined;
  listTasks(): AgentBridgeTaskHandle[];
  cancelTask(taskId: string): Promise<void>;
  cancelAll(): Promise<void>;
}

export interface AgentBridgeApiError extends Error {
  readonly name: "AgentBridgeApiError";
  readonly code: AgentBridgeApiErrorCode;
}
```

The root `AgentBridgeApi` exposes only `version`, `capabilities`, and
`forPlugin()`. Task operations live on the returned `AgentBridgeScopedApi`.
`forPlugin()` throws `AgentBridgeApiError` with code `invalid-request` when the
plugin's manifest id is missing or empty.

## Starting a task

```ts
const scope = api.forPlugin(this);
const task = await scope.runTask({
  prompt: `
    Google Calendar の今日の予定と会議 URL をまとめて、
    Calendar/2026-12-07.md を作成してください。
  `,
  title: "今日の予定ノート",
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

Tasks started through a scope are owned by that plugin's `manifest.id`. The
public request has no `owner` field; passing an explicit `owner` is rejected
with `invalid-request`.

`runTask()` returns after the task has been requested. For `tab` tasks, this
means the task tab has been requested; for `on-demand` tasks, the agent starts
headless. Rendering and agent startup continue asynchronously. Use the returned
handle to observe progress.

### Request fields

| Field | Required | Description |
| --- | --- | --- |
| `prompt` | Yes | Instruction sent to the agent as text. Must be non-empty. |
| `title` | No | Task and tab title. Used in notices and tab labels. |
| `presentation` | No | `tab` (default) or `on-demand`. |
| `notify` | No | Waiting notices: `always`, `when-hidden` (default), or `none`. |
| `terminalNotify` | No | Completion/failure notices: `always`, `when-hidden`, or `none` (default). |
| `approval` | No | `manual` (default) or `auto`. Auto is API-only. |
| `workspace` | No | `configured` (default), `vault`, or `{ cwd: "/abs/path" }`. |
| `config` | No | ACP `configOptions` overrides for this task only. |
| `metadata` | No | Caller-owned data returned on the handle and result. |

See [Prompt conventions](#prompt-conventions) for note content, Codex skills, and progress.

### Prompt conventions

The `prompt` string is passed to the agent unchanged. Agent Bridge does not
expand `[[...]]` note references, `$skill` tokens, or any other syntax inside an
API task prompt.

- **Note content**: API prompts are literal text. To give the agent note
  content, include it in the prompt or instruct the agent to read a vault path;
  the vault root is added as an additional workspace directory when the agent
  supports it. Only a note button with `context: hosting` attaches a note automatically.
  Chat composer input is the only place where `[[...]]` links are resolved.
- **Skills on Codex**: include `$skill-name` in the prompt. Codex selects the
  skill from that token. The API has no separate `skills` field, and the plugin
  does not send structured skill blocks.
- **Progress**: task state reports `status`, `currentTool`, and `pending`. ACP
  plan updates are not exposed as task progress. Background work reported by
  ACP v2 is shown in the chat, but it is not task progress: background tool
  calls are excluded from `currentTool`, and background work does not extend
  task completion or add fields to task state/results. Callers that need
  step-level or background progress should keep it in their own data, such as
  TaskNote frontmatter or a checklist.

```ts
await scope.runTask({
  prompt: "$daily-note\nCreate today's note from the calendar summary below.\n\n...",
  presentation: "on-demand",
});
```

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

- `configured` (default): use the plugin's working folder. When the working
  folder is not the vault root, the vault root is added as an additional
  workspace directory so the task can edit notes in place.
- `vault`: use the vault root as `cwd`. No additional vault directory is added.
- `{ cwd }`: use an absolute directory as `cwd`. The vault root is still added
  as an additional workspace directory when it differs from `cwd`.

Vault access in folder mode requires an ACP v2 agent that advertises
`additionalDirectories`. Workspace instructions are appended through
`systemPrompt` when the agent advertises it. The workspace override is scoped
to the task and does not change global plugin settings.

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
  failureReason?:
    | "needs-input"
    | "permission-unavailable"
    | "agent-error"
    | "connection-lost"
    | "unknown";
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

`currentTool` describes the foreground tool that is currently pending or in
progress. It is cleared when the task finishes or no foreground tool is active.
Tool calls listed in ACP v2 background work are not reported as `currentTool`.
`status: "waiting"` means the user must answer a permission or elicitation in
the task's chat.

ACP plan updates are not exposed by the task API. Background work reported by
ACP v2 is shown in the task's chat (with cancel controls only when advertised),
but listing background work does not change task status or extend the foreground
turn. Task state and results add no background fields. Use `status`,
`currentTool`, and `pending` for runtime progress, and keep step-level or
background progress in the calling plugin's own data.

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
  failureReason?:
    | "needs-input"
    | "permission-unavailable"
    | "agent-error"
    | "connection-lost"
    | "unknown";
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

### Failure reasons

When a task ends with `status: "error"`, `failureReason` is a stable category
for choosing what to do next. The `error` string remains the human-readable
detail.

| Reason | Meaning | Typical response |
| --- | --- | --- |
| `needs-input` | An auto-approval task stopped because the agent asked a question. | Rerun with `approval: "manual"` if the question must be answered. |
| `permission-unavailable` | An auto-approval task had no `allow_once` option. | Run manually, or adjust the workflow so the permission is available. |
| `agent-error` | The agent reported an error or ended with an error stop reason. | Show `error` and inspect the conversation. |
| `connection-lost` | The agent process or connection failed. | Retry the task. |
| `unknown` | An error without a more specific known cause. | Show `error` and let the user decide. |

`completed` and `cancelled` tasks do not include `failureReason`.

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

### Steering

The beta.2 task API does not expose steering. Call `focus()` to open the task's
chat; the user can then add instructions to the active turn or queue them for
the next turn. Steering is a chat action because the user needs to see the turn
state and delivery status.

## Plugin-scoped management

Tasks started through a scope are owned by the calling plugin's `manifest.id`.

```ts
const scope = api.forPlugin(this);
const task = await scope.runTask({
  prompt: "...",
  presentation: "on-demand",
  notify: "none",
});
```

- `scope.listTasks()` returns only tasks owned by this plugin.
- `scope.getTask(taskId)` returns `undefined` for another plugin's task or an
  unknown id.
- `scope.cancelTask(taskId)` stops an owned task. It rejects with `not-found`
  for an unknown id or a task owned by another plugin, without revealing whether
  that task exists.
- `scope.cancelAll()` cancels every non-terminal task owned by this plugin.

Recommended cleanup in the calling plugin:

```ts
// Cache the scope during startup.
const scope = host?.api?.forPlugin(this);

override async onunload() {
  await scope?.cancelAll();
}
```

Agent Bridge also watches the owning plugin while it has tasks. If the plugin
disappears from Obsidian's plugin registry (disabled, unloaded, or removed), its
tasks are cancelled automatically. Use `cancelAll()` for immediate cleanup when
your plugin unloads normally.

The root API has no global task list or owner-taking task methods. Agent Bridge's
own task UI and notices are not a public task list. Callers that use `on-demand`
are responsible for displaying their own tasks and state.

## Notifications

When a task needs user action, Agent Bridge can show a persistent notice with
the task title and a "タスクを開く" button. While the task stays waiting, its
pending content is updated in place. Clicking the button calls `focus()` and
dismisses the notice for that pending action; later synchronization does not
recreate it. A new pending action or a later waiting episode can show a notice
again according to `notify`.

Notice text is limited for display to 60 Unicode code points for the task name,
80 for the pending title, and 120 for the pending message, including a trailing
`…` when shortened. Task state and API snapshots keep the full values. Long
unbroken notice text wraps within the notice width. Waiting notices have fixed
outer dimensions of 320×116 CSS pixels regardless of content, with a four-line
title-and-content area using a shared 16px line height. The title is limited to
two lines; a one-line title shows up to three lines of pending content, and a
two-line title shows up to two lines. The title and open button stay visible,
and pending content that does not fit is clipped without horizontal overflow.

`notify` controls these waiting notices only; it does not affect `subscribe()`
or terminal notices.

| Value | Behavior |
| --- | --- |
| `always` | Show a waiting notice whenever the task is waiting. |
| `when-hidden` | Show a waiting notice only when the task's chat is not the active view. Default. |
| `none` | Never show a waiting notice. |

Opening a notice dismisses it for the current pending action in every mode.

Use `none` when the calling plugin already displays "waiting" in its own UI. Use
`when-hidden` when the caller has no UI of its own, or only displays it while a
note is open.

If multiple tasks are waiting, each has its own notice.

### Terminal notices

`terminalNotify` controls a separate, time-limited notice for `completed` and
`error` tasks. It defaults to `none`, so existing callers receive no new
notices.

| Value | Behavior |
| --- | --- |
| `always` | Show one terminal notice even when the task view is active. |
| `when-hidden` | Show one terminal notice only when the task view is not active when the task ends. |
| `none` | Never show a terminal notice. Default. |

- `cancelled` tasks never produce a terminal notice.
- Each task produces at most one terminal notice.
- The notice includes the task title and terminal status.
- An error notice also includes the failure reason label.

```ts
await scope.runTask({
  prompt: "...",
  title: "議事録の生成",
  presentation: "on-demand",
  notify: "none",
  terminalNotify: "when-hidden",
});
```

## Multiple tasks

Each call to `runTask()` creates an independent session, controller, and config
override. Multiple `tab` tasks each open their own tab in the right sidebar.

```ts
const scope = api.forPlugin(this);
const tasks = await Promise.all([
  scope.runTask({ prompt: "Task A", title: "A" }),
  scope.runTask({ prompt: "Task B", title: "B", presentation: "on-demand" }),
]);

for (const task of tasks) {
  task.subscribe((state) => console.log(task.id, state.status));
}
```

## Errors

`forPlugin()` throws `AgentBridgeApiError` for an invalid plugin identity.
`runTask()` and `cancelTask()` reject with `AgentBridgeApiError`. API error
messages are always English, regardless of the Obsidian UI language.

The release asset is type-only, so there is no runtime error class to import.
Detect API errors by their `name` and `code` with a type guard:

```ts
import type {
  AgentBridgeApiError,
  AgentBridgeApiErrorCode,
} from "./agent-bridge-api";

const API_ERROR_CODES: readonly AgentBridgeApiErrorCode[] = [
  "unavailable",
  "invalid-request",
  "not-found",
  "failed",
];

function isAgentBridgeApiError(error: unknown): error is AgentBridgeApiError {
  if (!(error instanceof Error) || error.name !== "AgentBridgeApiError") {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === "string"
    && (API_ERROR_CODES as readonly string[]).includes(code)
  );
}

try {
  await scope.runTask({ prompt: "" });
} catch (error) {
  if (isAgentBridgeApiError(error)) {
    console.error(error.code, error.message);
  }
}
```

Codes:

| Code | Meaning |
| --- | --- |
| `invalid-request` | Missing prompt, explicit `owner`, invalid plugin manifest id, invalid presentation/notify/config, or other malformed request fields. |
| `not-found` | `cancelTask()` received an unknown task id or a task owned by another plugin. |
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
- By default the agent's working folder is outside the vault (`~/Documents/agent-bridge/{{vault}}`)
  and the vault root is exposed as an additional directory for editing notes.
  `workspace: "vault"` makes the vault root the task's `cwd`; the global setting
  is unchanged.
- `mode` and `collaboration_mode` are locked to defaults for tasks.
- `on-demand` tasks keep running without a visible tab. The calling plugin is
  responsible for showing that they exist and for cancelling them when no
  longer needed.
- Closing a `tab` task's chat tab cancels the task.
- Closing an `on-demand` task's chat tab only detaches the view.
- The API exposes no raw `ChatController` or view internals.
- Plugin-scoped task isolation prevents accidental ownership collisions between
  cooperating plugins. It is not an adversarial security boundary; plugins run
  in the same renderer and can forge a `manifest.id`. Pass `this` to
  `forPlugin()`.
- The public API has no script-global entry point. External task use is through
  another Obsidian plugin's `api` property and its plugin-scoped API.

## Compatibility

- `version: 1` is the current public contract.
- The beta owner-taking task API has been replaced by `api.forPlugin(this)`.
  Root task methods, `cancelTasksByOwner()`, and `window.agentBridgeApi` are
  removed. Migrate to `scope.runTask()`, `scope.getTask()`, `scope.listTasks()`,
  `scope.cancelTask()`, and `scope.cancelAll()`.
- Additive fields may be added without changing the version.
