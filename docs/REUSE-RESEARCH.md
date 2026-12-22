# Reuse research: OSS Work

Reviewed 2026-12-22. This is an initial compatibility review, not an endorsement
or proof that any candidate can be dropped into OSS Work. The current tracked
checkout does not contain a Worker package manifest, Wrangler configuration,
`src/env.ts`, `src/types.ts`, or the Worker entry point, so dependency/API
compatibility cannot yet be built or tested.

## Candidates

| Project | Useful part | Fit | Decision |
| --- | --- | --- | --- |
| [Cloudflare Agents](https://github.com/cloudflare/agents) | Cloudflare Durable Object agent base, typed callable methods, scheduling, workflows, and human-in-the-loop workflow examples. MIT. | Closest platform match for the missing Worker/DO/approval scaffolding. | **Evaluate first** after the Worker package, bindings, migrations, and deployed class contracts are restored. Do not replace existing APIs until their callers and stored state are inventoried. |
| [Playwright](https://github.com/microsoft/playwright) | TypeScript browser automation, isolated browser contexts, resilient locators, and traces/screenshots on test failure. Apache-2.0. | Strong candidate for reproducible browser-level tests and potentially the local browser executor, if deployment/runtime constraints permit. | **Evaluate for E2E tests first** once a runnable application and package setup exist. The current browser-task route only validates/dispatches an action plan; it does not itself execute a browser. |
| [Browser Use](https://github.com/browser-use/browser-use) | Agent-driven browser operation, structured results, domain restrictions, and recorded run traces. MIT. | Relevant behaviorally, but its agent/runtime model and cloud options are broader than OSS Work's explicit task + local approval design. | **Pattern reference only for now**; avoid adding a second agent loop or cloud dependency without a concrete requirement. |
| [REA](https://github.com/morluto/rea) and [Craft Anything](https://github.com/storytold/craft-anything) | Retained, traceable evidence; clear separation of static/unit/live evidence; explicit verified/partial/unverified reporting. REA is MIT; Craft Anything is MIT or Apache-2.0. | Strong process and reporting references, not Worker/browser runtime components. | **Use the practices**, not their implementation code or product architecture. |

## Existing OSS Work parts to reuse

- `core/worker/src/security/session.ts` — existing request-session parsing used by
  both current routes; do not create a competing session helper.
- `core/worker/src/routes/agent.ts` — existing browser-task request validation,
  bounded action plan, and honest 503 behavior for a missing dispatcher.
- `core/worker/src/routes/planning.ts` — existing runner evidence validation,
  evidence merge, and workflow-event handoff.
- `core/worker/tests/agent-browser-task.test.ts` and
  `core/worker/tests/runner-callback.test.ts` — focused route contract tests with
  mocked bindings. These establish route behavior against the mocks, not live
  browser execution or a deployed Workflow/ Durable Object.

## Next sequence

1. Restore or identify the authoritative Worker manifest, entry point, types,
   Wrangler bindings/migrations, and CI commands. Do not synthesize replacements
   until the expected contracts are confirmed from the project owner/history.
2. Run typecheck and Worker-runtime tests against the actual binding classes.
3. Compare Cloudflare Agents with existing DO/Workflow APIs; adopt only the
   smallest compatible piece and preserve current public contracts and data.
4. Add Playwright E2E coverage for a real local agent/browser and approval flow;
   keep route unit tests as a separate faster layer.
5. Mark each capability verified only after the matching runtime test runs. Keep
   missing deployment credentials or bindings explicitly blocked/unverified.

## Source boundaries

This note summarizes public repository READMEs and license metadata. No source
files, assets, or fixtures were copied. Re-check current licenses and dependency
requirements immediately before adding any dependency or adapting code.
