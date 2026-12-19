# chat-export Specification

## Purpose

Defines how conversations are written to Markdown notes, including destination templates, per-session updates, frontmatter, transcript structure, and automatic export.

## Requirements

### Requirement: Conversations can be exported manually

The plugin SHALL export the active conversation to a Markdown note in the configured vault folder. When no conversation is available, it SHALL report that there is nothing to export.

#### Scenario: The user exports a conversation
- **WHEN** the user runs the export command with an active session
- **THEN** the plugin writes the conversation and reports the destination path

#### Scenario: No conversation is active
- **WHEN** the user runs the export command without a session
- **THEN** the plugin reports that there is no conversation to export

### Requirement: Export destinations use templates

The export folder and filename SHALL support configured templates. The defaults SHALL be `Agent Bridge` and `{{date:YYYY-MM-DD_HH:mm}}_{{session}}.md`.

#### Scenario: The user keeps the defaults
- **WHEN** no custom template is configured
- **THEN** the export uses the default folder and filename

#### Scenario: The session name is used
- **WHEN** the filename contains `{{session}}`
- **THEN** the plugin uses the session title, then the first user message, then the session id

### Requirement: Export templates are sanitized and validated

The plugin SHALL reject invalid filename extensions and SHALL replace path-unsafe characters. Template errors SHALL be reported before any file is written.

#### Scenario: The filename has a non-Markdown extension
- **WHEN** the configured filename ends with an extension other than `.md`
- **THEN** the export fails with a validation error

#### Scenario: The folder contains unsafe characters
- **WHEN** the folder template contains path-unsafe characters
- **THEN** the plugin replaces them with `-`

### Requirement: Each session updates one note

The plugin SHALL remember one exported note per session. Later manual or automatic exports SHALL update that note, even when the templates change. A new manual export SHALL add a numeric suffix when the computed path already exists.

#### Scenario: The same session is exported again
- **WHEN** the user exports the same session after changing the templates
- **THEN** the previously exported note is updated

#### Scenario: A manual export collides with another note
- **WHEN** the computed path already exists during a first manual export
- **THEN** the plugin adds ` 2`, ` 3`, and so on until the path is free

### Requirement: Exported notes include session frontmatter

The exported note SHALL include frontmatter for the title, session id, type, date, start time, project, working directory, agent, model, mode, collaboration mode, plan mode, status, turn count, usage, cost, export time, and the `agent-bridge` tag when the corresponding data exists.

#### Scenario: Usage is available
- **WHEN** the session reports token usage
- **THEN** the frontmatter includes total and component token fields

#### Scenario: A config option is unavailable
- **WHEN** the session does not report a model or mode
- **THEN** the corresponding frontmatter field is omitted

### Requirement: Exported notes preserve conversation structure

The exported body SHALL start with the session title and SHALL group content by turns. User and assistant messages and tool calls SHALL have distinct headings. Agent thoughts SHALL be omitted.

#### Scenario: A turn contains a tool call
- **WHEN** a turn contains a tool call
- **THEN** the exported note includes a tool section with the tool title and available output

#### Scenario: A turn has no assistant text
- **WHEN** an assistant message is empty
- **THEN** the empty entity is skipped

### Requirement: Automatic export is opt-in

Automatic export SHALL be off by default. When enabled, it SHALL run after a turn ends and SHALL serialize concurrent export requests. Task controllers SHALL not auto-export.

#### Scenario: Automatic export is enabled
- **WHEN** a normal chat turn ends
- **THEN** the plugin updates the session's exported note

#### Scenario: A task turn ends
- **WHEN** an agent-button or API task finishes
- **THEN** the task does not auto-export

### Requirement: User-written note links are normalized on export

The plugin SHALL rewrite resolvable `[[note]]` links in exported user messages to vault-relative links without `.md`. Unresolved links, links with subpaths, image embeds, and links inside code SHALL remain unchanged.

#### Scenario: A user message links a note
- **WHEN** the link target resolves in the vault
- **THEN** the exported link uses the vault-relative note path

#### Scenario: A link is inside code
- **WHEN** a `[[...]]` sequence appears inside code
- **THEN** the export leaves it unchanged

### Requirement: Exported Markdown follows the interface language

Markdown written to the vault SHALL use the same language as the interface for headings and synthetic markers. Message content, tool output, and agent-provided text SHALL remain unchanged.

#### Scenario: A Japanese interface exports a conversation

- **WHEN** the interface is Japanese and a conversation is exported
- **THEN** the exported headings and attachment markers are Japanese

#### Scenario: An English interface exports a conversation

- **WHEN** the interface is English and a conversation is exported
- **THEN** the exported headings and attachment markers are English

### Requirement: Exported tool output follows ACP v2 content and terminal state

Markdown export SHALL unwrap standard ACP v2 `content` tool items and write their inner text. For terminal references, it SHALL write the decoded terminal output from the session's terminal state. Diff items SHALL keep their existing patch or changed-file export, and unknown tool content SHALL not break the export.

#### Scenario: Standard content is exported as text
- **WHEN** an exported tool call contains a standard `content` item with inner text
- **THEN** the Markdown contains the inner text and does not contain `[content]`

#### Scenario: Terminal output is exported decoded
- **WHEN** an exported tool call references a terminal with decoded output
- **THEN** the Markdown contains the decoded terminal text and not its base64 source

#### Scenario: Export uses the latest terminal snapshot
- **WHEN** a terminal output snapshot replaced earlier chunks before export
- **THEN** the exported Markdown contains only the snapshot's decoded text

#### Scenario: Unknown tool content does not break export
- **WHEN** an exported tool call contains an unknown content type
- **THEN** export still completes and includes the tool heading and other available output
