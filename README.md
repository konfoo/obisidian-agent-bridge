# Agent Bridge

English | [日本語](README.ja.md)

A plugin for chatting with ACP (Agent Client Protocol) v2 agents inside Obsidian. Codex is the currently verified agent. Desktop Obsidian only.

> A work-in-progress prototype. The name, distribution method, and license are not decided yet.

## Features

- Streaming conversation, tool status and output (including terminal output), diffs, and stop
- Subagent progress (state, running tool, child conversation) and child cancellation
- Agent-side conversation history (`session/list`) and restoration (`session/resume` with replay). The previous conversation opens automatically on the next start
- Search history by title and working directory. Titles use fuzzy matching; `cwd` uses substring matching
- Delete (`session/delete`) and fork (`session/fork`) conversations. Fork at any user message or from the history list
- Copy a user turn, an assistant message, or a code block
- Export a conversation as Markdown to a vault folder (command or toolbar). One note per session, with model, mode, and token usage in the frontmatter. Optional auto-export after a turn
- Type `[[` in the composer to reference a vault Markdown note. The note body is sent as an embedded resource
- Show agent-advertised slash commands (`availableCommands`) in the `/` menu
- Use skills from the `$` menu when the agent supports them. Agents that advertise `$name` commands, such as Codex, are supported
- Show commands and skills as badges or tokens, separate from normal text
- Answer permission requests and question forms. Long forms use height-based steps and can be collapsed
- Add instructions to an active turn (shown as queued, added to the active turn, or sent as a new turn) or queue them for the next turn
- Attach images by file picker or clipboard paste. Images follow Obsidian's attachment settings, are resized to 2048 px, and are sent as images
- Switch agent-advertised session settings (Permissions, model, reasoning, Fast mode, and others) below the composer
- Embed task buttons in notes with an `agent-bridge` code block. The command creates one with an ID
- Start tasks from an external plugin API, subscribe to state, read the result, and cancel. Supports headless `on-demand`, `focus()`, and notification control
- Run a connection test from settings. It only checks `initialize` and does not spend tokens
- Reconnect after a lost connection and restore the conversation. An instruction with an unknown delivery state can be resent or dismissed

## Language

The UI follows Obsidian's language setting. English is the default, `ja` selects Japanese, and unsupported languages fall back to English.

- A language change takes effect after Obsidian and the plugin reload
- Agent-provided model names, descriptions, tool titles, and messages are not translated
- Plugin API errors are English regardless of the UI language
- Configuration names (`Permissions`, `Build / Plan`, `Fast mode`, and others) stay in English
- UI strings live in `src/i18n/en.ts` and `src/i18n/ja.ts`. Do not hardcode UI copy

## Development

```sh
npm install
npm run build        # writes main.js
npm test             # Vitest
npm run typecheck
npm run check:i18n   # rejects Japanese outside src/i18n/ja.ts
npm run install-dev  # copies to the dev vault (~/Documents/obsidian-codex-dev)
```

Set `AGENT_BRIDGE_DEV_VAULT` to use another dev vault. The Obsidian CLI is available during development.

```sh
obsidian plugin:reload id=agent-bridge vault=obsidian-codex-dev
obsidian command id=agent-bridge:open-chat vault=obsidian-codex-dev
obsidian dev:errors vault=obsidian-codex-dev
```

## Setup

Agent Bridge starts an ACP v2 stdio agent in a separate process. Codex (`codex-acp`) is currently verified.

1. Install Node.js and npm
2. Install `codex-acp` with `npm install -g @agentclientprotocol/codex-acp`
3. Sign in. For ChatGPT / SSO, run `codex login` with the Codex CLI beforehand
4. Open Obsidian settings and run Test connection

`codex-acp` and Codex itself are not bundled with the plugin. If Obsidian cannot see Node.js on PATH, set the full path to `codex-acp` in Advanced → Executable.

Authentication:

- **ChatGPT / SSO**: The plugin never handles login. Sign in with the Codex CLI first. The connection test only shows the `auth/status` result
- **Environment variables**: Agent-specific settings such as `MODEL_PROVIDER` and `CODEX_CONFIG` can be set in Advanced → Environment variables
- The connection test also checks `auth/status` and shows signed in, not signed in, or authentication not required

## Supported agents

ACP v2 is a draft specification and few agents support it. As of December 2026, this plugin has verified Codex.

| Agent | Command | Status |
| --- | --- | --- |
| Codex | `codex-acp` | Verified |
| Claude Code | `claude-agent-acp` | ACP v2 compatible; not verified in this plugin |

Claude Code will be added as a preset after verification. An agent that does not support ACP v2 fails the connection test.

## Settings

- **Connection status**: Test connection runs only `initialize` and checks the agent name, version, ACP v2, and authentication state. It does not create a session or send a prompt
- **Codex setup**: Shows the install command and sign-in steps
- **Let the agent read and write this vault**: Off by default. While off, the agent works outside the vault (default `~/Documents/agent-bridge`) and only receives referenced notes
- **Model and reasoning**: Normally changed from the chat selectors. Settings only explains how to fix the initial values for new conversations
- **Diagnostic log**: Records the connection exchange in the plugin folder. It includes conversation content, so it is off by default
- **Advanced**: Sets the executable, arguments, environment variables, and new-conversation defaults (one `configId=value` per line). Environment variables are stored in plain text in the settings file

## Session settings

ACP v2 `configOptions` are shown below the composer. Permissions, model, reasoning, Fast mode, and other agent-advertised settings can be changed directly.

- `plan` and `build` are not fixed ACP values. Codex returns Plan as `collaboration_mode`
- The selected value's description is shown below the selector. Check the description before choosing a high-impact setting such as Permissions → Full access
- Settings are per session. A value changed in the UI is not carried into a new conversation. Set new-conversation defaults explicitly in Advanced if needed
- Running changes use `session/set_config_option`. Agent-initiated changes arrive as `config_option_update`
- Changing the model can change the available reasoning levels, so the full `configOptions` response replaces the list

## Task buttons in notes

An `agent-bridge` code block places a task button in a note. The Create task button command generates an ID and inserts one at the cursor.

````md
```agent-bridge
type: button
text: Create today's schedule note
prompt: |
  Summarize today's Google Calendar events and meeting URLs,
  then create Calendar/2026-12-07.md.
workspace: vault
config:
  model: gpt-6-luna
  reasoning_effort: high
```
````

Pressing the button opens a new Agent Bridge tab in the right sidebar and starts the task. Permission requests and questions are answered in that tab.

When a task needs input, a notice shows the task name and an Open task button. If several tasks need input, each notice opens its own tab.

| Option | Required | Description |
| --- | --- | --- |
| `type` | Yes | `button` only |
| `id` | No | ID used for state restoration. The command generates one |
| `text` | Yes | Button label |
| `prompt` | Yes | Request to the agent |
| `title` | No | Task tab title |
| `workspace` | No | `configured`, `vault`, or `{ cwd: /path }` |
| `context` | No | `hosting` attaches this note as context |
| `config` | No | Per-task configOptions such as `model` and `reasoning_effort` |

`context: hosting` is useful for "summarize this note" or "extract tasks from this note". It is unnecessary when the prompt is self-contained.

`config` cannot set `mode` or `collaboration_mode`. Tasks use the configured defaults. Setting them renders an inline error instead of a button.

`approval` cannot be used in a note button. Automatic approval is only available through the external plugin API. Setting it renders an inline error instead of a button.

A button always starts a task. Invalid YAML, missing `text` or `prompt`, an unsupported `workspace`, and similar errors render an inline error instead of a button.

Button state is restored only while the plugin is running. It survives a note re-render, but resets when the plugin or Obsidian reloads.

## External plugin API

Other plugins and scripts can start tasks.

```ts
const host = (this.app as unknown as {
  plugins: { plugins: Record<string, { api?: AgentBridgeApi } | undefined> };
}).plugins.plugins["agent-bridge"];

const task = await host?.api?.runTask({
  prompt: "Create today's schedule note",
  title: "Schedule note",
  owner: "google-calendar",
  presentation: "on-demand",
  notify: "none",
  approval: "auto",
  workspace: "vault",
  config: { model: "gpt-6-luna" },
});
```

- Exposed through both `plugin.api` and `window.agentBridgeApi`
- `presentation: "tab"` (default) opens a tab; `"on-demand"` starts without one
- `task.focus()` opens the same conversation even without a tab. An `on-demand` task keeps running after its tab closes
- `task.subscribe()` notifies only `status`, `currentTool`, and `pending` changes, not streaming text
- `prompt` is passed to the agent as-is. API prompts do not resolve `[[...]]`. Include note content in the prompt or let the agent read a vault path. Automatic attachment is only available through `context: hosting` in note buttons; the chat composer resolves `[[...]]`
- Codex skills are invoked by including `$skill-name` in the prompt. The API has no `skills` field
- ACP plan updates are not exposed in task state. Use `status` / `currentTool` / `pending` for progress, and manage step-level progress in the caller's task note
- When `status: "error"`, `failureReason` distinguishes the cause: `needs-input` (a question during auto approval), `permission-unavailable` (no `allow_once`), `agent-error`, `connection-lost`, or `unknown`. `completed` and `cancelled` do not include it
- Read the result with `task.result` and cancel with `task.cancel()`
- `owner` identifies tasks per caller plugin; `listTasks(owner)` and `cancelTasksByOwner(owner)` manage them
- `notify` controls needs-input notices (`always` / `when-hidden` / `none`, default `when-hidden`)
- `terminalNotify` controls completion and failure notices (`always` / `when-hidden` / `none`, default `none`). Notices are shown only for `completed` / `error`, not `cancelled`, and are separate from needs-input notices
- `approval: "auto"` selects only `allow_once` permissions. It is API-only and cannot be used in note buttons
- Automatic approval never selects `allow_always` or changes the mode. A task stops with `error` when `allow_once` is unavailable or the agent asks a question
- The caller plugin owns the task display and state UI. Agent Bridge manages execution and the API handle
- Answer permission requests and questions in the chat opened by `focus()`
- A task's `mode` / `collaboration_mode` are fixed to the configured defaults

See [docs/API.md](docs/API.md) for details.

## History search

The search field in the history modal filters loaded sessions.

- Title: substring plus fuzzy matching
- `cwd`: substring matching
- Space-separated terms use AND
- Case-insensitive
- Path `\` is normalized to `/`, and Unicode to NFC

`session/list` is paged, so search covers **loaded sessions**. When more sessions exist, the modal says so and Load all fetches them.

For full-text conversation search, use Obsidian search on exported Markdown.

```text
path:"Agent Bridge" "token usage"
path:"Agent Bridge" tag:#agent-bridge
path:"Agent Bridge" [model_id:gpt-6-luna]
```

## Export

Each session is exported as one Markdown note. Both automatic and manual export update the existing note for the same session.

The body is the conversation log. The frontmatter records information useful for daily notes and reviews.

| Field | Description |
| --- | --- |
| `title` | Session title |
| `session` | Agent session ID |
| `type` | `agent-session` |
| `date` / `started` | First export date and time |
| `exported` | Last export time |
| `project` | Working directory name |
| `cwd` | Absolute working directory |
| `agent` | Agent name and version |
| `model_id` | Last used model ID |
| `mode` | Permission and sandbox mode ID |
| `collaboration_mode` | Codex Default / Plan |
| `plan_mode` | Whether Plan mode was used |
| `status` | `completed`, `cancelled`, `error`, and so on |
| `turns` | Number of user messages |
| `tokens_total` and others | Accumulated session tokens |
| `cost_amount` / `cost_currency` | Only when the agent reports a cumulative cost |
| `tags` | `agent-bridge` |

Token counts accumulate from ACP v2 `state_update.usage`. Cache reads and writes and reasoning tokens are written only when the agent reports them. `cost` is optional and omitted when not returned.

Per-model breakdowns after a mid-session model change are not recorded. `model_id` is the last value.

## MCP servers

The plugin does not manage MCP servers. Add them to Codex's configuration (`~/.codex/config.toml`). Codex also handles OAuth for servers that require authentication.

MCP tool calls and results appear in the conversation as ACP tool events. MCP Apps UI is not rendered.

## Structure

```
src/
  acp/       ACP v2 connection to the agent
  session/   Builds conversation state from received updates
  api/       Public API for external plugins
  chat/      Conversation controller (send, steer, queue, approvals, questions)
  tasks/     Task management for code blocks and the API
  ui/        Chat view, settings, and dialogs
  i18n/      English and Japanese catalogs
  dev/       Development self-test
```

## Current limitations

- Automatic reconnect is not enabled by default (reconnect manually from the banner or command).
- When restoration fails, the previous conversation remains for reference and a new conversation starts.
- When an agent treats a resend as a duplicate, it may not run the instruction again. Send it again if no response arrives.
- History comes from the agent. The plugin does not store its own history. History in the same working directory can include conversations created by the Codex CLI or app.
- A send receipt remains until the instruction appears in the conversation or the turn ends. It does not carry into the next turn.
- Export destinations are vault folders. The default is `Agent Bridge` and can be changed in settings. Folder and file names support `{{date}}`, `{{date:YYYY-MM-DD}}`, `{{date+1d:...}}`, `{{date<startOf=week>:...}}`, and `{{session}}`.
- Re-exporting the same session updates the existing note. Changing the folder or filename settings does not move existing sessions.
- A task button runs the code block `prompt` as-is. Review it before pressing in shared notes.
- Closing a `tab` task's chat tab cancels the task. An API `on-demand` task keeps running after its tab closes and stops only with `cancel()`.
- Tasks cannot change `mode` or `collaboration_mode`. The configured defaults are used.
- Note references are exported as normalized `[[folder/Note]]` links. Directly attached images are exported as `![[path]]`.
- Images in a note are collected one level deep. The limit is 10 images and 16 MB after base64; extra images are omitted with a notice.
- Attachable image formats are PNG / JPEG / GIF / WebP. GIFs use the first frame, converted to PNG.
- Characters Obsidian forbids in filenames, such as `:`, are replaced with `-` during export. The settings preview shows the actual destination and filename.
- Delete removes a conversation from the agent's history and cannot be undone. Deleting the current conversation starts a new one.
- Fork uses the agent's advertised fork cursor (`cursor_update`). Forks are available at user-turn boundaries, not before the first turn, during an active turn, or in the middle of a tool call.
- ACP v1-only agents are not supported.
- To use Codex MCP servers, use a codex-acp version that supports Codex 0.174 or later (2.13.1 or later).
- LM Studio local models do not support the MCP tool format the current Codex sends, so MCP tools cannot be called through Codex. Cloud models are verified.
