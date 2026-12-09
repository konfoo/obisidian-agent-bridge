# plugin-task-api Specification

## Purpose

Defines the public API that other plugins use to start and manage agent tasks, including request validation, handles, state, results, ownership, and lifecycle controls.

## Requirements

### Requirement: The API exposes a version and capabilities

The plugin SHALL expose a versioned API with capability flags for tasks, progress, permissions, workspace override, task config, multiple tasks, on-demand tasks, and auto approval.

#### Scenario: A caller checks the API
- **WHEN** a caller reads the API version and capabilities
- **THEN** it sees version `1` and the supported capability flags

### Requirement: Task requests are validated before starting

`runTask()` SHALL require a non-empty prompt and SHALL reject invalid request fields with `AgentBridgeApiError` code `invalid-request`. Startup failures SHALL use code `failed`.

#### Scenario: The prompt is empty
- **WHEN** a caller requests a task with an empty prompt
- **THEN** the call rejects with `invalid-request`

#### Scenario: The task cannot start
- **WHEN** the task controller or view cannot be started
- **THEN** the call rejects with `failed`

### Requirement: Task requests have stable fields and defaults

A task request SHALL support `title`, `owner`, `presentation`, `notify`, `approval`, `workspace`, `config`, and `metadata`. `presentation` SHALL default to `tab`, `notify` to `when-hidden`, and `approval` to `manual`.

#### Scenario: The caller omits optional fields
- **WHEN** a caller starts a task with only a prompt
- **THEN** the task opens a tab, uses `when-hidden` notices, and waits for permissions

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

The API SHALL support `notify: "always"`, `"when-hidden"`, and `"none"`. Notices SHALL be shown only while a task is waiting, and `none` SHALL suppress them.

#### Scenario: Waiting notices are hidden
- **WHEN** a waiting task uses `notify: "none"`
- **THEN** Agent Bridge does not show a waiting notice

#### Scenario: Waiting notices show only when hidden
- **WHEN** a waiting task uses `notify: "when-hidden"` and its view is active
- **THEN** Agent Bridge does not show a waiting notice
