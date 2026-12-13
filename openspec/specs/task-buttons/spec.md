# task-buttons Specification

## Purpose

Defines how users place task buttons in notes, what those buttons execute, how they display task state, and how the task-button creation command works.

## Requirements

### Requirement: Note buttons are declared in agent-bridge blocks

The plugin SHALL render an `agent-bridge` Markdown code block as a task button when it contains valid YAML. The block SHALL require `type: button`, `text`, and `prompt`.

#### Scenario: A valid button block is rendered
- **WHEN** a note contains a valid `agent-bridge` button block
- **THEN** the plugin renders a button with the given label

#### Scenario: The block is invalid
- **WHEN** the YAML is malformed or a required field is missing
- **THEN** the plugin renders an inline error instead of a button

### Requirement: Button blocks support task options

A button block SHALL support an optional `id`, `title`, `workspace`, `context: hosting`, and `config`. It SHALL reject `mode` and `collaboration_mode` overrides.

#### Scenario: The block sets a custom workspace
- **WHEN** a button block uses `configured`, `vault`, or `{ cwd }`
- **THEN** the started task uses that workspace

#### Scenario: The block sets a locked config
- **WHEN** a button block config contains `mode` or `collaboration_mode`
- **THEN** the block is rejected with an inline error

### Requirement: Note buttons cannot request auto approval

The button block parser SHALL reject an `approval` field. Auto approval is available only through the public plugin API.

#### Scenario: A button block contains approval
- **WHEN** an `agent-bridge` block contains `approval`
- **THEN** the block is rejected with an inline error

### Requirement: Buttons start and track tasks

Clicking a button SHALL start a task with the block prompt, title (falling back to the button text), workspace, config, and optional hosting note. While the task runs, the button SHALL be disabled. A waiting button SHALL focus the task. A terminal button SHALL start a new task when clicked.

#### Scenario: The task is running
- **WHEN** a button's task is `starting` or `running`
- **THEN** the button is disabled and shows a running label

#### Scenario: The task is waiting
- **WHEN** a button's task is `waiting`
- **THEN** clicking the button focuses the task instead of starting another one

### Requirement: Button state survives note re-rendering

The plugin SHALL associate a rendered button with its active task so that re-rendering the note reattaches to the same task and reflects its current state. This state SHALL be in memory only and SHALL reset when the plugin reloads.

#### Scenario: The note is re-rendered
- **WHEN** a note with an active task button is re-rendered
- **THEN** the button shows the existing task's live state

### Requirement: Hosting note context can be attached

A button block with `context: hosting` SHALL attach the note that contains the button. If the note cannot be read, the plugin SHALL show an error and SHALL not start the task.

#### Scenario: The hosting note is available
- **WHEN** the user clicks a hosting-context button
- **THEN** the note content is included with the task prompt

#### Scenario: The hosting note cannot be read
- **WHEN** the plugin cannot read the hosting note
- **THEN** the button shows an error and starts no task

### Requirement: Task buttons can be created from the command palette

The plugin SHALL provide a command that opens a task-button modal, prefilled with the editor selection, and inserts a generated `agent-bridge` block at the cursor. The modal SHALL validate text, prompt, workspace, and config.

#### Scenario: The user creates a task button
- **WHEN** the user submits valid modal fields
- **THEN** the plugin inserts a fenced `agent-bridge` block and reports success

#### Scenario: The config is invalid
- **WHEN** the modal contains an invalid config line or a locked key
- **THEN** the plugin reports the error and inserts nothing

### Requirement: Generated button IDs are stable and unique

The creation command SHALL generate an ID in the form `task-<time>-<sequence>-<random>` and write it into the block once. The task ID itself SHALL remain a separate internal UUID.

#### Scenario: A button is created
- **WHEN** the user creates a task button
- **THEN** the inserted block contains a generated `id`

### Requirement: Button prompts are passed through unchanged

A button block's `prompt` SHALL be sent to the agent as text without expanding `$skill` tokens, wiki links, or other prompt syntax. The plugin SHALL NOT attach notes linked from the prompt. Only `context: hosting` SHALL attach the note that contains the button.

#### Scenario: A button prompt contains a skill token

- **WHEN** a button block prompt contains `$openspec`
- **THEN** the token is sent unchanged and the agent decides whether to use that skill

#### Scenario: A button prompt contains a wiki link

- **WHEN** a button block prompt contains `[[Note]]`
- **THEN** the link is sent as literal text and the linked note is not attached

#### Scenario: A button uses hosting context

- **WHEN** a button block sets `context: hosting`
- **THEN** the note that contains the button is attached as before

### Requirement: Button-block errors follow the interface language

Validation errors shown for an `agent-bridge` button block SHALL use the interface language. The parser SHALL return stable error codes, and the note renderer SHALL format them.

#### Scenario: A button block is invalid in an English interface

- **WHEN** an English interface renders an invalid button block
- **THEN** the error is English

#### Scenario: A button block is invalid in a Japanese interface

- **WHEN** a Japanese interface renders an invalid button block
- **THEN** the error is Japanese

#### Scenario: The parser is used without a renderer

- **WHEN** a caller parses a button block
- **THEN** it receives an error code rather than localized text
