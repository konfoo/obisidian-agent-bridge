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

The plugin SHALL remember one exported note per session. Later manual or automatic exports SHALL update that note, even when the templates change. A new manual export SHALL add a numeric suffix when the computed path already exists. Each update SHALL rewrite the complete body from the current session so details omitted by the current export policy do not linger from earlier exports.

#### Scenario: The same session is exported again
- **WHEN** the user exports the same session after changing the templates
- **THEN** the previously exported note is updated

#### Scenario: A manual export collides with another note
- **WHEN** the computed path already exists during a first manual export
- **THEN** the plugin adds ` 2`, ` 3`, and so on until the path is free

#### Scenario: Re-export replaces the previous body
- **WHEN** the same session is exported again after export rules stop writing a previously exported tool result
- **THEN** the note body is rewritten without that tool result while retained messages and file changes remain

### Requirement: Exported notes include session frontmatter

The exported note SHALL include frontmatter for the title, session id, type, date, start time, project, working directory, agent, model, mode, collaboration mode, plan mode, status, turn count, usage, cost, export time, and the `agent-bridge` tag when the corresponding data exists.

#### Scenario: Usage is available
- **WHEN** the session reports token usage
- **THEN** the frontmatter includes total and component token fields

#### Scenario: A config option is unavailable
- **WHEN** the session does not report a model or mode
- **THEN** the corresponding frontmatter field is omitted

### Requirement: Exported notes preserve conversation structure

The exported body SHALL start with the session title and SHALL include non-empty user, assistant, and session messages in chronological order plus explicit file changes from tool calls. It SHALL preserve turn grouping and SHALL omit agent thoughts, empty messages, tool-only calls, tool results, tool status, and input arguments.

#### Scenario: Conversation messages are exported in order
- **WHEN** a turn contains user and assistant messages
- **THEN** the exported note includes distinct heading sections for those messages in their original order

#### Scenario: Agent thoughts are omitted
- **WHEN** a turn contains agent thoughts
- **THEN** the exported note omits the thought text and any reasoning heading

#### Scenario: Tool-only work is omitted
- **WHEN** a turn contains command, read, search, web, or other tool calls with output, status, or input arguments and no file change
- **THEN** the exported note includes no tool headings, results, status, or arguments for those calls

#### Scenario: File changes appear in original order
- **WHEN** a turn contains file changes before and after an assistant message
- **THEN** the file-change entries appear in their original chronological positions relative to the messages

#### Scenario: A turn contains a tool call
- **WHEN** a turn contains a file-changing tool call
- **THEN** the exported note includes its file-change entry and eligible diff without a tool heading, output, status, or argument list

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

Markdown written to the vault SHALL use the same language as the interface for headings, file-change operation labels, pathless fallbacks, diff callout labels, and omitted-line notes. Message content and agent-provided paths or unknown operation names SHALL remain unchanged.

#### Scenario: A Japanese interface exports a conversation
- **WHEN** the interface is Japanese and a conversation with file changes is exported
- **THEN** the exported headings, operation labels, callout labels, and omitted-line notes are Japanese

#### Scenario: An English interface exports a conversation
- **WHEN** the interface is English and a conversation with file changes is exported
- **THEN** the exported headings, operation labels, callout labels, and omitted-line notes are English

#### Scenario: Agent-provided values stay unchanged
- **WHEN** the interface language differs from an agent-provided message, path, or unknown operation name
- **THEN** the message text, path, and unknown operation name are exported as reported

### Requirement: File changes are recorded per call in chronological order

The export SHALL include one entry for each reported file change from tool calls, in original order and as separate entries for separate calls even when the same path repeats. Each entry SHALL show a localized operation followed by its path; unknown operations SHALL keep their raw reported name, and pathless file changes SHALL use a localized fallback without inventing a path.

#### Scenario: Repeated edits to one file stay separate
- **WHEN** two file-changing calls report modifications to the same note
- **THEN** the export contains two entries in call order, each with its own operation, path, and eligible diff

#### Scenario: Unknown operation stays raw
- **WHEN** a reported file change uses an operation not present in the localized operation catalog
- **THEN** the exported entry shows the reported operation name unchanged

#### Scenario: Pathless change uses a fallback
- **WHEN** a file-changing call reports no path
- **THEN** the export shows a localized file-change fallback and does not invent a path or link

### Requirement: File-change paths link only existing vault notes

For each reported file-change path, the export SHALL render a destination that resolves to an existing Markdown note in the vault as an Obsidian `[[folder/Note]]` link without `.md`. Deleted targets, pre-move source paths, external paths, and non-note files SHALL be rendered as inline code. Vault lookup SHALL use a direct path check rather than scanning the vault.

#### Scenario: Existing vault note becomes a link
- **WHEN** a file change reports a destination that resolves to an existing Markdown note in the vault
- **THEN** the exported path is `[[folder/Note]]` using the vault-relative note path without `.md`

#### Scenario: Deleted target uses inline code
- **WHEN** a file change reports a delete operation
- **THEN** the deleted target path is exported as inline code even if an entry still exists in the vault

#### Scenario: Pre-move path uses inline code
- **WHEN** a move reports an old path and a destination path
- **THEN** the old path is inline code and the destination uses a link only when it resolves to an existing Markdown note

#### Scenario: External path uses inline code
- **WHEN** a file change reports an absolute path outside the vault or a path that does not resolve inside the vault
- **THEN** the path is exported as inline code and not as an Obsidian link

#### Scenario: Non-note path uses inline code
- **WHEN** a file change reports an image, binary file, directory, symlink, or other non-note path
- **THEN** the path is exported as inline code

### Requirement: Only eligible existing-note modifications include diffs

The export SHALL include a diff only for a `modify` operation on an existing text note in the vault, using a reported patch safely attributable to that path and interpretable as diff content. New, delete, move, copy, binary, image, directory, symlink, external, non-text, missing, unknown-operation, and unattributable changes SHALL show operation and path only, with no vault-content reconstruction.

#### Scenario: Existing note modification includes its diff
- **WHEN** a `modify` change targets an existing Markdown note and carries a safely attributable, interpretable patch
- **THEN** the export includes a foldable diff callout associated with that entry

#### Scenario: New and structural operations omit diffs
- **WHEN** a change reports new/create, delete, move, or copy with a patch
- **THEN** the export shows operation and path only and includes no diff

#### Scenario: Non-text changes omit diffs
- **WHEN** a change reports a binary file, image, directory, or symlink
- **THEN** the export shows operation and path only and includes no diff

#### Scenario: External or missing targets omit diffs
- **WHEN** a `modify` change targets an external, missing, or non-text path
- **THEN** the export shows operation and path only and includes no diff

#### Scenario: Unattributable or malformed patches are omitted
- **WHEN** a reported patch covers multiple files, cannot be safely attributed to the entry's path, or is missing or malformed diff content
- **THEN** the export shows operation and path only and includes no diff

#### Scenario: Export does not reconstruct diffs from the vault
- **WHEN** the session does not report an eligible patch for a file change
- **THEN** the export does not read vault file contents, scan the vault, or backfill a diff from the current note

### Requirement: Eligible diffs render as bounded foldable callouts

Each eligible diff SHALL be rendered as a collapsed foldable Obsidian callout containing a diff code block. The callout SHALL show at most 400 patch lines and SHALL append a localized omitted-line count when more lines exist. Patch content SHALL be preserved without breaking the callout's Markdown fences.

#### Scenario: Eligible diff becomes a collapsed callout
- **WHEN** an eligible modification has a short interpretable patch
- **THEN** the export writes a collapsed foldable callout containing the patch lines in a diff code block

#### Scenario: Long diff is capped at 400 lines
- **WHEN** an eligible patch has more than 400 lines
- **THEN** the callout contains the first 400 lines followed by a localized note stating how many lines were omitted

#### Scenario: Patch fences do not break the callout
- **WHEN** an eligible patch contains a line with three or more backticks
- **THEN** the exported code fence is longer than the longest backtick run and the callout remains valid Markdown
