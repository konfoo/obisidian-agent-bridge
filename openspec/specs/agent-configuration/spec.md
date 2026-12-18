# agent-configuration Specification

## Purpose

Defines how users configure and verify the local ACP agent, including the supported agent setup, authentication policy, and connection diagnostics.

## Requirements

### Requirement: Settings present a Codex setup path

The settings screen SHALL present Codex as the supported agent and SHALL provide the installation command, external login guidance, and a link to the setup documentation.

#### Scenario: User opens agent settings
- **WHEN** the user opens the Agent Bridge settings
- **THEN** the settings show the Codex setup guidance and a connection test action

### Requirement: The plugin uses existing login only

The plugin SHALL NOT collect an API key and SHALL NOT initiate authentication. It MUST use the Codex login already present on the machine and MUST display the `auth/status` result.

#### Scenario: Codex is already logged in
- **WHEN** the connection test reports `authenticated`
- **THEN** the settings show that the existing login is usable

#### Scenario: Codex is not logged in
- **WHEN** the connection test reports `unauthenticated`
- **THEN** the settings show external login guidance and do not start a login flow

### Requirement: Connection test does not create a session

The connection test SHALL perform the ACP `initialize` handshake and query `auth/status`. It MUST NOT create a session or send a prompt.

#### Scenario: User runs the connection test
- **WHEN** the user selects the connection test
- **THEN** the plugin reports the agent name, version, ACP version, and authentication state without creating a session

### Requirement: Connection failures provide actionable guidance

The settings SHALL distinguish missing executables, ACP version mismatches, authentication failures, startup failures, and timeouts.

#### Scenario: The configured executable is missing
- **WHEN** the connection test cannot find the executable
- **THEN** the settings show the installation command and the full-path option

#### Scenario: The agent speaks another ACP version
- **WHEN** the connection test receives a non-v2 protocol version
- **THEN** the settings explain that an ACP v2 agent is required

### Requirement: Advanced process settings remain available

The Advanced settings SHALL continue to expose the executable, launch arguments, environment variables, and new-session defaults.

#### Scenario: User needs a custom executable path
- **WHEN** the user opens Advanced settings
- **THEN** the user can edit the executable, launch arguments, environment variables, and new-session defaults

### Requirement: The agent workspace can be the vault or an external folder

The settings SHALL let the user choose between a folder outside the vault (default) and the vault root as the agent working folder. The default path SHALL be `~/Documents/agent-bridge/{{vault}}` with `{{vault}}` replaced by the vault name, and an absolute override SHALL be allowed. Empty paths SHALL use the default and `~` SHALL expand to the home folder. Missing folders SHALL be created, and vault notes SHALL remain editable when the working folder is outside the vault.

#### Scenario: Vault workspace is enabled
- **WHEN** the user selects the vault as the working folder
- **THEN** new chat and task sessions use the vault root

#### Scenario: The external folder is missing
- **WHEN** the configured workspace folder does not exist
- **THEN** the plugin creates it before starting the agent

#### Scenario: The folder path uses the vault name
- **WHEN** the folder path contains `{{vault}}`
- **THEN** the plugin replaces it with the vault name before using the folder

#### Scenario: The folder path is empty
- **WHEN** the folder path is left empty
- **THEN** the default template is used and its resolved path is shown in settings

#### Scenario: The working folder is outside the vault
- **WHEN** the user opens the chat with the default folder setting
- **THEN** the agent works outside the vault while vault notes remain editable

### Requirement: Advanced settings expose process configuration

The Advanced settings SHALL expose the executable, launch arguments, environment variables, and new-session defaults. These values SHALL be used by the connection test and by new sessions.

#### Scenario: The user changes the executable
- **WHEN** the user edits the executable path
- **THEN** the connection test and new sessions use that path

#### Scenario: The user sets new-session defaults
- **WHEN** the agent supports initial session options
- **THEN** those defaults are applied when a session is created

### Requirement: Commands are resolved from paths or the login shell

The plugin SHALL resolve absolute or relative executable paths directly and SHALL look up bare commands on `PATH`. On non-Windows systems it SHALL fall back to the user's login shell so desktop-launched Obsidian can find shell-managed commands.

#### Scenario: A bare command is not on the process PATH
- **WHEN** the command exists in the login shell's PATH
- **THEN** the plugin resolves and uses that executable

#### Scenario: A full path is invalid
- **WHEN** an explicit executable path is not executable
- **THEN** the connection test reports that the command was not found or is not executable

### Requirement: Connection status reflects startup settings

The connection status SHALL reset to unconfirmed when any startup-related setting changes, and in-flight test results SHALL be ignored after such a change.

#### Scenario: The user edits the executable after a successful test
- **WHEN** the executable changes
- **THEN** the status returns to unconfirmed until the user tests again

### Requirement: Diagnostics and reconnection are configurable

The settings SHALL allow diagnostic protocol logging and automatic reconnection. Diagnostic logging SHALL be off by default because it records conversation content.

#### Scenario: Diagnostic logging is enabled
- **WHEN** the user enables diagnostics
- **THEN** protocol messages are written to the plugin diagnostic log

#### Scenario: Auto reconnect is enabled
- **WHEN** the connection drops
- **THEN** the plugin retries with bounded backoff
