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

### Requirement: Session controls form a compact status row

The chat SHALL present advertised config options in a single compact row below the composer. The controls SHALL use a low-weight text presentation, SHALL remain on one line, and SHALL scroll horizontally when the available width is insufficient. Option descriptions SHALL be available on demand and SHALL NOT occupy a persistent description line.

#### Scenario: Several config options are advertised

- **WHEN** the agent advertises model, reasoning, permission, and collaboration options
- **THEN** the chat renders them in one compact row rather than several bordered control groups

#### Scenario: The sidebar is narrow

- **WHEN** the config row is wider than the chat view
- **THEN** the row scrolls horizontally and does not wrap into multiple lines

#### Scenario: The user inspects an option

- **WHEN** the user focuses or hovers a config control
- **THEN** its description is available as a tooltip without reserving space below the row

### Requirement: The composer prioritizes a multi-line writing area

The chat composer SHALL provide a writing area with enough minimum height for several lines of text, comfortable internal padding, and the existing maximum growth limit. Attach and send actions SHALL remain usable.

#### Scenario: The composer is empty
- **WHEN** the chat opens with an empty composer
- **THEN** the input area is visibly larger than a single-line field

#### Scenario: The user writes several lines
- **WHEN** the text grows beyond the minimum height
- **THEN** the input expands up to the existing maximum height

### Requirement: Model and reasoning use adjacent controls

When the agent advertises both model and reasoning-effort options, the chat SHALL render two adjacent compact controls, each showing its own current value. Each control SHALL open its own picker. The model picker SHALL provide a search field and show the current selection. Long model labels SHALL truncate and expose the full value in a tooltip. If only one option is advertised, the chat SHALL render only that control.

#### Scenario: Both model and reasoning are advertised

- **WHEN** the agent advertises model and reasoning options
- **THEN** the chat shows a model control and a reasoning control next to each other, not one combined label

#### Scenario: The model list is long

- **WHEN** the user opens the model picker
- **THEN** the picker provides a search field and scrollable model choices

#### Scenario: A model name is long

- **WHEN** the current model name exceeds the control width
- **THEN** the label truncates and the full value is available in a tooltip

#### Scenario: The user opens reasoning

- **WHEN** the user activates the reasoning control
- **THEN** a separate picker shows the available reasoning levels and the current value

#### Scenario: The user changes reasoning

- **WHEN** the user selects another reasoning level
- **THEN** the session uses that level and the reasoning control shows the new value

#### Scenario: Only one option is advertised

- **WHEN** the agent advertises only a model or only a reasoning option
- **THEN** the chat renders that control directly and does not show an empty control

### Requirement: Model selection continues to reasoning

After a model is selected, the chat SHALL continue to the reasoning picker when the refreshed options offer more than one reasoning level, and SHALL apply the only level directly when there is one. If the user dismisses the reasoning picker, the selected model SHALL remain in effect.

#### Scenario: The selected model has several reasoning levels

- **WHEN** the user selects a model and the refreshed options offer several reasoning levels
- **THEN** the reasoning picker opens next and the model remains selected

#### Scenario: The selected model has one reasoning level

- **WHEN** the user selects a model with only one reasoning level
- **THEN** the chat applies that level without opening another picker

#### Scenario: The user dismisses the reasoning picker

- **WHEN** the reasoning picker closes without a selection after a model change
- **THEN** the selected model remains in effect

### Requirement: Permission mode uses a preset picker

The chat SHALL render the permission `mode` option as a compact control showing the current preset. Activating it SHALL open a picker with the available presets and their descriptions. A preset that grants unrestricted access SHALL be visually marked as dangerous. Selecting a preset SHALL apply it to the current session. In a task view where the option is locked, the chat SHALL render a read-only summary with a lock indication instead of an interactive control.

#### Scenario: The user opens permission presets

- **WHEN** the user activates the permission control
- **THEN** a picker shows the presets with descriptions and the current value marked

#### Scenario: An unrestricted preset is offered

- **WHEN** the picker includes a full-access preset
- **THEN** that preset is visually marked as dangerous

#### Scenario: The user selects a permission preset

- **WHEN** the user selects another preset
- **THEN** the session uses that preset and the control shows the new value

#### Scenario: The permission option is locked

- **WHEN** a task view locks the permission option
- **THEN** the control is read-only and shows a lock indication

### Requirement: Build and Plan use a compact toggle

When the collaboration option has a small set of choices, the chat SHALL render it as a segmented control, using `Build` for the `default` value and `Plan` for the `plan` value. The current choice SHALL be marked. Selecting a choice SHALL apply it to the current session. A larger choice set SHALL use a picker instead. In a task view where the option is locked, the control SHALL be read-only with a lock indication.

#### Scenario: Build and Plan are available

- **WHEN** the collaboration option offers `default` and `plan`
- **THEN** the chat shows a `Build / Plan` segmented control with the current choice marked

#### Scenario: The user switches to Plan

- **WHEN** the user selects `Plan`
- **THEN** the session uses plan collaboration and the control marks Plan

#### Scenario: The collaboration option has many choices

- **WHEN** the collaboration option offers more than a small set of choices
- **THEN** the chat uses a picker instead of a segmented control

#### Scenario: The collaboration option is locked

- **WHEN** a task view locks the collaboration option
- **THEN** the control is read-only and shows a lock indication

### Requirement: The transcript follows new output after user input

When the user sends input while a turn is active, the chat SHALL move to the bottom and keep following new output. A dock-height change caused by the input receipt SHALL NOT restore the previous scroll position or turn follow mode off. When the user is reading earlier messages and no input is sent, dock-height changes SHALL preserve the visible anchor.

#### Scenario: The user steers an active turn

- **WHEN** the user sends an additional instruction while the agent is working
- **THEN** the transcript moves to the bottom and remains there as new output arrives

#### Scenario: The receipt chip changes the dock height

- **WHEN** the input receipt appears and the interaction dock becomes taller
- **THEN** the transcript still follows the new bottom instead of restoring the old position

#### Scenario: The user is reading earlier messages

- **WHEN** the interaction dock changes height without a new send
- **THEN** the visible earlier messages remain anchored

#### Scenario: A programmatic scroll completes

- **WHEN** the chat scrolls to the bottom itself
- **THEN** that position is used for subsequent scroll corrections

### Requirement: Inserted steer inputs render as normal user messages

When the agent echoes a steered input as a `user_message_chunk`, the chat SHALL render it as an ordinary user message and SHALL remove that input's receipt chip. Before insertion, the input SHALL remain represented by a receipt chip. Multiple receipt chips SHALL stack vertically under a compact unreflected-input heading.

#### Scenario: A steer reaches the transcript

- **WHEN** a steered input appears as a user message
- **THEN** the chat shows it like a normal user message and removes its receipt chip

#### Scenario: Several steers are in flight

- **WHEN** multiple steers are pending or in flight
- **THEN** only the ones not yet in the transcript appear as stacked chips under one heading

#### Scenario: A steer is queued

- **WHEN** an input waits for the next turn
- **THEN** its chip says it will be sent with the next turn and offers removal

#### Scenario: A steer is in flight

- **WHEN** a steer has been handed to the agent but has not appeared in the transcript
- **THEN** its chip remains visible with a sending or reflected-pending state

#### Scenario: A steer cannot be confirmed

- **WHEN** an input is unconfirmed or failed
- **THEN** its chip remains visible with a warning state and its recovery action

#### Scenario: An inserted steer is observed again

- **WHEN** the transcript re-renders after the steer was inserted
- **THEN** no duplicate chip reappears for that steer

### Requirement: Finished subagents are removed after the parent turn

When the parent turn becomes idle, the chat SHALL remove child sessions that are already idle. If a child becomes idle while the parent is already idle, that child SHALL be removed at that point. A child that is still `running` or `requires_action` SHALL remain visible. Removing a child SHALL also remove its remembered open state.

#### Scenario: The parent finishes with a finished child

- **WHEN** the parent turn becomes idle and a child is already idle
- **THEN** the child panel is removed from the chat

#### Scenario: A child finishes after the parent

- **WHEN** a child becomes idle while the parent is already idle
- **THEN** that child panel is removed immediately

#### Scenario: A child is still working

- **WHEN** the parent is idle but a child is running or requires action
- **THEN** the child remains visible and controllable

#### Scenario: The child panel is reopened

- **WHEN** a removed child is no longer in the snapshot and the note re-renders
- **THEN** no stale open state or panel remains

#### Scenario: An inserted child message exists

- **WHEN** a finished child is removed
- **THEN** its transcript is no longer rendered and the parent conversation remains unchanged

### Requirement: The toolbar status stays on one line

The chat toolbar SHALL keep its status text on a single line. When the pane is too narrow for the full text, the status SHALL truncate with an ellipsis and SHALL expose the full text as a tooltip. The toolbar action buttons SHALL remain visible and aligned on the same row.

#### Scenario: The chat pane is narrow

- **WHEN** the chat pane is narrower than the status text
- **THEN** the status truncates with an ellipsis and the toolbar keeps a single row

#### Scenario: The user wants the full status

- **WHEN** the user hovers the truncated status
- **THEN** the full status text is available as a tooltip

#### Scenario: A long agent name or approval count

- **WHEN** the status contains a long agent name, version, or approval count
- **THEN** the status still truncates instead of wrapping

### Requirement: Configuration controls remain reachable at narrow widths

The configuration row SHALL keep every control reachable. When the controls do not fit on one line, the row SHALL wrap onto additional lines instead of clipping content behind horizontal scrolling. Controls SHALL stay in their existing order and keep readable spacing between them.

#### Scenario: The controls do not fit

- **WHEN** the configuration controls exceed the available width
- **THEN** the extra controls wrap onto a new line and remain visible and operable

#### Scenario: The pane is wide enough

- **WHEN** the configuration controls fit on one line
- **THEN** the row stays on one line

#### Scenario: A control label is long

- **WHEN** a configuration value is long
- **THEN** that control keeps its own width behavior and does not hide the other controls

#### Scenario: A wrapped row is read

- **WHEN** the configuration row wraps
- **THEN** no separator appears at the start of a wrapped line

### Requirement: The transcript keeps its position when messages re-render as Markdown

When a running turn becomes idle, the chat SHALL render agent messages as Markdown. If the re-render changes the content height, the chat SHALL keep the reader's position: when the transcript is following new output it SHALL stay at the bottom, and when the reader is looking at earlier messages the visible message SHALL stay in place. A scroll made while a re-render is still in flight SHALL be respected.

#### Scenario: The reader is following new output

- **WHEN** the turn ends and Markdown re-rendering makes the transcript taller
- **THEN** the transcript remains at the bottom

#### Scenario: The reader is looking at earlier messages

- **WHEN** the turn ends while the reader is scrolled up
- **THEN** the message they were reading stays at the same place

#### Scenario: The re-render does not change height

- **WHEN** Markdown re-rendering leaves the content height unchanged
- **THEN** the transcript does not move

#### Scenario: The reader scrolls during the re-render

- **WHEN** the reader scrolls while a re-render is still in flight
- **THEN** the new position becomes the position to preserve

#### Scenario: The anchor message disappears

- **WHEN** the message used as the anchor is removed before the re-render finishes
- **THEN** the chat leaves the scroll position unchanged instead of jumping to the top

### Requirement: Locked configuration summaries use English display names

Configuration names SHALL stay in English. A locked permission summary SHALL be labelled `Permissions` and SHALL show the current preset. A locked collaboration summary SHALL be labelled `Build / Plan` and SHALL show `Build` for the `default` value and `Plan` for the `plan` value. Other options SHALL keep the agent-provided name.

#### Scenario: The permission option is locked

- **WHEN** a task view locks the permission option
- **THEN** the summary reads `Permissions` and the current preset, such as `Auto review`

#### Scenario: The collaboration option is locked

- **WHEN** a task view locks the collaboration option
- **THEN** the summary reads `Build / Plan` and shows `Build` or `Plan`

#### Scenario: Another option is locked

- **WHEN** a task view locks an option without a dedicated control
- **THEN** the summary keeps the agent-provided English name

### Requirement: Dedicated configuration controls use English accessible names

The permission picker title SHALL read `Permissions`. The collaboration control's accessible name SHALL read `Build / Plan`.

#### Scenario: The permission picker opens

- **WHEN** the user opens the permission picker
- **THEN** its title reads `Permissions`

#### Scenario: The collaboration control is read

- **WHEN** a screen reader reaches the collaboration control
- **THEN** its accessible name is `Build / Plan`

### Requirement: Chat sessions carry the configured workspace scope

A chat session SHALL use the configured working folder as its cwd. The vault root SHALL be available as an additional directory when it differs from the working folder, and the workspace instructions SHALL be sent when advertised by the agent. Reconnect, restore, new-session, and fork operations SHALL preserve the same scope.

#### Scenario: Chat starts in the default folder
- **WHEN** the chat opens with the default working folder outside the vault
- **THEN** the session uses the working folder as cwd and can edit vault notes through the additional directory

#### Scenario: Chat starts in the vault
- **WHEN** the working folder setting selects the vault
- **THEN** the session uses the vault root as cwd without an additional vault directory

#### Scenario: Chat reconnects or restores a session
- **WHEN** the current or historical session is resumed
- **THEN** the resumed session keeps the working directory, additional directories, and workspace instructions

### Requirement: Tool call content follows ACP v2 variants

The chat SHALL store tool output as ACP v2 `ToolCallContent` items. A standard `content` item SHALL be unwrapped to its inner content block for display, diff and terminal items SHALL remain distinct, and unknown content types SHALL be preserved and shown as a generic placeholder rather than raw protocol data.

#### Scenario: Standard content renders its inner block
- **WHEN** a tool call receives `{ type: "content", content: { type: "text", text: "hello" } }`
- **THEN** the chat shows `hello` as the tool output and does not show `[content]`

#### Scenario: Content chunks append to the tool call
- **WHEN** two `tool_call_content_chunk` updates arrive for the same tool call with standard content items
- **THEN** the chat shows the inner text of both items in arrival order

#### Scenario: A concrete content array replaces previous output
- **WHEN** a `tool_call_update` carries a `content` array after earlier chunks
- **THEN** the chat shows only the new array's content

#### Scenario: Empty or null content clears output
- **WHEN** a `tool_call_update` sets `content` to `[]` or `null`
- **THEN** the chat clears the tool call's previous output while keeping its title and status

#### Scenario: Omitted content leaves output unchanged
- **WHEN** a `tool_call_update` omits `content`
- **THEN** the chat keeps the previously shown tool output

#### Scenario: Unknown content type is shown generically
- **WHEN** a tool call carries a custom content type such as `_custom`
- **THEN** the raw item remains stored and the chat shows a generic placeholder instead of its serialized JSON

### Requirement: Tool call status follows ACP v2 defaults

A new tool call SHALL start with the `pending` status. An omitted status SHALL keep the previous status, `null` SHALL reset the status to `pending`, a concrete string SHALL replace it, and an unrecognized status SHALL be presented as in progress.

#### Scenario: A new tool call defaults to pending
- **WHEN** a tool call first appears without a `status`
- **THEN** the chat labels it with the pending status and shows the pending treatment

#### Scenario: Omitted status is unchanged
- **WHEN** a tool call is `in_progress` and a later update omits `status`
- **THEN** the tool call remains `in_progress`

#### Scenario: Null status resets to pending
- **WHEN** a `tool_call_update` sets `status` to `null`
- **THEN** the tool call status becomes `pending`

#### Scenario: Unrecognized status is treated as in progress
- **WHEN** a tool call reports a status outside the standard ACP statuses
- **THEN** the chat shows the in-progress label and indicator

### Requirement: Full message content updates clear on null

A full user, agent, thought, or inter-session message update SHALL replace content when an array is provided, SHALL leave content unchanged when `content` is omitted, and SHALL clear content when `content` is `null`.

#### Scenario: Null clears message content
- **WHEN** a full message update sets `content` to `null`
- **THEN** the stored message content becomes empty

#### Scenario: Omitted content is unchanged
- **WHEN** a full message update omits `content`
- **THEN** the stored message content stays unchanged

#### Scenario: A content array replaces existing content
- **WHEN** a full message update provides a content array
- **THEN** the stored message content is replaced by that array

### Requirement: Terminal output follows ACP v2 byte updates

Terminal output SHALL be built from ACP v2 base64-encoded bytes. Each `terminal_output_chunk.data` SHALL be decoded independently and appended as bytes. A concrete `terminal_update.output` snapshot SHALL replace prior output bytes, `null` SHALL clear output, and omitted output SHALL leave it unchanged. Chat display SHALL render the decoded bytes.

#### Scenario: Base64 output chunks are decoded and appended
- **WHEN** a terminal receives two `terminal_output_chunk` updates with separately base64-encoded data
- **THEN** the terminal displays the decoded bytes in arrival order

#### Scenario: A character split across output chunks remains intact
- **WHEN** one multi-byte character is split across two terminal output chunks
- **THEN** the terminal displays the complete character after both chunks arrive

#### Scenario: A snapshot replaces accumulated output
- **WHEN** a `terminal_update` provides an `output` snapshot after earlier chunks
- **THEN** the terminal displays only the snapshot's decoded bytes

#### Scenario: Null snapshot clears terminal output
- **WHEN** a `terminal_update` sets `output` to `null`
- **THEN** the terminal output becomes empty

#### Scenario: Omitted snapshot leaves terminal output unchanged
- **WHEN** a `terminal_update` omits `output`
- **THEN** the terminal keeps its previously accumulated output

#### Scenario: Terminal update clears fields with null
- **WHEN** a `terminal_update` sets `command`, `cwd`, or `exitStatus` to `null`
- **THEN** the corresponding stored value is cleared

#### Scenario: Terminal update keeps omitted fields
- **WHEN** a `terminal_update` omits `command`, `cwd`, or `exitStatus`
- **THEN** the corresponding stored value is unchanged
