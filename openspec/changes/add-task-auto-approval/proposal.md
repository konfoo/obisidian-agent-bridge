# Proposal

## Why

API callers need a way to run a task to completion without a user present, but Agent Bridge currently stops on every permission request. At the same time, the settings screen still exposes an API-key path that is no longer part of the intended authentication model: Agent Bridge should reuse the existing Codex login instead of collecting credentials itself.

## What Changes

- Add an API-only task request option `approval: "manual" | "auto"`, defaulting to `manual`.
- In `auto` mode, automatically select only permission options whose `kind` is `allow_once`.
- Stop the task with `error` when a permission request has no `allow_once` option.
- Stop the task with `error` when the agent sends an elicitation question; do not wait for an answer.
- Keep `mode` and `collaboration_mode` fixed for tasks. Auto-approval does not change the agent's mode or sandbox.
- Do not allow `approval` in note button blocks.
- Expose auto-approval through the public task state and result, and record which permissions were approved.
- Remove the Codex API-key setting and the automatic `auth/login` (`api-key`) path.
- Keep the existing ChatGPT/SSO login flow outside the plugin. The connection test continues to check `initialize` and `auth/status` only.
- Keep the Codex-only setup screen and the existing connection test; remove API-key guidance from settings and documentation.

## Capabilities

### New Capabilities

- `task-execution`: task lifecycle, permission handling, auto-approval, elicitation stop behavior, and task state/result.
- `agent-configuration`: agent setup, existing-login policy, connection testing, and removal of the API-key path.

### Modified Capabilities

- None. This project has no existing specs yet.

## Impact

- Public API: task request, task state, task result, capabilities, and validation.
- Task runtime: `ChatController` permission and elicitation handling, `AgentTask` lifecycle and result.
- Settings: remove API-key storage and API-key-specific auth behavior; keep the Codex setup and connection test.
- Note button blocks: reject the new option instead of silently ignoring it.
- UI: show an auto-approval badge and auto-approved count.
- Documentation: `docs/API.md` and `README.md`.
- Tests: API validation, task lifecycle, permission selection, elicitation stop, and settings cleanup.
