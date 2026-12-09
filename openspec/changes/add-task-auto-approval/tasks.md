# Tasks

## 1. Remove the API-key and plugin-initiated authentication path

- [x] 1.1 Remove `codexApiKey`, `buildAgentEnvironment`, the API-key settings row, and API-key guidance from `src/settings.ts`, `src/settings-parsers.ts`, `src/main.ts`, and `README.md`; verify with `rg "codexApiKey|buildAgentEnvironment|CODEX_API_KEY"` that only unrelated environment-variable documentation remains.
- [x] 1.2 Remove `authLogin` from the agent API and remove `autoAuthMethodId` from the controller and probe; verify `npm run typecheck` passes.
- [x] 1.3 Remove API-key precedence tests from `test/settings-parsers.test.ts` and keep the connection-test auth-state test passing with `npm test -- test/settings-parsers.test.ts test/probe.test.ts`.

## 2. Add the public approval contract

- [x] 2.1 Add `approval?: "manual" | "auto"` to the task request and state/result types, and add `autoApproval` to API capabilities; verify the public types compile with `npm run typecheck`.
- [x] 2.2 Validate `approval` in `src/api/validate.ts` and pass it through `src/api/host.ts`; add API validation tests covering valid and invalid values in `test/api.test.ts`.
- [x] 2.3 Document `approval`, the `allow_once` policy, and the question-stops-task behavior in `docs/API.md`; verify the documented fields match `src/api/types.ts`.

## 3. Implement controller auto-approval and elicitation stop

- [x] 3.1 Add controller options for auto approval, an auto-approved callback, and an auto-stop callback; verify normal chat behavior is unchanged with the existing controller tests.
- [x] 3.2 Auto-select the `allow_once` permission option by `kind` and never select `allow_always`; add a controller/task test that confirms the selected option and the recorded auto-approved count.
- [x] 3.3 Fail an auto-approval task when no `allow_once` option exists; add a test that expects an `error` result and no waiting state.
- [x] 3.4 Cancel elicitations in auto-approval tasks and end with `error`; add a test that expects the task to stop without entering `waiting`.

## 4. Wire task state, result, UI, and note-button restrictions

- [x] 4.1 Add `approval` and `autoApprovedCount` to the task snapshot and `autoApproved` to the task result; verify the API state mapping with a task lifecycle test.
- [x] 4.2 Show an auto-approval badge and count in the task chat view; verify the view builds and the existing UI tests pass.
- [x] 4.3 Reject `approval` in `agent-bridge` button blocks and add a parser test; verify a button block with `approval` renders an inline error.
- [x] 4.4 Update `README.md` with the API-only auto-approval policy, `allow_once` restriction, and question-stop behavior; verify the documented behavior matches the tests.

## 5. Integration verification

- [x] 5.1 Run `npm run typecheck` and `npm test`; verify all tests pass.
- [x] 5.2 Run `npm run build` and `npm run install-dev`, reload the development vault, and verify no plugin errors with `obsidian dev:errors`.
- [x] 5.3 Verify the public API surface in the development vault: `approval` is accepted, `autoApproval` is advertised, and a note button with `approval` is rejected.
- [x] 5.4 Review `git status` for only intended files and confirm `openspec/changes/add-task-auto-approval` remains the planning artifact.

## Workflow follow-up

- Archive the change after implementation and verification are complete.
