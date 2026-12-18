# note-context Specification

## Purpose

Defines how users reference vault notes and attach images to chat prompts, and how note links are recognized and normalized.

## Requirements

### Requirement: Notes can be referenced from the composer

Typing `[[` in the composer SHALL open a note picker. Selecting a note SHALL insert a `[[link]]` reference at the cursor.

#### Scenario: The user types a note query
- **WHEN** the user types `[[` followed by text
- **THEN** the composer shows fuzzy-matched Markdown notes

#### Scenario: The user selects a note
- **WHEN** the user selects a note from the picker
- **THEN** a `[[link]]` reference is inserted and the cursor moves after it

### Requirement: Referenced notes are sent as embedded resources

On send, the plugin SHALL resolve `[[...]]` note links and send their content as embedded resource blocks when the agent supports embedded context. It SHALL warn and omit note resources when the agent does not support them.

#### Scenario: The agent supports embedded context
- **WHEN** a prompt contains a resolvable note link
- **THEN** the note content is sent as a `text/markdown` resource block

#### Scenario: The agent does not support embedded context
- **WHEN** a prompt contains note links but the agent lacks embedded context
- **THEN** the plugin warns and sends no note resources

### Requirement: Invalid note references are reported

Links with heading or block subpaths SHALL be rejected. Unresolved or non-Markdown targets SHALL produce warnings. Duplicate notes SHALL be sent once.

#### Scenario: A link has a heading subpath
- **WHEN** a prompt references `[[Note#Heading]]`
- **THEN** the plugin warns and does not attach that note

#### Scenario: A link is unresolved
- **WHEN** a prompt references a note that does not resolve in the vault
- **THEN** the plugin warns and continues without that note

### Requirement: Images in referenced notes are collected one level deep

Images embedded in a referenced note SHALL be collected only from that note, not recursively from notes it links to. They SHALL share the same image count and byte limits as directly attached images.

#### Scenario: A referenced note embeds images
- **WHEN** a referenced note contains `![[image]]` embeds
- **THEN** the plugin attempts to attach those images within the normal image limits

### Requirement: Image attachments are validated and scaled

The plugin SHALL accept PNG, JPEG, GIF, and WebP images, SHALL reject unsupported or oversized files, and SHALL fit images within 2048px without upscaling.

#### Scenario: A large JPEG is attached
- **WHEN** the image exceeds 2048px or 8 MiB
- **THEN** it is re-encoded to fit the limits

#### Scenario: A GIF is attached
- **WHEN** the image is a GIF
- **THEN** the first frame is converted to PNG

### Requirement: Images are saved to the vault and attached to the prompt

New images SHALL be saved using the vault's attachment path rules. Images already inside the vault SHALL be reused. The prompt SHALL include the image as a content block and append a `![[path]]` reference.

#### Scenario: A pasted image is sent
- **WHEN** the user pastes an image and sends the prompt
- **THEN** the image is saved to the vault, sent as an image block, and referenced in the prompt text

### Requirement: Image support is checked before attaching

When the agent does not support image content, the plugin SHALL refuse to attach images and SHALL explain why.

#### Scenario: The agent lacks image support
- **WHEN** the user tries to attach an image
- **THEN** the plugin reports that the agent does not support images

### Requirement: Wiki link parsing excludes code and image embeds

Wiki-link extraction SHALL ignore code spans, fenced code blocks, and image embeds. Aliases SHALL be preserved. Chat references with heading or block subpaths SHALL be rejected; export normalization SHALL leave subpath links unchanged.

#### Scenario: A link appears inside code
- **WHEN** `[[Note]]` appears inside a code span or fence
- **THEN** it is not treated as a note reference

#### Scenario: A link has an alias
- **WHEN** a link is written as `[[Note|Label]]`
- **THEN** the alias is preserved when the link is normalized

#### Scenario: A chat reference has a heading
- **WHEN** a chat prompt references `[[Note#Heading]]`
- **THEN** the plugin warns and does not attach that note

### Requirement: Wiki links are resolved only for chat composer input

The plugin SHALL resolve `[[...]]` note references only when the prompt originates from the chat composer. It SHALL send `[[...]]` in public API task prompts and note button prompts as literal text and SHALL NOT attach those linked notes. A note button SHALL attach note content only through `context: hosting`.

#### Scenario: An API prompt contains a wiki link

- **WHEN** a caller starts a task whose prompt contains `[[Note]]`
- **THEN** the link is sent as literal text and the linked note is not attached

#### Scenario: A button prompt contains a wiki link

- **WHEN** an `agent-bridge` button block prompt contains `[[Note]]`
- **THEN** the link is sent as literal text and the linked note is not attached

#### Scenario: The chat composer contains a wiki link

- **WHEN** the user sends a prompt from the chat composer with `[[Note]]`
- **THEN** the linked note is resolved and attached as before

### Requirement: Embedded note references expose their vault path

Embedded note resources sent from the chat composer and from note-button hosting context SHALL identify the note by its actual absolute path in the vault so the agent can edit the note in place. The visible prompt text SHALL remain unchanged.

#### Scenario: A chat prompt references a vault note
- **WHEN** the chat composer embeds a resolved vault note
- **THEN** the resource URI points to that note's absolute path in the vault

#### Scenario: A note button includes hosting context
- **WHEN** a task attaches its hosting note as context
- **THEN** the embedded resource URI points to the hosting note's absolute path in the vault
