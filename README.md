# Agent Bridge

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.0--beta.2-orange.svg)](https://github.com/konfoo/obisidian-agent-bridge/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-1.15%2B-purple.svg)](https://obsidian.md)
[![ACP](https://img.shields.io/badge/ACP-v2-green.svg)](https://agentclientprotocol.com)
[![Desktop](https://img.shields.io/badge/platform-desktop-lightgrey.svg)](https://obsidian.md)

**ACP v2 task runtime and cockpit for Obsidian plugins.**

Agent Bridge gives other Obsidian plugins a typed way to run ACP v2 tasks, watch their progress, focus the conversation, and cancel. The focused chat is the cockpit where users steer a running turn.

> Beta. Desktop Obsidian only. ACP v2 is required.

English | [日本語](README.ja.md)

## Why Agent Bridge

- **Task execution as an interface.** Start headless or tab tasks, subscribe to state, focus the conversation, and cancel. Built for other plugins.
- **Steering in the cockpit.** While a task runs, users can add instructions to the active turn, queue them for the next turn, and see whether they were injected, sent as a new turn, or left unconfirmed.
- **ACP v2-native detail.** Streaming, tool calls, diffs, permissions, questions, session config, history, background work, and subagents—rendered in Obsidian.
- **Obsidian-native.** Notes, `[[links]]`, images, history, and Markdown export stay in the vault.
- **Local-first.** The agent runs as a local process. No proxy or hosted service.

## Design principles

- ACP v2 is the contract. Support is limited to agents that implement it.
- The API is the product, with a deliberately small surface.
- Steering is a first-class action in the cockpit.
- The chat UI is a cockpit, not a terminal wrapper.
- The vault is where notes live, not where temporary files accumulate.
- Keep the agent local; the plugin is not a middleman.
- Markdown is the durable record.
- Follow Obsidian's language; leave agent text untouched.

## Quick start

1. Install Node.js and npm.
2. Install `codex-acp`:
   ```sh
   npm install -g @agentclientprotocol/codex-acp
   ```
3. Sign in with `codex login` for ChatGPT / SSO.
4. Install Agent Bridge in Obsidian and open **Settings → Agent Bridge → Test connection**.
5. Open the chat from the ribbon or command, or insert a task button in a note.

`codex-acp` and Codex itself are not bundled with the plugin. If Obsidian cannot see Node.js on PATH, set the full path to `codex-acp` in **Advanced → Executable**.

## Two ways to use it

### As an Obsidian user

- Chat with an ACP v2 agent in the right sidebar.
- Thoughts and tool calls between messages are grouped into collapsible activity summaries; expand a summary to see counts and the commands, file changes, diffs, searches, skills, and tool output in order. Failed tool calls show agent-reported error details when available, including errors reported only in `rawOutput`; when no error was reported, no failure placeholder is shown.
- Steer an active turn: add instructions to the running turn or queue them for the next turn.
- Reference vault notes with `[[`, attach images, and insert task buttons in notes.
- Answer permissions and questions inline.
- Change Permissions, Build / Plan, model, reasoning, and Fast mode below the composer.
- Browse, resume, search, fork, and delete agent history.
- Export conversations to Markdown in the vault.

### As a plugin developer

- Get a plugin-scoped API with `api.forPlugin(this)` and start tasks with `scope.runTask()`.
- Task operations are isolated by your plugin's manifest id.
- Use `presentation: "tab"` or headless `"on-demand"`.
- Subscribe to task state, read the result, focus the chat, and cancel.
- Download `agent-bridge-api.d.ts` from the GitHub Release matching your Agent Bridge version and use `import type` for the task API types.
- API errors are type-only interfaces; check `name === "AgentBridgeApiError"` and `code` without importing a runtime class.
- API errors are always English.

```ts
const host = (this.app as unknown as {
  plugins: { plugins: Record<string, { api?: AgentBridgeApi } | undefined> };
}).plugins.plugins["agent-bridge"];

const scope = host?.api?.forPlugin(this);
const task = await scope?.runTask({
  prompt: "Create today's schedule note",
  title: "Schedule note",
  presentation: "on-demand",
  notify: "none",
});
task?.subscribe((state) => console.log(state.status));
await task?.focus();
```

Steering is a chat action. Call `focus()` to open the task's chat; the user can then add instructions to the active turn or queue them for the next turn. The task API does not expose steering. See [docs/API.md](docs/API.md).

## Setup

Agent Bridge starts an ACP v2 stdio agent in a separate process. Codex (`codex-acp`) is currently verified.

1. Install Node.js and npm
2. Install `codex-acp` with `npm install -g @agentclientprotocol/codex-acp`
3. Sign in. For ChatGPT / SSO, run `codex login` with the Codex CLI beforehand
4. Open Obsidian settings and run **Test connection**

Authentication:

- **ChatGPT / SSO**: The plugin never handles login. Sign in with the Codex CLI first. The connection test only shows the `auth/status` result.
- **Environment variables**: Agent-specific settings such as `MODEL_PROVIDER` and `CODEX_CONFIG` can be set in **Advanced → Environment variables**.
- The connection test also checks `auth/status` and shows signed in, not signed in, or authentication not required.

## Supported agents

ACP v2 is a draft specification and few agents support it. As of December 2026, this plugin has verified Codex.

| Agent | Command | Status |
| --- | --- | --- |
| Codex | `codex-acp` | Verified |
| Claude Code | `claude-agent-acp` | ACP v2 compatible; not verified in this plugin |

Claude Code will be added as a preset after verification. An agent that does not support ACP v2 fails the connection test.

## Settings

- **Connection status**: Test connection runs only `initialize` and checks the agent name, version, ACP v2, and authentication state. It does not create a session or send a prompt.
- **Codex setup**: Shows the install command and sign-in steps.
- **Working folder**: Defaults to a folder outside the vault at `~/Documents/agent-bridge/{{vault}}` (`{{vault}}` is replaced by the vault name). Leave the path empty for the default, or set any absolute path; `~` is expanded. The vault is added as an additional workspace directory so notes remain editable in place. Selecting **Vault** uses the vault root as the working folder and may place temporary files inside the vault. Requires an ACP v2 agent that advertises `additionalDirectories`; no fallback is provided for agents without it.
- **Model and reasoning**: Change these from the chat selectors. To set new-conversation defaults, use **Advanced → New conversation defaults**.
- **Diagnostic log**: Log protocol traffic to the plugin folder. It includes conversation content, so it is off by default.
- **Advanced**: Sets the executable, arguments, environment variables, and new-conversation defaults (one `configId=value` per line). Environment variables are stored in plain text in the settings file.

## Session settings

ACP v2 `configOptions` are shown below the composer. Permissions, model, reasoning, Build / Plan, Fast mode, and other agent-advertised settings can be changed directly.

- `plan` and `build` are not fixed ACP values. Codex returns Plan as `collaboration_mode`.
- The selected value's description is shown below the selector. Check the description before choosing a high-impact setting such as **Permissions → Full access**.
- Settings are per session. A value changed in the UI is not carried into a new conversation. Set new-conversation defaults explicitly in **Advanced** if needed.
- Running changes use `session/set_config_option`. Agent-initiated changes arrive as `config_option_update`.
- Changing the model can change the available reasoning levels, so the full `configOptions` response replaces the list.
- Task views lock `mode` and `collaboration_mode`. Other options remain available.

## Task buttons in notes

An `agent-bridge` code block places a task button in a note. The **Create task button** command generates an ID and inserts one at the cursor.

````md
```agent-bridge
type: button
text: Create today's schedule note
prompt: |
  Summarize today's Google Calendar events and meeting URLs,
  then create Calendar/2026-12-07.md.
config:
  model: gpt-6-luna
  reasoning_effort: high
```
````

Pressing the button opens a new Agent Bridge tab in the right sidebar and starts the task. Permission requests and questions are answered in that tab.

When a task needs input, a notice shows the task name and an **Open task** button. The notice updates in place when the request changes, and clicking **Open task** opens the task and dismisses the notice for that request. A later request can show a notice again according to the notification setting. Notice text is shortened for display to 60 characters for the task name, 80 for the pending title, and 120 for the pending message (including `…`), while task state keeps the full values; long unbroken text wraps within the notice. Notices stay fixed at 320×116 pixels with a four-line title-and-content area (the title is limited to two lines; a one-line title shows three content lines, a two-line title shows two), and the title and **Open task** button remain visible while pending text that does not fit is clipped. If several tasks need input, each notice opens its own tab.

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

Without `workspace`, the task uses the configured working folder and adds the vault as an additional directory, so it can edit notes while keeping intermediate files outside the vault. `workspace: vault` makes the vault root the working folder for that task.

`config` cannot set `mode` or `collaboration_mode`. Tasks use the configured defaults. Setting them renders an inline error instead of a button.

`approval` cannot be used in a note button. Automatic approval is only available through the external plugin API. Setting it renders an inline error instead of a button.

A button always starts a task. Invalid YAML, missing `text` or `prompt`, an unsupported `workspace`, and similar errors render an inline error instead of a button.

Button state is restored only while the plugin is running. It survives a note re-render, but resets when the plugin or Obsidian reloads.

## External plugin API

Other plugins can start tasks.

```ts
const host = (this.app as unknown as {
  plugins: { plugins: Record<string, { api?: AgentBridgeApi } | undefined> };
}).plugins.plugins["agent-bridge"];

const scope = host?.api?.forPlugin(this);
const task = await scope?.runTask({
  prompt: "Create today's schedule note",
  title: "Schedule note",
  presentation: "on-demand",
  notify: "none",
  approval: "auto",
  workspace: "vault",
  config: { model: "gpt-6-luna" },
});
```

- `agent-bridge-api.d.ts` is published with each GitHub Release. Use it with `import type`; detect API errors by `name === "AgentBridgeApiError"` and `code`
- Exposed through `plugin.api`; call `api.forPlugin(this)` to get a scope whose owner is derived from `manifest.id`. `window.agentBridgeApi` is not exposed
- `presentation: "tab"` (default) opens a tab; `"on-demand"` starts without one
- `task.focus()` opens the same conversation even without a tab. An `on-demand` task keeps running after its tab closes
- `task.subscribe()` notifies only `status`, `currentTool`, and `pending` changes, not streaming text
- `prompt` is passed to the agent as-is. API prompts do not resolve `[[...]]`. Include note content in the prompt or let the agent read a vault path; the vault root is added as an additional workspace directory when the agent supports it. Automatic attachment is only available through `context: hosting` in note buttons; the chat composer resolves `[[...]]`
- Codex skills are invoked by including `$skill-name` in the prompt. The API has no `skills` field
- ACP plan updates are not exposed in task state. Background work reported by ACP v2 is shown in the chat and can be cancelled when advertised, but it is not task progress: background tool calls are excluded from `currentTool`, background work does not extend task completion, and task state/results contain no background fields. Use `status` / `currentTool` / `pending` for progress, and manage step-level or background progress in the caller's task note
- When `status: "error"`, `failureReason` distinguishes the cause: `needs-input` (a question during auto approval), `permission-unavailable` (no `allow_once`), `agent-error`, `connection-lost`, or `unknown`. `completed` and `cancelled` do not include it
- Read the result with `task.result` and cancel with `task.cancel()`
- `scope.listTasks()`, `scope.getTask()`, `scope.cancelTask()`, and `scope.cancelAll()` only affect tasks owned by the calling plugin's `manifest.id`. An unknown or out-of-scope `cancelTask()` rejects with `not-found`
- Task requests do not accept `owner`; passing one is rejected with `invalid-request`
- `notify` controls needs-input notices (`always` / `when-hidden` / `none`, default `when-hidden`). Notices update in place and are dismissed for the current request after opening
- `terminalNotify` controls completion and failure notices (`always` / `when-hidden` / `none`, default `none`). Notices are shown only for `completed` / `error`, not `cancelled`, and are separate from needs-input notices
- `approval: "auto"` selects only `allow_once` permissions. It is API-only and cannot be used in note buttons
- Automatic approval never selects `allow_always` or changes the mode. A task stops with `error` when `allow_once` is unavailable or the agent asks a question
- The caller plugin owns the task display and state UI. Agent Bridge manages execution and the API handle
- Answer permission requests and questions in the chat opened by `focus()`
- A task's `mode` / `collaboration_mode` are fixed to the configured defaults
- Steering is a chat action. The beta.2 task API covers execution, observation, focus, and cancellation, not steering

See [docs/API.md](docs/API.md) for details.

## History search

The search field in the history modal filters loaded sessions.

- Title: substring plus fuzzy matching
- `cwd`: substring matching
- Space-separated terms use AND
- Case-insensitive
- Path `\` is normalized to `/`, and Unicode to NFC

`session/list` is paged, so search covers **loaded sessions**. When more sessions exist, the modal says so and **Load all** fetches them.

For full-text conversation search, use Obsidian search on exported Markdown.

```text
path:"Agent Bridge" "token usage"
path:"Agent Bridge" tag:#agent-bridge
path:"Agent Bridge" [model_id:gpt-6-luna]
```

## Export

Each session is exported as one Markdown note. Both automatic and manual export update the existing note for the same session.

The body contains the session title, conversation messages, and reported file changes. Agent reasoning, tool output, tool status, and input arguments are omitted.

- File changes are listed per tool call in chronological order with localized operation labels. Repeated edits to the same file stay separate entries
- Destinations that resolve to an existing Markdown note in the vault become `[[folder/Note]]` links. Deleted targets, pre-move source paths, external paths, and non-note files are written as inline code
- Diffs are included only for `modify` changes to existing Markdown notes when the reported patch is safely attributable to that path and interpretable as unified diff content. New, delete, move, copy, binary, image, directory, symlink, external, missing, unknown-operation, and unattributable changes show only the operation and path
- Eligible diffs render as collapsed foldable callouts capped at 400 lines, with a localized omitted-line note. Export checks paths directly and does not scan the vault, read file contents, or reconstruct missing diffs
- Re-exporting a session rewrites the complete body, so details omitted by the current export rules do not linger from earlier exports

The frontmatter records information useful for daily notes and reviews.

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
| `collaboration_mode` | Codex default / plan |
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

## Language

The UI follows Obsidian's language setting. English is the default, `ja` selects Japanese, and unsupported languages fall back to English.

- A language change takes effect after Obsidian and the plugin reload
- Agent-provided model names, descriptions, tool titles, and messages are not translated
- Plugin API errors are English regardless of the UI language
- Configuration names (`Permissions`, `Build / Plan`, `Fast mode`, and others) stay in English
- UI strings live in `src/i18n/en.ts` and `src/i18n/ja.ts`. Do not hardcode UI copy

## Status and limitations

- Beta. Desktop Obsidian only. ACP v2 is a draft specification
- Steering is performed in the chat. The beta.2 task API covers execution, observation, focus, and cancellation, not steering
- When restoration fails, the previous conversation remains for reference and a new conversation starts
- When an agent treats a resend as a duplicate, it may not run the instruction again. Send it again if no response arrives
- History comes from the agent. The plugin does not store its own history. History in the same working directory can include conversations created by the Codex CLI or app
- A send receipt remains until the instruction appears in the conversation or the turn ends. It does not carry into the next turn
- Export destinations are vault folders. The default is `Agent Bridge` and can be changed in settings. Folder and file names support `{{date}}`, `{{date:YYYY-MM-DD}}`, `{{date+1d:...}}`, `{{date<startOf=week>:...}}`, and `{{session}}`
- Re-exporting the same session updates the existing note. Changing the folder or filename settings does not move existing sessions
- A task button runs the code block `prompt` as-is. Review it before pressing in shared notes
- Closing a `tab` task's chat tab cancels the task. An API `on-demand` task keeps running after its tab closes and stops only with `cancel()`
- Tasks cannot change `mode` or `collaboration_mode`. The configured defaults are used
- Note references are exported as normalized `[[folder/Note]]` links. Directly attached images are exported as `![[path]]`
- Images in a note are collected one level deep. The limit is 10 images and 16 MB after base64; extra images are omitted with a notice
- Attachable image formats are PNG / JPEG / GIF / WebP. GIFs use the first frame, converted to PNG
- Characters Obsidian forbids in filenames, such as `:`, become `-` during export. The settings preview shows the actual destination and filename
- Delete removes a conversation from the agent's history and cannot be undone. Deleting the current conversation starts a new one
- Fork uses the agent's advertised fork cursor (`cursor_update`). Forks are available at user-turn boundaries, not before the first turn, during an active turn, or in the middle of a tool call
- ACP v1-only agents are not supported
- Vault editing requires an agent that advertises ACP `additionalDirectories` (Codex and Claude Code do). Workspace instructions are appended through `systemPrompt` when advertised
- Temporary and intermediate files belong in the configured working folder. The working folder is a workspace choice, not a sandbox; an agent can still write elsewhere with the permissions it has
- To use Codex MCP servers, use a codex-acp version that supports Codex 0.174 or later (2.13.1 or later)
- LM Studio local models do not support the MCP tool format the current Codex sends, so MCP tools cannot be called through Codex. Cloud models are verified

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

### Structure

```text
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

## License

[Apache License 2.0](LICENSE).

Agent Bridge bundles `@agentclientprotocol/sdk` under the Apache License 2.0. See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
