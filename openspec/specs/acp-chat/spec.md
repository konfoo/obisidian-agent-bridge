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

### Requirement: Background work snapshot follows ACP v2 reporting

The session SHALL replace its reported background-work list with each `state_update.background` snapshot. A concrete array SHALL replace previous entries, `[]` SHALL report that no background work is running, and an omitted or `null` value SHALL mean the agent is not reporting background work. A fresh, restored, replayed, or replaced session SHALL start with no reported background entries until the agent reports them.

#### Scenario: A concrete snapshot replaces the previous list
- **WHEN** a `state_update` carries a new concrete `background` array after an earlier list
- **THEN** the stored reported background entries are replaced by that array in order

#### Scenario: An empty snapshot reports no background work
- **WHEN** a `state_update` carries `background: []`
- **THEN** no background entries remain reported

#### Scenario: Omitted or null background is unreported
- **WHEN** a `state_update` omits `background` or sets it to `null` after items were previously reported
- **THEN** the previous items are no longer reported as current background work

#### Scenario: A new or replayed session starts without background entries
- **WHEN** the chat opens a new session, restores history, or reconnects and replays
- **THEN** no background entries are shown until a state update reports them

### Requirement: Background work is visible in the chat

The chat SHALL show a dedicated Background work section whenever the latest snapshot reports non-empty background work, and SHALL hide the section when no entries are reported. Each terminal, tool-call, and subagent entry SHALL show its kind and identifying label, using referenced session state when known and a safe fallback when it is not, and SHALL show its current status or activity. Unknown item types SHALL be preserved and shown as a generic type placeholder without raw payload data.

#### Scenario: A background terminal is listed
- **WHEN** the latest snapshot lists a terminal with known terminal state
- **THEN** the section shows a terminal entry using its command when available or its terminal id otherwise, with its running status

#### Scenario: A background tool call is listed
- **WHEN** the latest snapshot lists a tool call with known tool state
- **THEN** the section shows a tool-call entry using its title when available or its id otherwise, with its tool status label

#### Scenario: A background subagent is listed
- **WHEN** the latest snapshot lists a subagent with known subagent metadata
- **THEN** the section shows a subagent entry using its title and status, including current activity when available

#### Scenario: A listed item has no referenced state yet
- **WHEN** the snapshot lists an item whose terminal, tool-call, or subagent metadata is not available
- **THEN** the section still shows the entry with its id as a fallback and remains usable

#### Scenario: An unknown background item type is listed
- **WHEN** the snapshot contains a custom or future background item type with extra payload fields
- **THEN** the section shows a generic placeholder for that type without serializing its raw payload

#### Scenario: Background work is no longer reported
- **WHEN** a later state update omits an item or reports an empty background list
- **THEN** the omitted item is removed from the Background work section and the section hides when empty

#### Scenario: A background item has already confirmed its final outcome
- **WHEN** a listed terminal has reported `exitStatus` or a listed tool call has reached a final status before the next snapshot removes it
- **THEN** the section no longer shows that finished entry while retaining other reported entries

#### Scenario: Existing subagent sessions remain visible
- **WHEN** a subagent is announced and also listed as background work
- **THEN** its existing subagent panel remains available while the Background work section lists the reported item

### Requirement: Background cancellation controls require advertised capability

A background work entry SHALL offer a cancel control only when its referenced terminal, tool call, or subagent advertises cancellation and the work is still active. A terminal is active until it reports `exitStatus`; a tool call is active while its effective status is pending, in progress, or paused; a subagent is active while its foreground state is running or requires action. Omitted `capabilities` SHALL preserve availability; `null` or a replacement without `cancel` SHALL remove it.

#### Scenario: Cancellation is not advertised or work is not active
- **WHEN** a listed item does not advertise cancellation, has lost or cleared the capability, or has already reached a final or inactive state
- **THEN** its cancel control is not shown

#### Scenario: Omitted capabilities preserve cancellation availability
- **WHEN** an item that advertised cancellation receives a later update that omits `capabilities`
- **THEN** the item keeps its advertised cancellation availability and still offers its cancel control

#### Scenario: Null or replacement capabilities remove cancellation availability
- **WHEN** an item that advertised cancellation receives `capabilities: null` or a replacement capabilities object without `cancel`
- **THEN** the item no longer offers its cancel control

### Requirement: Background cancellation sends item-specific ACP requests

Activating a cancellation control SHALL send `terminal/cancel` for a terminal, `tool_call/cancel` for a tool call, or `session/cancel` for a subagent. The entry SHALL remain listed until a later snapshot omits it or the referenced entity reports its final outcome; an accepted response SHALL NOT by itself remove or complete it. A failed request SHALL leave the entry listed and SHALL NOT change its status locally.

#### Scenario: A cancellable background terminal is stopped
- **WHEN** a listed terminal advertises cancellation and the user activates its cancel control
- **THEN** the plugin sends `terminal/cancel` for that terminal in the current session

#### Scenario: A cancellable background tool call is stopped
- **WHEN** a listed tool call advertises cancellation and the user activates its cancel control
- **THEN** the plugin sends `tool_call/cancel` for that tool call in the current session

#### Scenario: A cancellable background subagent is stopped
- **WHEN** a listed subagent advertises cancellation with active foreground work and the user activates its cancel control
- **THEN** the plugin sends `session/cancel` for that child session

#### Scenario: Cancellation is accepted but not yet confirmed
- **WHEN** the agent accepts a cancellation request without yet removing the item or reporting a final outcome
- **THEN** the entry stays listed until a later update or snapshot confirms it is no longer active

#### Scenario: Cancellation request fails
- **WHEN** sending the cancellation request fails
- **THEN** the entry remains listed and no local completion is invented

### Requirement: Background work stays separate from foreground activity

Background work SHALL NOT change the session's foreground state, count as active foreground work, or keep a turn active. A state update that is idle with reported background work SHALL remain idle, and users SHALL still be able to send new input or start a new turn while background work continues.

#### Scenario: Background work outlives the foreground turn
- **WHEN** foreground work becomes idle while the latest snapshot lists background terminals, tool calls, or subagents
- **THEN** the chat reports idle while still showing the background entries

#### Scenario: The user starts new work while background work is listed
- **WHEN** foreground is idle with reported background work and the user sends a new prompt
- **THEN** the new prompt starts normally without cancelling the listed background work

#### Scenario: Background updates do not activate foreground
- **WHEN** background terminals, tool calls, or subagents emit updates while foreground is idle
- **THEN** the foreground state stays idle

### Requirement: Contiguous agent work forms collapsible activity groups

The chat SHALL group each maximal contiguous run of agent thoughts and tool calls between visibly displayed conversation entities into one activity disclosure. User messages, non-empty agent or session messages, and visible notices SHALL break a run. Activity groups and nested details SHALL start collapsed in running and settled sessions and SHALL open only through user activation.

#### Scenario: Mixed work between messages is one group
- **WHEN** an assistant turn contains thoughts and tool calls between two visible messages
- **THEN** the chat shows one collapsed activity disclosure between those messages

#### Scenario: Visible messages break groups
- **WHEN** visible agent text separates earlier and later tool calls
- **THEN** the earlier and later calls appear in separate activity disclosures and the text remains outside both disclosures

#### Scenario: A running group starts collapsed
- **WHEN** the current foreground turn is still running and has active tool work
- **THEN** its activity disclosure starts collapsed and its summary shows the running state

#### Scenario: Settled and restored groups start collapsed
- **WHEN** a turn finishes or session history is restored
- **THEN** its activity groups start collapsed unless the user opened them during the current live view

### Requirement: Activity summaries count only present work types

An activity summary SHALL show localized count labels only for categories present: file changes, commands, web searches, skills, and tools. File changes SHALL count unique reported file paths in the group, with each pathless file-changing call counted once. Failed and cancelled calls SHALL stay in their category count, and a failed count SHALL appear only when failed calls exist. Summaries SHALL omit command text, tool titles, and zero-count categories.

#### Scenario: Present categories are counted
- **WHEN** a group contains two changed files, three commands, one explicit web search, one explicit skill load, and two other tools
- **THEN** the summary shows those five counts in that fixed category order with no zero-count category

#### Scenario: Repeated edits to one file count once
- **WHEN** several file-changing calls in the same group report the same file path
- **THEN** the file-change count for that path is one, while distinct file paths each count once

#### Scenario: Pathless file changes count individually
- **WHEN** a group contains two file-changing calls that report no file path
- **THEN** the file-change count increases by two

#### Scenario: Failed and cancelled calls remain counted
- **WHEN** a group includes a failed command and a cancelled file change
- **THEN** both remain in their category counts and the summary shows a failed count of one

#### Scenario: Summary omits work details
- **WHEN** a command has long command text and a tool has a descriptive title
- **THEN** the collapsed summary contains neither the command text nor the tool title

### Requirement: Activity classification uses explicit protocol evidence

The chat SHALL classify each tool call into one count category from explicit protocol data. Evidence precedence SHALL be command, then file change, then an explicit structured identifier for web search or skill use; remaining calls SHALL be tools. Generic `search`/`fetch` kinds, free-form descriptions, and user-attached skill blocks SHALL NOT identify web search or skill execution.

#### Scenario: Command evidence classifies a call
- **WHEN** a tool call has terminal content or an `execute` tool kind
- **THEN** the call is counted as a command even when its title is ambiguous

#### Scenario: File-change evidence classifies a call
- **WHEN** a tool call reports diff content or an `edit`, `delete`, or `move` kind without command evidence
- **THEN** the call is counted as a file change

#### Scenario: Command evidence wins over file-change evidence
- **WHEN** one tool call has both command evidence and diff content
- **THEN** the call is counted once as a command

#### Scenario: Only explicit identifiers count as web search or skill use
- **WHEN** a tool call has a structured tool identifier that explicitly names web search or skill loading
- **THEN** it is counted in that category, while a generic `search` or `fetch` call remains a tool

#### Scenario: User-attached skills are not skill execution
- **WHEN** a user message includes an attached skill block but no explicit skill-loading tool call exists
- **THEN** the skill category count is absent

#### Scenario: Unclassified calls remain tools
- **WHEN** a tool call has no recognized kind, identifier, terminal content, or diff content
- **THEN** it is counted and displayed as a tool rather than dropped

### Requirement: Thought-only activity becomes one reasoning disclosure

A contiguous run of thoughts without tool calls SHALL NOT show an outer activity group and SHALL show one collapsed reasoning disclosure labeled with its thought count. Consecutive thoughts inside an activity group SHALL merge into one nested reasoning disclosure, while thoughts separated by another activity or a group boundary SHALL remain separate.

#### Scenario: A thought-only run has no outer group
- **WHEN** a message boundary is followed by three consecutive thoughts and then another message boundary
- **THEN** the chat shows one collapsed reasoning disclosure labeled with three thoughts and no outer activity disclosure

#### Scenario: Consecutive thoughts nest inside a group
- **WHEN** an activity group starts with two consecutive thoughts followed by a tool call
- **THEN** opening the group shows one nested reasoning disclosure labeled with two thoughts followed by the tool row

#### Scenario: Separated thoughts stay separate
- **WHEN** a tool call occurs between two thoughts in the same group
- **THEN** opening the group shows a reasoning disclosure, the tool row, and another reasoning disclosure in that order

### Requirement: Expanded activity preserves order and groups adjacent files

Opening an activity group SHALL show activities in original order, merging only adjacent file-changing calls into one file list and keeping other calls as individual rows. File rows SHALL show reported operation and path and open to their diff without duplicating unseparable multi-file blocks. Closed command rows SHALL show a truncated command and status; opening one SHALL show the full command and output.

#### Scenario: Original activity order is preserved
- **WHEN** a group contains a command, a file change, a web search, another file change, and another command
- **THEN** opening the group shows those activities in that order without collecting them by category

#### Scenario: Adjacent file changes share one file list
- **WHEN** consecutive file-changing calls edit the same or different files
- **THEN** opening the group shows one file list with one row per unique file in first-seen order, and opening a file shows its reported diffs across those calls in order

#### Scenario: Non-adjacent file changes stay separate
- **WHEN** a command or other non-file activity separates two file-changing calls
- **THEN** opening the group keeps separate file lists on either side of that activity

#### Scenario: An unseparable multi-file diff is shown once
- **WHEN** one reported diff block covers several files and its per-file patches cannot be separated safely
- **THEN** the file list shows that reported block once and does not duplicate it under each file row

#### Scenario: A pathless file change remains visible
- **WHEN** a file-changing call reports no file path
- **THEN** its file list contains one generic row for that call and the file-change count includes it

#### Scenario: Commands show detail only when opened
- **WHEN** a command call has command text and output
- **THEN** its closed row shows a truncated command and localized status, and opening it shows the full command and output

#### Scenario: Other activities remain individual rows
- **WHEN** a group contains consecutive web searches, skills, or other tools
- **THEN** each call remains its own row with its status and opens to its reported output, image, terminal, or diff content

### Requirement: Streaming updates preserve disclosure state and reading position

Each activity group, reasoning disclosure, file list, file row, and tool row SHALL keep a stable identity derived from its first contributing entity or file. User open state SHALL survive entity appends, status transitions, output, diff, and terminal updates, and changing counts; new disclosures SHALL start collapsed. Updates SHALL preserve scroll anchoring, follow-bottom behavior, and keyboard focus on unchanged summaries.

#### Scenario: An open group stays open during updates
- **WHEN** the user opens a running activity group and its tool status, counts, or output later change
- **THEN** the group stays open and the updated summary and rows appear in place

#### Scenario: New work appends inside an open group
- **WHEN** another tool call is added to an activity group the user already opened
- **THEN** the group stays open and the new row appears in execution order, with its own nested details collapsed

#### Scenario: A later group starts collapsed
- **WHEN** visible agent text ends an opened group and later activity starts a new group
- **THEN** the new group starts collapsed

#### Scenario: Follow-bottom is preserved
- **WHEN** the reader is at the bottom while activity summaries update during streaming
- **THEN** the transcript stays at the bottom

#### Scenario: Earlier reading position is preserved
- **WHEN** the reader is viewing earlier content while activity below updates its height
- **THEN** the visible earlier content remains anchored

#### Scenario: Focus survives updates
- **WHEN** keyboard focus is on an existing summary whose group receives a tool status or output update
- **THEN** focus remains on that summary instead of moving to a rebuilt element

### Requirement: Activity disclosures are accessible and adapt to narrow widths

Activity and nested disclosures SHALL provide keyboard-operable expanded and collapsed state to assistive technology. Each summary's accessible name SHALL include its visible labels, counts, failed count, and running state when present. Summaries SHALL NOT contain links or buttons, status SHALL be conveyed by text as well as icon or color, and expanded content SHALL wrap or scroll inside its own block without making the chat pane scroll horizontally.

#### Scenario: Keyboard and assistive technology use a group disclosure
- **WHEN** focus reaches a collapsed activity summary and the user activates it with a standard disclosure key
- **THEN** assistive technology reports collapsed before activation and expanded after, with the summary counts and failed count in its accessible name

#### Scenario: Summaries contain no nested interactive controls
- **WHEN** an activity group contains file rows or tool details with interactive controls
- **THEN** those controls appear only in the expanded body and not inside the group summary

#### Scenario: Status is not conveyed by color alone
- **WHEN** a command or tool call has failed or cancelled status
- **THEN** a localized status text accompanies the failure or cancellation styling

#### Scenario: Running state is announced
- **WHEN** an activity group is running
- **THEN** its summary has a spinner and exposes a localized running label in its accessible name

#### Scenario: Narrow panes keep content reachable
- **WHEN** the chat pane is narrow and a command, path, or tool detail is long
- **THEN** the label truncates only in the collapsed row, opening it reveals the full value, and expanded content does not widen the chat pane into horizontal scrolling

### Requirement: Failed tool calls show reported failure details

The chat SHALL display failure details reported for a tool call whose effective status is `failed`, using standard ACP `content`, terminal output, and readable `rawOutput` when it adds information not already shown. `rawOutput` details SHALL appear as plain text under a localized error label and SHALL be bounded when very large. The chat SHALL NOT add a failure-specific placeholder or synthesize a reason when none was reported, and SHALL NOT display `rawOutput` for non-failed calls.

#### Scenario: Failed call content includes error text
- **WHEN** a failed tool call reports error text in standard ACP `content`
- **THEN** the expanded tool detail displays that text as the tool output

#### Scenario: Failed call reports failure only in rawOutput
- **WHEN** a failed tool call has no displayable content and reports a non-empty error string or JSON value in `rawOutput`
- **THEN** the expanded tool detail shows the readable failure text under the localized error label

#### Scenario: Error object in rawOutput exposes its message
- **WHEN** a failed tool call reports `rawOutput` as a JSON object containing an error with a message
- **THEN** the expanded tool detail shows that message as failure detail without raw protocol wrappers

#### Scenario: Failure text already shown in content is not repeated
- **WHEN** the failure text derived from `rawOutput` already appears in the displayed content or terminal output
- **THEN** the expanded tool detail does not repeat that text in a separate error section

#### Scenario: Very large rawOutput detail is bounded
- **WHEN** a failed tool call reports very large readable text in `rawOutput`
- **THEN** the displayed failure detail is capped and visibly ends with an ellipsis

#### Scenario: Failed call has no reported details
- **WHEN** a failed tool call reports neither displayable content nor readable `rawOutput`
- **THEN** the chat does not display a failure-specific "not reported" placeholder or synthetic reason

#### Scenario: Non-failed call ignores rawOutput
- **WHEN** a pending, in-progress, completed, paused, or cancelled tool call carries `rawOutput`
- **THEN** the chat does not display that `rawOutput` as failure detail

#### Scenario: Error label follows the interface language
- **WHEN** the interface language is English or Japanese and failure detail is displayed
- **THEN** the failure detail uses the localized error label for that language
