# plugin-task-api Specification

## Purpose

Defines the public API that other plugins use to start and manage agent tasks, including request validation, handles, state, results, ownership, and lifecycle controls.

## Requirements

### Requirement: The API exposes a version and capabilities

The plugin SHALL expose a versioned API with capability flags for tasks, progress, permissions, workspace override, task config, multiple tasks, on-demand tasks, auto approval, failure reasons, and terminal notifications.

#### Scenario: A caller checks the API
- **WHEN** a caller reads the API version and capabilities
- **THEN** it sees version `1` and the supported capability flags, including `failureReasons: true` and `terminalNotifications: true`

### Requirement: Task requests are validated before starting

`runTask()` SHALL require a non-empty prompt and SHALL reject invalid request fields with `AgentBridgeApiError` code `invalid-request`. Startup failures SHALL use code `failed`.

#### Scenario: The prompt is empty
- **WHEN** a caller requests a task with an empty prompt
- **THEN** the call rejects with `invalid-request`

#### Scenario: The task cannot start
- **WHEN** the task controller or view cannot be started
- **THEN** the call rejects with `failed`

### Requirement: Task requests have stable fields and defaults

A task request SHALL support `title`, `owner`, `presentation`, `notify`, `terminalNotify`, `approval`, `workspace`, `config`, and `metadata`. `presentation` SHALL default to `tab`, `notify` to `when-hidden`, `terminalNotify` to `none`, and `approval` to `manual`.

#### Scenario: The caller omits optional fields
- **WHEN** a caller starts a task with only a prompt
- **THEN** the task opens a tab, uses `when-hidden` waiting notices, shows no terminal notice, and waits for permissions

### Requirement: Task handles are stable per task

Each task id SHALL map to one handle. Repeated `getTask()`, `listTasks()`, or `runTask()` access for the same task SHALL return the same handle and metadata from its first creation.

#### Scenario: The caller fetches an existing task
- **WHEN** the caller calls `getTask()` with an id that was already returned by `runTask()`
- **THEN** it receives the same handle

### Requirement: Task handles expose state, result, focus, and cancel

Each task handle SHALL expose its id, metadata, result promise, current state, subscription, focus, and cancel operations.

#### Scenario: A caller subscribes to a task
- **WHEN** the caller subscribes
- **THEN** it receives the current state immediately and later state changes

#### Scenario: A caller focuses an on-demand task
- **WHEN** the task has no open view
- **THEN** `focus()` opens the same conversation in a tab without resending the prompt

### Requirement: Task state reports status and progress

The state SHALL include task id, title, owner, presentation, approval, status, session id when available, current tool, pending action, auto-approved count, and error when present.

#### Scenario: The task waits for permission
- **WHEN** a manual task receives a permission request
- **THEN** the state reports `waiting` with a pending permission action

#### Scenario: A tool is active
- **WHEN** the agent reports an active tool
- **THEN** the state exposes the tool title and optional kind/status

### Requirement: Task results report the terminal outcome

The result SHALL include the task id, terminal status, session id, stop reason, final assistant text, error, auto-approved permissions, config result, and the caller's metadata.

#### Scenario: A task completes
- **WHEN** the task finishes successfully
- **THEN** the result contains the final assistant text and preserved metadata

#### Scenario: A task fails
- **WHEN** the task ends with an error
- **THEN** the result contains the error and preserves metadata

### Requirement: Tasks can be listed and cancelled

The API SHALL return a handle by task id, list tasks optionally filtered by owner, cancel a task by id, and cancel all non-terminal tasks for an owner. Unknown task ids and empty or whitespace-only owners SHALL be rejected.

#### Scenario: A caller lists its tasks
- **WHEN** the caller passes its owner id
- **THEN** only tasks with that exact owner are returned

#### Scenario: A caller cancels an unknown task
- **WHEN** the task id does not exist
- **THEN** the call rejects with `invalid-request`

#### Scenario: A caller passes an empty owner
- **WHEN** `cancelTasksByOwner()` receives an empty or whitespace-only owner
- **THEN** the call rejects with `invalid-request`

### Requirement: Owner cleanup stops orphaned tasks

The plugin SHALL watch owner IDs that correspond to loaded Obsidian plugins and SHALL cancel non-terminal tasks when the owner disappears from the plugin registry. Arbitrary owner IDs that were never loaded as plugins SHALL not be treated as unloaded plugins.

#### Scenario: The owner plugin is disabled
- **WHEN** a task's owner plugin is removed from the plugin registry
- **THEN** its non-terminal tasks are cancelled

### Requirement: Task presentation controls view ownership

A `tab` task SHALL open a chat tab and closing that tab SHALL cancel the task. An `on-demand` task SHALL start without a tab, SHALL keep running when a focused view closes, and SHALL stop only through an explicit cancel.

#### Scenario: A tab task is started
- **WHEN** a caller uses the default presentation
- **THEN** the task opens a tab

#### Scenario: An on-demand task is started
- **WHEN** a caller uses `presentation: "on-demand"`
- **THEN** no tab opens and the task runs headlessly

### Requirement: Task notifications are configurable

The API SHALL support `notify: "always"`, `"when-hidden"`, and `"none"` for waiting notices. Waiting notices SHALL be shown only while a task is waiting, and `none` SHALL suppress them. Terminal notices SHALL be controlled separately by `terminalNotify`.

#### Scenario: Waiting notices are hidden
- **WHEN** a waiting task uses `notify: "none"`
- **THEN** Agent Bridge does not show a waiting notice

#### Scenario: Waiting notices show only when hidden
- **WHEN** a waiting task uses `notify: "when-hidden"` and its view is active
- **THEN** Agent Bridge does not show a waiting notice

### Requirement: Task prompts are passed through unchanged

`runTask()` SHALL send the request's `prompt` to the agent as text without expanding wiki links, `$skill` tokens, or other prompt syntax. Skill selection SHALL be the agent's responsibility; for Codex, `$skill-name` in the prompt is the supported convention. An API task SHALL NOT attach note resources from its prompt.

#### Scenario: The prompt contains a wiki link

- **WHEN** a caller starts a task whose prompt contains `[[Note]]`
- **THEN** the text is sent unchanged and no note resource is attached

#### Scenario: The prompt contains a skill token

- **WHEN** a caller starts a task whose prompt contains `$openspec`
- **THEN** the token is sent unchanged and the agent decides whether to use that skill

### Requirement: Task progress excludes agent plans

Public task state SHALL report progress through `status`, `currentTool`, and `pending`. ACP plan updates SHALL NOT add plan-derived progress. Background tool calls listed by `state_update.background` SHALL NOT appear as `currentTool`, listing background work SHALL NOT change task status or extend the foreground turn, and task state or results SHALL NOT add background data. Callers needing step-level or background progress SHALL track their own data.

#### Scenario: The agent reports a plan

- **WHEN** the agent sends an ACP plan update during a task
- **THEN** the task state remains limited to status, current tool, and pending action, with no plan entries exposed

#### Scenario: The task completes

- **WHEN** a task ends after the agent reported a plan
- **THEN** the result contains the terminal outcome and final assistant text without plan-derived progress

#### Scenario: A background tool call is not current task progress

- **WHEN** the task's session reports a tool call in `state_update.background` and no foreground tool is active
- **THEN** the task state has no `currentTool` for that background tool call and its state and result contain no background entries or fields

#### Scenario: Foreground and background tools are both active

- **WHEN** a foreground tool and a background tool call are active at the same time
- **THEN** `currentTool` reports the foreground tool only

#### Scenario: Background work outlives the task turn

- **WHEN** the foreground turn becomes idle while the session still lists background work and the prompt has completed normally
- **THEN** the task completes with the foreground turn's result without waiting for the background work and without adding background data to the result

### Requirement: Task failures expose a stable reason

Task state and results SHALL expose an optional `failureReason` when the terminal status is `error`. The value SHALL be one of `needs-input`, `permission-unavailable`, `agent-error`, `connection-lost`, or `unknown`. State and result SHALL carry the same reason. Completed and cancelled tasks SHALL NOT carry a failure reason.

#### Scenario: A task ends with an error

- **WHEN** a task ends with `status: "error"`
- **THEN** its state and result include a `failureReason` from the documented set

#### Scenario: A task completes

- **WHEN** a task ends with `status: "completed"`
- **THEN** its state and result do not include `failureReason`

#### Scenario: A task is cancelled

- **WHEN** a task ends with `status: "cancelled"`
- **THEN** its state and result do not include `failureReason`

### Requirement: Terminal notices are opt-in

The API SHALL show a terminal notice for `completed` or `error` tasks only when `terminalNotify` is `always`, or when it is `when-hidden` and the task view is not active at the terminal transition. `none` SHALL suppress terminal notices. Cancelled tasks SHALL never produce one. Each task SHALL produce at most one terminal notice. The notice SHALL be time-limited and include the task title and terminal status.

#### Scenario: A completed task uses always
- **WHEN** a task completes with `terminalNotify: "always"`
- **THEN** Agent Bridge shows one terminal notice even when the task view is active

#### Scenario: An error task is hidden
- **WHEN** a task ends with `error` and `terminalNotify: "when-hidden"` while its view is not active
- **THEN** Agent Bridge shows one terminal notice including the failure reason

#### Scenario: A terminal task is visible
- **WHEN** a task ends with `terminalNotify: "when-hidden"` while its view is active
- **THEN** Agent Bridge does not show a terminal notice

#### Scenario: Terminal notices are disabled
- **WHEN** a task ends with `terminalNotify: "none"`
- **THEN** Agent Bridge does not show a terminal notice

#### Scenario: A task is cancelled
- **WHEN** a task ends as `cancelled` with `terminalNotify: "always"`
- **THEN** Agent Bridge does not show a terminal notice

#### Scenario: A terminal task is observed again
- **WHEN** the terminal task is re-rendered or the active note changes
- **THEN** Agent Bridge does not show a second terminal notice for that task

### Requirement: Plugin API errors are English

Errors returned through the plugin API SHALL be English regardless of the interface language. This includes `AgentBridgeApiError` messages, task request validation, and task configuration errors.

#### Scenario: An English interface rejects a request

- **WHEN** an English interface rejects an invalid task request
- **THEN** the API error is English

#### Scenario: A Japanese interface rejects a request

- **WHEN** a Japanese interface rejects an invalid task request
- **THEN** the API error is still English
