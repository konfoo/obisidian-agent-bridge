# plugin-task-api Specification

## Purpose

Defines the public API that other plugins use to start and manage agent tasks, including request validation, handles, state, results, ownership, and lifecycle controls.

## Requirements

### Requirement: The API exposes a version and capabilities

The Agent Bridge plugin SHALL expose a versioned API on its plugin instance with capability flags for tasks, progress, permissions, workspace override, task config, multiple tasks, on-demand tasks, auto approval, failure reasons, terminal notifications, and plugin-scoped tasks.

#### Scenario: A caller checks the API
- **WHEN** another plugin reads the Agent Bridge plugin API
- **THEN** it sees version `1` and the supported capability flags, including `pluginScopedTasks: true`, `failureReasons: true`, and `terminalNotifications: true`

### Requirement: Task requests are validated before starting

`runTask()` SHALL require a non-empty prompt and SHALL reject invalid request fields with `AgentBridgeApiError` code `invalid-request`. Startup failures SHALL use code `failed`.

#### Scenario: The prompt is empty
- **WHEN** a caller requests a task with an empty prompt
- **THEN** the call rejects with `invalid-request`

#### Scenario: The task cannot start
- **WHEN** the task controller or view cannot be started
- **THEN** the call rejects with `failed`

### Requirement: Task requests have stable fields and defaults

A task request SHALL support `title`, `presentation`, `notify`, `terminalNotify`, `approval`, `workspace`, `config`, and `metadata`. A task request SHALL NOT support `owner`. `presentation` SHALL default to `tab`, `notify` to `when-hidden`, `terminalNotify` to `none`, and `approval` to `manual`.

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

### Requirement: The API is scoped to the calling plugin

The public API SHALL expose only `version`, `capabilities`, and `forPlugin(plugin)`. `forPlugin()` SHALL use `plugin.manifest.id` as the scope owner and SHALL reject a missing or empty manifest id with `invalid-request`. The API SHALL NOT expose root task operations, owner-taking task operations, or a script-global task API.

#### Scenario: A plugin obtains its scope
- **WHEN** another plugin calls `forPlugin(this)`
- **THEN** it receives an API scope whose operations use its `manifest.id` as the owner

#### Scenario: A plugin identity is invalid
- **WHEN** `forPlugin()` receives an object with a missing or empty manifest id
- **THEN** the call rejects with `invalid-request`

#### Scenario: Legacy entry points are absent
- **WHEN** another plugin inspects the Agent Bridge plugin API or the window global
- **THEN** the root API has no task operations or owner-taking methods, and `window.agentBridgeApi` is not exposed

### Requirement: Plugin scopes isolate task operations

An API scope SHALL set each new task's owner to its manifest id and SHALL reject an explicit `owner` field in a task request. Its `getTask()`, `listTasks()`, `cancelTask()`, and `cancelAll()` operations SHALL affect only tasks with that owner, treating a task outside the scope as unknown. `cancelTask()` SHALL reject an unknown or out-of-scope task id with `not-found`.

#### Scenario: A scoped task inherits the plugin owner
- **WHEN** a plugin starts a task through its API scope
- **THEN** the task owner is that plugin's `manifest.id`

#### Scenario: A scoped request supplies an owner
- **WHEN** `runTask()` is called through an API scope with an explicit `owner` field
- **THEN** the call rejects with `invalid-request`

#### Scenario: A plugin lists its tasks
- **WHEN** a plugin calls `listTasks()` through its API scope
- **THEN** only tasks owned by its `manifest.id` are returned

#### Scenario: A plugin looks up another plugin's task
- **WHEN** a plugin calls `getTask()` with a task id owned by another plugin
- **THEN** it receives `undefined`

#### Scenario: A plugin cancels another plugin's task
- **WHEN** a plugin calls `cancelTask()` with a task id owned by another plugin
- **THEN** the call rejects with `not-found` and the task is not cancelled

#### Scenario: A plugin cancels an unknown task
- **WHEN** a plugin calls `cancelTask()` with a task id that does not exist
- **THEN** the call rejects with `not-found`

#### Scenario: A plugin cancels all of its tasks
- **WHEN** a plugin calls `cancelAll()` through its API scope
- **THEN** every non-terminal task owned by its `manifest.id` is cancelled and tasks owned by other plugins are unchanged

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

### Requirement: Waiting notices update in place

While a task remains waiting, Agent Bridge SHALL keep one waiting notice per task and update its pending content in place when the pending title or message changes. Synchronization with unchanged content SHALL leave the existing notice untouched. The notice SHALL still be hidden when the task leaves waiting, when `notify` is `none`, or when `when-hidden` applies and the task view is active.

#### Scenario: Pending content changes while waiting
- **WHEN** the pending title or message changes for a task that already has a waiting notice
- **THEN** the existing notice is updated in place and is not hidden or replaced by a new notice

#### Scenario: Pending content length changes greatly while waiting
- **WHEN** the pending title or message changes from short text to over-limit long text, or from over-limit long text back to short text, for a task that already has a waiting notice
- **THEN** the existing notice is updated in place with the bounded display text and is not hidden, resized, or replaced by a new notice

#### Scenario: Unchanged synchronization leaves the notice untouched
- **WHEN** task subscription or active-view synchronization runs with the same waiting state and notice content
- **THEN** the existing waiting notice remains visible without being hidden, updated, or recreated

#### Scenario: Waiting ends
- **WHEN** a task with a waiting notice stops waiting
- **THEN** Agent Bridge hides the waiting notice

#### Scenario: Waiting notice is suppressed
- **WHEN** a waiting task uses `notify: "none"`
- **THEN** Agent Bridge does not show a waiting notice

#### Scenario: Waiting notices show only when hidden without dismissal
- **WHEN** a waiting task using `notify: "when-hidden"` becomes the active view and later becomes hidden again without the notice being opened
- **THEN** Agent Bridge hides the notice while active and shows it again when hidden

### Requirement: Waiting notice text is bounded

Waiting notices SHALL limit notice display text to 60 Unicode code points for the task name, 80 for the pending title, and 120 for the pending message. When the display value exceeds its limit, Agent Bridge SHALL truncate it and append a trailing `…` counted within the limit. Truncation SHALL apply only to the notice display and SHALL NOT modify the full task, pending, or API values.

#### Scenario: Display text is at the limit
- **WHEN** the task name, pending title, or pending message is exactly 60, 80, or 120 Unicode code points
- **THEN** the notice display text includes that full value without an ellipsis

#### Scenario: Display text exceeds the limit
- **WHEN** the task name, pending title, or pending message is longer than its display limit
- **THEN** the notice display text includes at most that many Unicode code points including a trailing `…`

#### Scenario: Truncation does not split Unicode code points
- **WHEN** text containing surrogate-pair characters such as emoji exceeds its display limit
- **THEN** the notice truncates by Unicode code points without producing an unpaired surrogate

#### Scenario: Underlying task values stay complete
- **WHEN** a waiting task has over-limit task name or pending text
- **THEN** the notice displays the bounded text while the task snapshot and pending action keep the full values

### Requirement: Waiting notices have fixed dimensions

Waiting notices SHALL have a fixed outer size of 320 by 116 CSS pixels regardless of displayed text, wrapping, line breaks, or in-place content updates. The task title and open button SHALL remain visible. Pending content that does not fit within the available area SHALL be clipped vertically rather than resizing the notice, and SHALL NOT cause horizontal overflow. Long unbroken pending text SHALL wrap within the notice width before any vertical clipping.

#### Scenario: Notice dimensions stay fixed across content changes
- **WHEN** waiting notice pending content changes between short and long text, including line breaks and unbroken tokens
- **THEN** the outer notice remains 320 by 116 CSS pixels and is not resized or recreated

#### Scenario: Overflowing notice content is clipped without resizing
- **WHEN** bounded pending content exceeds its available two or three lines
- **THEN** the excess text is hidden, the outer notice remains 320 by 116 CSS pixels, and the title and open button remain visible

#### Scenario: Long unbroken text wraps within the fixed width
- **WHEN** the notice displays an over-limit pending message containing an unbroken token
- **THEN** the text wraps within the notice width without horizontal overflow and is clipped vertically only if it exceeds its available lines

### Requirement: Waiting notices use a four-line title and content budget

Waiting notices SHALL show the task title and pending content in a fixed four-line area using a common line height. The title SHALL be limited to at most two displayed lines. A one-line title SHALL leave three lines for pending content, and a two-line title SHALL leave two lines for pending content.

#### Scenario: One-line title shows three content lines
- **WHEN** the task title fits on one displayed line
- **THEN** the title occupies one line and pending content has three lines available within the fixed four-line area

#### Scenario: Two-line title shows two content lines
- **WHEN** the task title wraps to two displayed lines
- **THEN** the title occupies two lines and pending content has two lines available within the fixed four-line area

#### Scenario: Title is limited to two lines
- **WHEN** the bounded task title would wrap beyond two displayed lines
- **THEN** the notice displays at most two title lines while the open button remains visible

### Requirement: Opening a waiting notice dismisses it

Activating the open button on a waiting notice SHALL call the task's `focus()` and hide the notice. The notice SHALL remain dismissed for that pending action across subscription and active-view resynchronization, including with `notify: "always"`. A new pending action or a new waiting episode SHALL be eligible to show a notice again according to `notify`.

#### Scenario: Open button focuses and hides
- **WHEN** the user activates the open button on a waiting notice
- **THEN** Agent Bridge calls `focus()` and hides the notice

#### Scenario: Resynchronization does not recreate an opened notice
- **WHEN** synchronization runs after the open button was activated while the task is still waiting for the same pending action
- **THEN** Agent Bridge does not show the waiting notice again

#### Scenario: Always mode does not recreate an opened notice
- **WHEN** a task using `notify: "always"` has its waiting notice opened and active-view or subscription synchronization runs for the same pending action
- **THEN** the opened notice is not recreated

#### Scenario: New pending action shows a notice again
- **WHEN** an opened waiting task receives a different pending action
- **THEN** Agent Bridge evaluates `notify` and shows a new waiting notice when eligible

#### Scenario: New waiting episode shows a notice again
- **WHEN** a task that dismissed a waiting notice stops waiting and later waits again
- **THEN** Agent Bridge evaluates `notify` and shows a new waiting notice when eligible

### Requirement: API type definitions are published with releases

Agent Bridge SHALL generate a self-contained, type-only `agent-bridge-api.d.ts` from its public API types and publish it as a GitHub Release asset. The file SHALL declare the public API surface without imports from repository internals or external packages and SHALL NOT declare runtime values or classes.

#### Scenario: A release publishes the declarations
- **WHEN** Agent Bridge verifies and publishes a release tag
- **THEN** the release assets include a non-empty `agent-bridge-api.d.ts`

#### Scenario: A developer compiles against the published declarations
- **WHEN** another plugin typechecks using only the published `agent-bridge-api.d.ts`
- **THEN** it can use the root API, plugin-scoped API, task request, handle, state, result, capability, and error types without Agent Bridge source files

#### Scenario: The declarations are type-only and self-contained
- **WHEN** the generated declaration file is inspected
- **THEN** it contains no imports from Agent Bridge internals or external packages and declares no runtime values or classes

#### Scenario: Runtime declarations are rejected by generation
- **WHEN** the public API type source contains a runtime value or class declaration
- **THEN** type-definition generation fails instead of publishing a mixed declaration file

#### Scenario: The declarations match the public API
- **WHEN** type definitions are generated from the current public API source
- **THEN** the result declares the current public API types, including the root API, plugin-scoped API, capabilities, handles, request/state/result types, and error type

### Requirement: API errors are checked structurally

The public `AgentBridgeApiError` type SHALL be an interface with `name: "AgentBridgeApiError"` and `code: AgentBridgeApiErrorCode`, and API failures SHALL expose a matching runtime `name` and `code`. Consumers SHALL be able to detect API errors from an `unknown` value without importing a runtime class or using `instanceof`.

#### Scenario: An API failure carries the structural error fields
- **WHEN** an API operation throws or rejects with an API error
- **THEN** the value is an `Error` whose `name` is `"AgentBridgeApiError"` and whose `code` is the expected API error code

#### Scenario: A consumer narrows an API error without a runtime import
- **WHEN** a consumer checks an `unknown` error's `name` and `code` with the documented type guard
- **THEN** TypeScript narrows the value to `AgentBridgeApiError` and exposes its `code`

#### Scenario: The published error type requires no runtime class
- **WHEN** the generated `agent-bridge-api.d.ts` is inspected
- **THEN** it declares `AgentBridgeApiError` as an interface and declares no `AgentBridgeApiError` class or value
