# AGENTS.md

In this repository, **finalize the specification with OpenSpec before implementing**. Implement using **ATDD**.

## 1. Specification first

- Before changing behavior, create a change with `openspec-propose`.
- Prepare `proposal.md`, `specs/`, `design.md`, and `tasks.md`.
- Do not modify implementation code until `openspec validate <change> --strict` passes.
- If you find gaps, contradictions, or missing details in the specification, fix the change spec before changing code.
- If you need to deviate from the specification during implementation, stop and update the change.
- Write specification changes in `openspec/changes/<change>/specs/`. Do not edit `openspec/specs/` directly (only update it during archive / sync).
- Complete one change through apply → verify → archive before moving on to the next change.

## 2. Implement with ATDD

- Treat each `#### Scenario` in the spec as an acceptance criterion.
- Write an acceptance test for each Scenario before implementation.
- Write tests at public boundaries (observable behavior of APIs, tasks, and UI). Do not directly test private functions.
- Run tests. If they are red, make them green with the minimal implementation. If they are green, do not add unnecessary implementation.
- For changes that document existing behavior, you may start green as characterization tests. Even then, record the reason for concluding that "no implementation changes" are needed.
- Do not skip red tests and move on. If a failing test indicates a problem in the specification, fix the spec.
- Name tests so the corresponding Scenario is clear.
- If the mapping between Scenarios and tests is not obvious, put a mapping table in `design.md` or in test comments.

## 3. Order of tasks.md

1. Acceptance tests
2. Minimal implementation (only if acceptance tests were red)
3. Documentation
4. Full verification

For each task, state how completion will be verified. Do not place tests and documentation only at the end.

## 4. Completion criteria

- There is a test for every Scenario.
- `npm test` passes.
- `npm run typecheck` passes.
- `npm run build` passes.
- `openspec validate <change> --strict` passes.
- `docs/API.md` and `README.md` match the specification.
- Archive the change.

## 5. Commands

Use `openspec` for the OpenSpec CLI. In environments where `node` is not on the non-login PATH, run it through a login shell.

```sh
openspec <command>
```

Tests and build:

```sh
npm test
npm run typecheck
npm run build
```

## 6. Prohibitions

- Do not start implementation before writing the spec.
- Do not ignore failing acceptance tests and continue implementing.
- Do not add API fields or behavior not in the specification just to make implementation easier.
- Do not mix multiple unrelated purposes in one change.
- Do not write absolute paths from personal machines, usernames, or local-specific install locations in the repository. Write commands using generic names such as `openspec` and `npm`.
- Put local-specific settings in configuration files excluded from commits or environment variables.

## 7. UI change review

- Do not perform spec sync (updating `openspec/specs/` or archiving) or commit before receiving Before/After review confirmation.
- When changing UI, capture screenshots of the before and after states so they can be compared in review.
- Capture the Before state before implementation and the After state after implementation. If needed, capture both light/dark themes and changed states (waiting, completed, error, etc.).
- Images/GIFs posted to chat must only be the final side-by-side Before/After comparison. Do not post individual Before/After images, pre-comparison GIFs, inspection images, or other intermediate artifacts.
- When visual inspection of intermediate images is needed, do not `read` them in the main session; have a subagent (a separate session) inspect them and receive only text findings, or verify them with DOM, logs, or image-inspection scripts.
- For the final comparison, do not post individual images directly; generate a side-by-side comparison image/GIF, then `read` it in the main session and post it.
- When motion changes are important (streaming, state transitions, terminal updates, etc.), prepare individual Before/After GIFs captured with the same steps and timing for storage, and create a side-by-side comparison GIF for review. Only the side-by-side comparison GIF is posted to chat.
- Ensure screenshots do not contain personal information or business data.
- Do not commit images or videos; save them in a local folder excluded from commits.
- Include Before/After capture and verification tasks in the change's tasks.
