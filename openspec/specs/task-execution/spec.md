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
