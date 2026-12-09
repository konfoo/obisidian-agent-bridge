# Design

## Context

See `proposal.md` for motivation and `specs/task-execution/spec.md` and `specs/agent-configuration/spec.md` for the required behavior.

Tasks currently use a dedicated `ChatController` but always surface permission requests in the task chat. Task `mode` and `collaboration_mode` are locked to the plugin defaults. The public API already has task handles, state subscriptions, results, cancellation, and owner cleanup.

The current working tree also contains an unfinished API-key path: a `codexApiKey` setting, `auth/login` support, and automatic `api-key` authentication. That path is not part of the intended product direction and will be removed.

Codex and Claude Code expose different permission options. ACP standardizes the option envelope and the `allow_once` / `allow_always` / reject kinds, but not mode-changing semantics. Auto approval must therefore stay within `allow_once` and must not interpret agent-specific mode options.

## Goals / Non-Goals

**Goals:**

- Let trusted API callers run a task without manual permission prompts.
- Keep auto approval per-task and opt-in.
- Keep the implementation portable across ACP v2 agents.
- Preserve manual task behavior when `approval` is omitted.
- Report auto-approved operations for audit.
- Remove the plugin-managed API-key path.

**Non-Goals:**

- Changing task `mode`, `collaboration_mode`, or sandbox policy.
- Automatically answering agent questions or OAuth prompts.
- Supporting auto approval in note button blocks.
- Implementing a plugin-initiated login or gateway OAuth flow.
- Automatically selecting `allow_always` or mode-changing options.
- A global auto-approval setting.

## Decisions

### 1. Add `approval: "manual" | "auto"` to the task API

`manual` is the default so existing callers and note buttons keep their behavior. `auto` is explicit and API-only. The public capability list gains `autoApproval: true`.

Alternative: reuse the agent `mode` setting. Rejected because task modes are locked and mode semantics differ between agents.

### 2. Auto approval selects only `allow_once`

The controller scans permission options by `kind`, not by `optionId`. `optionId` values are agent-specific (`allow-once` in Claude Code, `allow_permissions_turn` in Codex, and so on). Selecting `allow_always` would risk persistent permission rules or mode changes.

If no `allow_once` option exists, the task fails with an actionable error. This is safer than silently broadening the grant.

Alternative: select the first allow option. Rejected because it can persist rules or switch modes.

### 3. Questions stop auto tasks

In auto mode, an elicitation is answered with `cancel`, the current turn is cancelled, and the task finishes with `error`. The task does not enter `waiting`, because the API caller may have no UI to answer it.

Manual tasks keep the existing `waiting` behavior.

### 4. Controller exposes task-level hooks

`ChatControllerOptions` gains task-only controls:

- an auto-approval mode;
- a callback for each auto-approved permission;
- a callback when auto approval cannot proceed (no `allow_once` or elicitation).

`AgentTask` uses these callbacks to update its state and to stop with `error`. The controller remains usable for normal chat because the defaults preserve current behavior.

### 5. Task state and result carry audit data

`TaskSnapshot` and the public state gain `approval` and `autoApprovedCount`. `TaskResult` gains an `autoApproved` list containing the permission title and selected option label. The task UI shows an auto-approval badge when applicable.

### 6. Note button blocks reject `approval`

The `agent-bridge` button block parser rejects `approval` with an inline error. Shared notes must not be able to start unattended tasks.

### 7. Remove the API-key path

Remove `codexApiKey`, `buildAgentEnvironment`, `authLogin`, `autoAuthMethodId`, and the API-key guidance. The connection test keeps the existing `initialize` + `auth/status` behavior and the existing-login policy. No data migration is needed because there are no released users.

## Risks / Trade-offs

- **Auto approval bypasses the agent's safety prompts** → Restrict it to API callers, `allow_once`, and explicit `approval: "auto"`; show a badge and audit list; never allow it in note buttons.
- **Some agents may not offer `allow_once`** → Fail with a clear error instead of selecting a broader option.
- **Auto tasks may stop on questions** → This is intentional; the caller receives `error` and can decide whether to retry with a different prompt.
- **Read-only or sandboxed modes may still block work** → Auto approval does not change modes; document that the task mode must permit the requested work.
- **Claude Code plan exit may produce many one-time approvals** → This is acceptable for unattended operation; no persistent mode change is made.
- **Removing API-key support changes settings data shape** → No released users; remove the field and related code directly.

## Migration Plan

1. Remove the API-key setting and auth path from the working tree.
2. Add the `approval` field and validation.
3. Add controller auto-approval and elicitation-stop behavior.
4. Wire task state, result, and UI.
5. Reject `approval` in button blocks.
6. Update tests and documentation.
7. Build, verify in the development vault, and publish.

Rollback is a normal revert of the change; there is no persistent data migration.
