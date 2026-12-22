---
name: evidence-first-engineering
description: >
  Use when changing OSS Work routes, workflows, runners, browser automation,
  evidence handling, or test infrastructure. Reuse existing project contracts,
  distinguish tests from live behavior, and report unsupported behavior honestly.
---

# Evidence-first engineering for OSS Work

Use this workflow for changes where a passing unit test could be mistaken for a
working end-to-end feature.

## 1. Establish what is actually present

- Read the target route, its callers, tests, and project-local types/config before
  editing. Search the repository for an existing helper, schema, binding, workflow,
  or runner contract before introducing another one.
- Check tracked files and current Git changes. Treat missing files, generated output,
  test doubles, and stale documentation as different facts; do not fill gaps by
  inventing an environment or deployment contract.
- For third-party references, learn the approach and interfaces, not their source
  code or prose. Check the project's dependency and license policy before proposing
  a dependency or copying any reusable material. Prefer an existing OSS Work
  component when it solves the same problem.
- Read `docs/REUSE-RESEARCH.md` for the current candidate shortlist and its
  compatibility boundaries; refresh it when project structure or dependencies
  change.

## 2. Keep evidence and claims aligned

For every material conclusion, record its source and classify it:

| Status | Meaning |
| --- | --- |
| `verified` | A named check ran against the behavior it claims to establish. |
| `partial` | Some behavior is established, with a stated boundary or missing part. |
| `unverified` | Source exists, but the required check/runtime/binding was unavailable. |
| `blocked` | A concrete missing prerequisite prevents the check or implementation. |

Separate observations from inferences and unknowns. A mock test proves the contract
against that mock; it does not prove a deployed Durable Object, Workflow, local
agent, browser, or runner works. Never describe unit-test success as end-to-end
success.

## 3. Change the smallest real contract

- Reuse project auth/session helpers and established route conventions.
- Validate untrusted input at the boundary and preserve bounded input/action limits.
- Keep failure states explicit: absent bindings, disconnected agents, missing
  workflow instances, rejected evidence, and failed runner results must not be
  reported as successful execution.
- Preserve evidence identity and provenance when merging. Do not silently turn
  missing or incomplete evidence into a pass.
- Avoid broad refactors or new dependencies when a focused change to an existing
  contract is sufficient.

## 4. Test the behavior at the right level

- Add a regression test for the behavior changed, including a failure path when
  that path could otherwise be reported as success.
- Use isolated in-memory bindings for route contract tests; assert stored evidence
  and emitted workflow events, not only HTTP status codes.
- Run focused tests first, then the full suite, typecheck, and build/deploy dry run
  when the repository provides those commands. Report each result separately.
- If configuration or runtime components are missing, stop before claiming an
  end-to-end result. State the exact missing prerequisite and keep the live check
  `blocked` or `unverified`.

## 5. Leave a useful verification note

For a non-trivial change, include:

- changed contract and reusable project component(s) found;
- checks run and their exact scope;
- external bindings/runtime behavior not exercised;
- remaining blockers and next executable validation step.

Reference approaches:

- REA's evidence discipline and distinction between static and runtime evidence:
  <https://github.com/morluto/rea>
- Craft Anything's explicit verified/partial/unverified tool status and regression
  practices: <https://github.com/storytold/craft-anything>

These are references for process, not dependencies or copied implementations.
