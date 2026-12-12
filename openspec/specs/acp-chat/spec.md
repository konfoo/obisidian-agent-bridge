# acp-chat Specification

## Purpose

Defines the chat client that connects Obsidian to an ACP v2 agent and presents streamed responses, tool activity, permissions, session configuration, subagents, and connection recovery.

## Requirements

### Requirement: The chat client connects to an ACP v2 agent

The plugin SHALL start the configured agent over stdio and SHALL reject agents that do not negotiate ACP v2. The configured executable, arguments, environment, and working directory SHALL be used for the connection.

#### Scenario: A v2 agent connects
- **WHEN** the agent negotiates ACP v2
- **THEN** the chat becomes ready and displays the agent name and version

#### Scenario: A v1 agent connects
- **WHEN** the agent negotiates a protocol other than v2
- **THEN** the chat reports that an ACP v2 agent is required

### Requirement: Assistant output is streamed into the chat

The chat SHALL render streamed assistant text as Markdown and SHALL preserve message boundaries. Tool calls SHALL be shown as activity, including diffs and terminal output when provided.

#### Scenario: The agent streams an answer
- **WHEN** assistant text chunks arrive
- **THEN** the chat renders them incrementally as Markdown

#### Scenario: A tool returns output
- **WHEN** a tool call reports terminal output or a diff
- **THEN** the chat displays that output with the tool call

### Requirement: Permission requests are answered in chat

The chat SHALL display permission requests with their available options and SHALL send the selected option back to the agent. It MUST NOT approve permissions without user action in manual mode.

#### Scenario: A permission request arrives
- **WHEN** the agent asks for permission
- **THEN** the chat shows the request and its allow/reject options

#### Scenario: The user rejects a request
- **WHEN** the user selects a reject option
- **THEN** the agent receives the rejection

### Requirement: Elicitation forms are presented in chat

The chat view SHALL present a form when the session receives a supported elicitation request. The form SHALL show the request message and fields, and SHALL send an accept, decline, or cancel response to the agent.

#### Scenario: An elicitation arrives
- **WHEN** the agent requests structured input in a chat
- **THEN** the chat opens a form with the request fields

#### Scenario: The user accepts the form
- **WHEN** the user submits valid answers
- **THEN** the agent receives an `accept` response with the answers

#### Scenario: The user declines or cancels
- **WHEN** the user chooses to decline or cancel the form
- **THEN** the agent receives the corresponding response

### Requirement: Required elicitation fields are validated

The form SHALL keep itself open and identify missing required fields when the user submits without answering them.

#### Scenario: A required field is empty
- **WHEN** the user submits a form with an unanswered required field
- **THEN** the form stays open and shows which fields are required

### Requirement: Disappearing elicitations dismiss the form safely

When an elicitation disappears from the session because of cancellation, reconnect, session change, or view close, the form SHALL close without sending an answer.

#### Scenario: The turn is cancelled while the form is open
- **WHEN** the pending elicitation is cleared by the controller
- **THEN** the form closes without submitting a response

#### Scenario: The user closes the chat view
- **WHEN** the chat view closes while the form is open
- **THEN** the form closes without submitting a response

### Requirement: Session config options are available in the composer

The chat SHALL display the agent's advertised config options and SHALL apply changes to the current session. When the agent advertises initial session options, configured defaults SHALL be applied when a session is created.

#### Scenario: The agent advertises a model selector
- **WHEN** the user changes the model
- **THEN** the session uses the new model and the available options are refreshed

#### Scenario: The agent changes a config option
- **WHEN** the agent reports a config update
- **THEN** the chat reflects the new current values

### Requirement: The chat recovers from connection loss

When the connection is lost, the chat SHALL attempt automatic reconnect when enabled, SHALL restore the previous session when possible, and SHALL distinguish inputs whose delivery is unknown.

#### Scenario: The connection drops during a turn
- **WHEN** the agent process exits unexpectedly
- **THEN** the chat reports the loss and attempts to reconnect

#### Scenario: An input was sent but not confirmed
- **WHEN** the connection is restored after an unconfirmed input
- **THEN** the chat lets the user resend or discard it

### Requirement: Subagent sessions are visible and controllable

The chat SHALL show subagent sessions announced by the agent, including their status and current activity. When the agent advertises cancellation for a child, the user SHALL be able to stop it.

#### Scenario: A subagent starts
- **WHEN** the agent announces a child session
- **THEN** the chat shows the child's title, status, and activity

#### Scenario: The user stops a subagent
- **WHEN** the user cancels a cancellable child
- **THEN** the plugin requests cancellation for that child session

### Requirement: Commands and skills are available from the composer

The chat SHALL expose agent-provided slash commands and supported skills in the composer and SHALL send the selected command or skill as part of the prompt.

#### Scenario: The agent advertises slash commands
- **WHEN** the user types `/`
- **THEN** the chat lists the agent's available commands

#### Scenario: The user selects a skill
- **WHEN** the agent supports structured skill blocks
- **THEN** the selected skill is included in the prompt

### Requirement: Input can be queued or steered while work is running

While foreground work is active, the chat SHALL either steer the input into the running turn or queue it for the next turn, according to the user's choice and agent support.

#### Scenario: The user sends while the agent is running
- **WHEN** the user sends another message during a turn
- **THEN** the chat reports whether it was steered, started a new turn, or queued

### Requirement: Connection and authentication state are visible

The chat SHALL show connecting, running, waiting, idle, disconnected, replaying, and unauthenticated states. When authentication is required, it SHALL guide the user to the existing external login.

#### Scenario: The agent is not authenticated
- **WHEN** the agent reports an authentication requirement
- **THEN** the chat shows an external-login hint and does not start a login flow


### Requirement: Elicitation forms are inline in the chat

The chat SHALL render elicitation forms inside the conversation view rather than in a separate modal window. The form SHALL remain usable while the conversation is visible.

#### Scenario: An elicitation arrives
- **WHEN** the agent requests structured input
- **THEN** the form appears inline in the chat

#### Scenario: The user scrolls the chat
- **WHEN** the inline form is open
- **THEN** the form remains part of the chat layout

### Requirement: Long forms are split by height

The inline form SHALL show all fields when they fit within the height budget. When they do not fit, the form SHALL split fields into steps whose target height is approximately 28% of the viewport, with a maximum card height of approximately 50% of the viewport.

#### Scenario: A short form fits
- **WHEN** the fields fit within the card height budget
- **THEN** all fields are shown without step navigation

#### Scenario: A long form does not fit
- **WHEN** the fields exceed the card height budget
- **THEN** the form shows a subset of fields per step and provides Back and Next actions

### Requirement: Long forms provide a review step

When the form is split into steps, the final step SHALL review the answers and allow the user to return to earlier steps before submitting.

#### Scenario: The user reaches the end
- **WHEN** the user advances past the last field step
- **THEN** the form shows a review of the answers

#### Scenario: The user changes an answer
- **WHEN** the user returns from review to an earlier step
- **THEN** the form restores the entered values

### Requirement: Required fields are validated at step boundaries

The form SHALL validate required fields when advancing a step and again before submitting. Invalid submission SHALL keep the form open and identify the missing fields.

#### Scenario: A required field is empty
- **WHEN** the user advances with an unanswered required field
- **THEN** the form stays on that step and shows an error

#### Scenario: Review finds a missing field
- **WHEN** the user submits from review with a missing required field
- **THEN** the form moves to the relevant step and shows the error

### Requirement: The inline form can be collapsed

The form SHALL provide a collapse and restore control. Collapsing SHALL keep the current question visible and SHALL show how many answers have been entered.

#### Scenario: The user collapses the form
- **WHEN** the user activates collapse
- **THEN** the fields are hidden but the current question and answered count remain visible

#### Scenario: The user restores the form
- **WHEN** the user activates restore
- **THEN** the fields and entered values return

### Requirement: Multiple elicitation requests are sequential

When more than one elicitation is queued, the chat SHALL show one form at a time and SHALL display progress such as `1 / N`. Answering the current request SHALL advance to the next request.

#### Scenario: Two elicitations are queued
- **WHEN** the second request arrives while the first is open
- **THEN** the chat shows `1 / 2` and continues with the first form

#### Scenario: The first request is answered
- **WHEN** the user submits or declines the first form
- **THEN** the next request becomes the active form

### Requirement: Inline height changes preserve the chat position

When the inline form appears, changes step, collapses, restores, or closes, the chat SHALL preserve the visible conversation position. Users at the bottom SHALL remain at the bottom; users reading earlier messages SHALL remain anchored to the same content.

#### Scenario: The user is at the bottom
- **WHEN** the form changes height
- **THEN** the chat remains scrolled to the bottom

#### Scenario: The user is reading earlier messages
- **WHEN** the form changes height
- **THEN** the visible earlier messages remain in place

### Requirement: Inline forms do not introduce horizontal shift

The inline form and its height changes SHALL NOT change the chat content width or introduce horizontal scrolling. Long labels and values SHALL wrap within the card.

#### Scenario: The form appears
- **WHEN** the inline form is shown
- **THEN** the chat content width remains stable

#### Scenario: A label is long
- **WHEN** a field label or value is longer than the card width
- **THEN** it wraps without horizontal scrolling
