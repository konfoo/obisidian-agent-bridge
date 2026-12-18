# task-execution Specification

## Purpose

Defines how API-created tasks execute when the caller requests unattended operation, including permission handling, question handling, and the observable task state.

## Requirements

### Requirement: Task approval mode is selected per task

The public task request SHALL accept `approval` with the values `manual` and `auto`. When omitted, `approval` MUST default to `manual`.

#### Scenario: Manual approval is the default
- **WHEN** a caller starts a task without `approval`
- **THEN** the task uses `manual` approval and permission requests wait for the user

#### Scenario: Auto approval is requested
- **WHEN** a caller starts a task with `approval: "auto"`
- **THEN** the task uses auto approval for permission requests

### Requirement: Auto approval selects only one-time permissions

In `auto` approval, the task SHALL select a permission option whose `kind` is `allow_once`. It MUST NOT select `allow_always`, and it MUST NOT choose an option by a hard-coded `optionId`.

#### Scenario: A one-time allow option is available
- **WHEN** an auto-approval task receives a permission request with an `allow_once` option
- **THEN** the task selects that option without showing a permission prompt

#### Scenario: No one-time allow option is available
- **WHEN** an auto-approval task receives a permission request without an `allow_once` option
- **THEN** the task ends with `error` and does not select an `allow_always` option

### Requirement: Auto approval does not change the task mode

Auto approval SHALL affect only permission requests. It MUST NOT change `mode`, `collaboration_mode`, the agent sandbox, or any other session configuration.

#### Scenario: Agent offers a mode-changing permission option
- **WHEN** an auto-approval task receives an `allow_always` option that would change the agent mode
- **THEN** the task does not select that option and follows the no-one-time-option error path

### Requirement: Questions stop an auto-approval task

When an auto-approval task receives an elicitation request, the task SHALL cancel the elicitation, cancel the current turn, and end with `error`. It MUST NOT wait for an answer.

#### Scenario: Agent asks a question during an auto-approval task
- **WHEN** an auto-approval task receives an elicitation request
- **THEN** the task cancels the elicitation, stops the turn, and ends with `error`

### Requirement: Task state exposes auto-approval information

The public task state SHALL expose the selected approval mode and the number of permissions approved automatically. The task result SHALL include the title and selected option for each auto-approved permission.

#### Scenario: Auto-approved permissions are reported
- **WHEN** an auto-approval task completes after approving one or more permissions
- **THEN** its state includes `approval: "auto"` and an auto-approved count, and its result lists the auto-approved operations

### Requirement: Note button blocks cannot request auto approval

The `agent-bridge` note button block SHALL reject an `approval` field. Auto approval is available only through the public plugin API.

#### Scenario: A note button requests auto approval
- **WHEN** an `agent-bridge` button block contains `approval`
- **THEN** the block is rejected with an inline error instead of starting an auto-approval task

### Requirement: Tasks report a lifecycle status

A task SHALL begin in `starting`, move to `running` while the agent works, move to `waiting` when user action is required, and end in exactly one of `completed`, `cancelled`, or `error`.

#### Scenario: A task completes normally
- **WHEN** the agent finishes the task turn without cancellation or error
- **THEN** the task ends as `completed`

#### Scenario: A task needs permission
- **WHEN** a permission must be answered in manual mode
- **THEN** the task reports `waiting`

### Requirement: Task state exposes the current tool and pending action

The task state SHALL expose the most recent active tool call and the current permission or elicitation request when one exists.

#### Scenario: A tool is running
- **WHEN** the agent reports a tool call in `pending` or `in_progress`
- **THEN** the task state exposes that tool's title and optional kind/status

#### Scenario: A permission is pending
- **WHEN** the agent requests permission in manual mode
- **THEN** the task state exposes a `permission` pending action with optional title and message

### Requirement: Manual elicitations are answered in the task view

A manual task SHALL report `waiting` for a pending elicitation and SHALL present a form in the task chat. The selected accept, decline, or cancel response SHALL be sent to the agent. Auto-approval tasks SHALL continue to stop on elicitation.

#### Scenario: A manual task receives an elicitation
- **WHEN** a manual task receives an elicitation request
- **THEN** the task reports `waiting` and the task chat presents the form

#### Scenario: The user answers a task elicitation
- **WHEN** the user submits the form
- **THEN** the task sends the response and resumes

#### Scenario: An auto-approval task receives an elicitation
- **WHEN** an auto-approval task receives an elicitation
- **THEN** the task cancels it and ends with `error`

### Requirement: Task results contain the final assistant response

The task result SHALL include the final assistant message, session identifier when available, stop reason when available, and any error. The result promise SHALL resolve exactly once.

#### Scenario: The agent produces a final message
- **WHEN** the task finishes after an assistant message
- **THEN** the result text is the last assistant message, trimmed

#### Scenario: The task fails
- **WHEN** the task ends with `error`
- **THEN** the result resolves with `status: "error"` and an error message

### Requirement: Task config overrides are applied and reported

A task SHALL apply supported ACP config overrides and SHALL record requested, applied, and ignored config IDs. A task MUST reject `mode` and `collaboration_mode` overrides.

#### Scenario: A supported config override is applied
- **WHEN** a task requests an available model or reasoning option
- **THEN** the result reports the applied config value

#### Scenario: A locked config override is requested
- **WHEN** a task requests `mode` or `collaboration_mode`
- **THEN** the task is rejected before the prompt is sent

### Requirement: Task note context is delivered with the prompt

When a task includes a hosting note context, the note content SHALL be delivered as an embedded resource when the agent supports it, or appended to the prompt otherwise.

#### Scenario: The agent supports embedded context
- **WHEN** a task includes a hosting note and the agent supports embedded resources
- **THEN** the note is sent as a resource block with its path and content

### Requirement: Task cancellation and view ownership are distinct

An explicit `cancel()` SHALL stop the task and produce `cancelled`. Closing a tab-presentation task view SHALL cancel the task. Closing an on-demand task view SHALL only detach the view and leave the task running.

#### Scenario: A tab task view is closed
- **WHEN** the user closes the chat tab of a `tab` task
- **THEN** the task ends as `cancelled`

#### Scenario: An on-demand task view is closed
- **WHEN** the user closes a focused view of an `on-demand` task
- **THEN** the task continues running and can be focused again

### Requirement: Task modes remain fixed

A task SHALL use the plugin's configured defaults for `mode` and `collaboration_mode`. Neither auto approval nor a per-task config override SHALL change those values.

#### Scenario: A task starts
- **WHEN** a task is created
- **THEN** it uses the configured default mode and collaboration mode

#### Scenario: Auto approval is active
- **WHEN** an auto-approval task receives a mode-changing permission option
- **THEN** the task does not change its mode

### Requirement: Failure causes map to stable reasons

A task that ends with `status: "error"` SHALL report the cause as `needs-input` when an auto-approval task stops on elicitation, `permission-unavailable` when no `allow_once` option exists, `agent-error` when the agent reports an error or an error stop reason, `connection-lost` when the agent process or connection fails, and `unknown` for any other error.

#### Scenario: An auto-approval task receives a question

- **WHEN** an auto-approval task receives an elicitation request
- **THEN** the task ends with `error` and `failureReason: "needs-input"`

#### Scenario: An auto-approval task has no one-time permission

- **WHEN** an auto-approval task receives a permission request without an `allow_once` option
- **THEN** the task ends with `error` and `failureReason: "permission-unavailable"`

#### Scenario: The agent reports an error

- **WHEN** the agent ends the turn with an error stop reason or reports an error
- **THEN** the task ends with `error` and `failureReason: "agent-error"`

#### Scenario: The connection is lost

- **WHEN** the agent process or connection fails during a task
- **THEN** the task ends with `error` and `failureReason: "connection-lost"`

#### Scenario: An error has no specific cause

- **WHEN** a task ends with an error that is not one of the documented causes
- **THEN** the task ends with `error` and `failureReason: "unknown"`

### Requirement: Task workspace modes keep the vault usable without changing the API shape

A task SHALL resolve `workspace: "configured"` to the configured working folder, `workspace: "vault"` to the vault root, and `workspace: { cwd }` to the given folder. Whenever the resulting working folder is not the vault root, the vault root SHALL be available as an additional directory. The public request and result shapes SHALL remain unchanged.

#### Scenario: Configured task keeps intermediates outside the vault
- **WHEN** a task omits `workspace` and the configured working folder is outside the vault
- **THEN** the task uses the working folder as cwd and includes the vault root in `additionalDirectories`

#### Scenario: Vault task uses the vault root
- **WHEN** a task sets `workspace` to `vault`
- **THEN** the task uses the vault root as cwd and omits the additional vault directory

#### Scenario: Custom task folder still edits vault notes
- **WHEN** a task sets `workspace` to `{ cwd: "/tmp/project" }`
- **THEN** the task uses that folder as cwd and includes the vault root in `additionalDirectories`
