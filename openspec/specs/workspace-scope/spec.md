# workspace-scope Specification

## Purpose

Defines the default working folder outside the vault, vault-name templating, settings migration, and how vault notes remain editable without placing temporary artifacts in the vault.

## Requirements

### Requirement: The default working folder is outside the vault

The plugin SHALL provide a working folder setting with two modes: a folder outside the vault (default) and the vault root. The folder path SHALL default to `~/Documents/agent-bridge/{{vault}}`, where `{{vault}}` is replaced with the vault name. An empty path SHALL use the default template, `~` SHALL expand to the home folder, and the folder SHALL be created when missing.

#### Scenario: Default folder outside the vault
- **WHEN** a new installation uses the default working folder setting
- **THEN** the working directory resolves to `~/Documents/agent-bridge/<vault name>` and is created when missing

#### Scenario: Vault name variable in a custom folder
- **WHEN** the folder path is `/tmp/work/{{vault}}/scratch`
- **THEN** every `{{vault}}` is replaced with the vault name and the folder is created when missing

#### Scenario: Empty folder path uses the default
- **WHEN** the folder path is empty
- **THEN** the default template is used

#### Scenario: Vault workspace is selected
- **WHEN** the user selects the vault as the working folder
- **THEN** new chat and task sessions use the vault root as cwd and do not add a separate workspace directory

### Requirement: Workspace settings migrate from the previous shape

Previously saved settings SHALL be migrated without losing the user's choice. A saved vault-workspace flag SHALL select the vault mode, a saved external folder path SHALL remain the folder path, and absent values SHALL select the default folder mode and default template.

#### Scenario: Previous vault workspace was enabled
- **WHEN** saved settings contain the vault-workspace flag enabled
- **THEN** the working folder mode becomes the vault

#### Scenario: Previous external folder was set
- **WHEN** saved settings contain a non-empty external folder path
- **THEN** that path remains the working folder path in folder mode

#### Scenario: Previous defaults are used
- **WHEN** saved settings contain neither a vault-workspace flag nor a folder path
- **THEN** the default folder mode and default `{{vault}}` template apply

### Requirement: The vault is added as an additional workspace root

When the agent advertises ACP `additionalDirectories` and the working folder is not the vault root, the plugin SHALL send the vault root in `additionalDirectories` on session creation, resume, and fork. When the working folder is the vault root, the vault root SHALL NOT be duplicated in `additionalDirectories`. The plugin MUST NOT send `additionalDirectories` to agents that do not advertise the capability.

#### Scenario: Folder workspace keeps the vault editable
- **WHEN** a session starts with the working folder outside the vault
- **THEN** session setup uses that folder as cwd and includes the vault root in `additionalDirectories`

#### Scenario: Vault workspace does not duplicate the vault
- **WHEN** the vault root is the working folder
- **THEN** session setup uses the vault root as cwd and omits `additionalDirectories`

#### Scenario: Resume and fork resend the workspace scope
- **WHEN** an existing session is resumed or forked
- **THEN** the request includes the same `additionalDirectories` used for creation

#### Scenario: Capability-gated directory field
- **WHEN** an agent does not advertise `additionalDirectories`
- **THEN** the plugin omits `additionalDirectories` and does not switch the working folder to the vault

### Requirement: Workspace instructions are sent to the agent

When the agent advertises ACP `systemPrompt`, the plugin SHALL append a system-level instruction identifying the vault root and the working directory and stating that existing vault notes may be edited in place while temporary and intermediate files belong in the working directory. The plugin MUST NOT send `systemPrompt` to agents that do not advertise the capability.

#### Scenario: Workspace instructions are appended
- **WHEN** a session starts with the working folder outside the vault
- **THEN** the setup request includes an append-mode system prompt with the vault root, the working directory, and the intermediate-file rule

#### Scenario: Instructions are not duplicated when the vault is the working folder
- **WHEN** a session starts with the vault as the working folder
- **THEN** the system prompt identifies the vault as both the vault root and working directory without asking the agent to keep files outside the vault

#### Scenario: Resume and fork resend the instructions
- **WHEN** an existing session is resumed or forked
- **THEN** the request includes the same system prompt used for creation

#### Scenario: Capability-gated system prompt
- **WHEN** an agent does not advertise `systemPrompt`
- **THEN** the plugin omits the `systemPrompt` field
