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
