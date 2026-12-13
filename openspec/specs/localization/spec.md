# localization Specification

## Purpose

Defines how the plugin selects its interface language, which text is localized, and what remains language-neutral.

## Requirements

### Requirement: The plugin follows Obsidian's language

The plugin SHALL use English by default and Japanese when Obsidian's language starts with `ja`. Any other language SHALL use English. The language SHALL be read when the plugin loads.

All user-facing plugin text SHALL use the selected language. This includes settings, chat, history, elicitation, notices, commands, and button-block messages. Agent-provided text SHALL remain unchanged.

#### Scenario: Obsidian uses English

- **WHEN** Obsidian's language is `en`
- **THEN** the plugin UI is English

#### Scenario: Obsidian uses Japanese

- **WHEN** Obsidian's language is `ja` or `ja-JP`
- **THEN** the plugin UI is Japanese

#### Scenario: Obsidian uses an unsupported language

- **WHEN** Obsidian's language is neither English nor Japanese
- **THEN** the plugin UI is English

#### Scenario: The agent provides text

- **WHEN** an agent returns a model name, description, tool title, or message
- **THEN** the plugin shows that text unchanged

#### Scenario: The language changes while the plugin runs

- **WHEN** the user changes Obsidian's language
- **THEN** the plugin uses the new language after Obsidian and the plugin reload
