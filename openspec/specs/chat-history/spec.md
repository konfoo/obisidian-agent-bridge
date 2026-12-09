# chat-history Specification

## Purpose

Defines how users browse, search, resume, delete, and fork agent sessions, and how the plugin restores the last used session.

## Requirements

### Requirement: History comes from the agent

The history view SHALL list sessions reported by the agent. When the agent does not advertise session listing, the plugin SHALL expose no history entries rather than maintaining a separate transcript store.

#### Scenario: The agent supports session history
- **WHEN** the user opens history and the agent advertises session listing
- **THEN** the view lists the agent's sessions

#### Scenario: The agent does not support session history
- **WHEN** the agent does not advertise session listing
- **THEN** the view reports that no history is available

### Requirement: History supports pagination and working-directory filtering

The history view SHALL load sessions in pages and SHALL default to the current working directory. The user SHALL be able to include all working directories.

#### Scenario: More sessions exist
- **WHEN** the agent returns a next cursor
- **THEN** the view offers loading more sessions

#### Scenario: The user shows all directories
- **WHEN** the user enables all working directories
- **THEN** the next request omits the working-directory filter

### Requirement: History search filters loaded sessions

Search SHALL match every whitespace-separated term against either the title or the working directory. Titles SHALL use fuzzy matching; directories SHALL use substring matching. Search SHALL operate on already loaded entries.

#### Scenario: A title matches fuzzily
- **WHEN** the search term characters appear in order in the title
- **THEN** the session is shown

#### Scenario: A directory matches partially
- **WHEN** a search term appears anywhere in the working directory
- **THEN** the session is shown

### Requirement: Search can load all remaining history

When a search is active and a cursor remains, the view SHALL show that only loaded entries are searched and SHALL offer to load the remaining history.

#### Scenario: The user searches before all pages are loaded
- **WHEN** a search is active and the agent has more pages
- **THEN** the view explains the loaded-only scope and offers to load the rest

### Requirement: Sessions can be resumed and replayed

Opening a session SHALL replay its history into a fresh transcript. If foreground work is active, the user SHALL be warned before the current work is stopped.

#### Scenario: The user opens an idle session
- **WHEN** the user opens a session while no work is running
- **THEN** the plugin restores the session and replays its history

#### Scenario: Restore fails
- **WHEN** restoring a session fails
- **THEN** the previous transcript remains visible and the failure is reported

### Requirement: Sessions can be deleted and forked

When the agent supports deletion or forking, the history view SHALL expose those actions. Deleting the displayed session SHALL start a fresh session. Forking SHALL copy either the whole session or the turns before a selected user message.

#### Scenario: The user deletes the displayed session
- **WHEN** the displayed session is deleted
- **THEN** the plugin starts a new session

#### Scenario: The user forks from a message
- **WHEN** the user chooses to fork before a user message
- **THEN** the copied session contains only the turns before that message

### Requirement: The last session is restored on startup

The plugin SHALL attempt to restore the last session when the setting is enabled and the remembered working directory matches. It SHALL remember a session only after it contains a user message.

#### Scenario: The last session matches the workspace
- **WHEN** a view starts and the remembered session has the same working directory
- **THEN** the plugin attempts to restore that session

#### Scenario: Restore of the last session fails
- **WHEN** the remembered session cannot be restored
- **THEN** the plugin clears that remembered session and starts a new one
