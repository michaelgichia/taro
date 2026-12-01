# How Taro grades a test

Taro produces a deterministic quality score for each RTL test file it grades. The same scorer runs behind `gen`, `geni`, `target`, `grade`, and `regrade`. Scores from the same rubric version are comparable across commands and runs. The scorer uses AST traversal and pattern matching.

For the strict contract shape, see [`taro/references/quality-scoring.md`](../taro/references/quality-scoring.md). This document explains the same system from the "how does it actually decide" angle.

## The four dimensions

Rubric v3 combines generation and existing-test signals. Each scoring dimension starts at its cap. A negative reason records every deduction, capped by the points remaining in that dimension. Positive and neutral observations carry no score credit. Taro normalizes the deductions to the four rubric dimensions. When both analyzers detect the same finding, the canonical reason contributes one deduction.

| Dimension | Weight | Generation signal | Normalized grading signal |
| --- | --- | --- | --- |
| Queries | 25% | Query quality | Robustness / 25 |
| Assertions | 30% | Assertion specificity | Assertion strength / 20 |
| Structure | 20% | Test structure | Mean of readability / 15 and maintainability / 20 |
| Boundaries | 25% | Boundary isolation | Mock fidelity / 20 |

`overall = round(queries * 0.25 + assertions * 0.30 + structure * 0.20 + boundaries * 0.25)`

The normalized grading ratios in the table are multiplied by 100. In a hybrid assessment, each analyzer normally contributes half that scale before deduplication. Calibrated findings with a full normalized analyzer weight use that weight directly. In the public JSON and snapshots, negative reason weights are the effective points lost on that rubric dimension. Subtract their sum from 100 and round to one decimal place to reproduce the displayed value. Taro scores existing tests from their code and records `evidence: "code-only"`. Missing Recorder evidence has zero weight.

### Recoverable points

Each negative reason contributes `reason.weight × RUBRIC_WEIGHTS[reason.dimension]` recoverable points. The stored weight already includes occurrence-share scaling and any weak-assertion cap. For example, a 20-point queries deduction costs 5 points overall because queries carry 25% of the score.

The Evidence UI sums these points per file and per pattern using the latest snapshot of each graded test. File-count order counts a pattern once per affected file. Recoverable points use the stored deductions before the overall score is rounded. [Evidence UI metrics](EVIDENCE-UI.md)

### A. Query Quality

Rewards semantic, accessibility-aligned queries. Penalizes brittle ones.

- Robust queries (positive signal): `getByRole`, `getByLabelText`, `getByText`, `findByRole`, `findByLabelText`, `getByPlaceholderText`, `queryByRole`
- Fragile queries (negative signal): `getByTestId`, `queryByTestId`, `querySelector`, `document.querySelector`, `document.getElementBy*`
- CSS selector regexes flag ID selectors (`#button`), attribute selectors (`[data-testid="..."]`), and standalone class selectors
- Unresolved `taro-query-checkpoint` markers (which `gen` and `target` embed during generation) tank this dimension — they mean the generator could not anchor on a stable selector

### B. Assertion Specificity

Rewards strong, exact matchers. Penalizes vague ones.

- Exact matchers include `toHaveTextContent`, `toHaveValue`, and payload-exact `toHaveBeenCalledWith(...)`.
- Presence and visibility matchers verify whether an element exists or appears. An exact expectation can also verify the resulting content, value, state, or payload.
- Exact-content presence and visibility checks are specific after a user interaction or an awaited Testing Library query or wait in the same block. An awaited local helper that performs one of those steps also qualifies. Exact-content absence checks are specific even before any action. Exact content includes string or template literals for text queries, a string `name` for role queries, and string literals for label, display value, title, or alt text queries. Test IDs, unnamed roles, regexes, and DOM traversal leave these assertions weak. A block with a specific assertion contributes to none of the three weak-assertion findings.
- A block that only checks exact-content presence or visibility on render contributes to `static-render-assertions`. Its full deduction is 50 assertion points, scaled by the share of affected test blocks. It is outside the weak-assertion overlap cap, and each render-only block is excluded from the weak findings.
- Negated mock-call expectations are specific. The generic mock-call finding applies to blocks that assert only positive call presence or count using `toHaveBeenCalled` or `toHaveBeenCalledTimes`. Its full deduction is 80 assertion points.
- Anti-patterns (deduct from matcher count):
  - `expect(screen.getBy*(...)).toBeDefined()` — the query already throws, so `.toBeDefined()` adds no information
  - `toHaveBeenCalledWith(expect.any(...))` or `expect.anything()` for payloads the test explicitly typed
  - `toHaveBeenCalledTimes(...)` and `toHaveBeenCalledWith(...)` split across a `waitFor` boundary instead of co-located inside one callback

Rubric v3 caps the combined deduction for `visibility-assertions-only`, `weak-assertions-only`, and `presence-only-assertions` at 125% of their largest individual deduction. When the cap applies, Taro scales the three weights proportionally and keeps every applicable reason visible. The full presence-only deduction is 56 assertion points. Deductions of 5, 30, and 56 assertion points therefore lose 70 assertion points in total.

### C. Test Structure

Rewards readable, behavior-focused organization. Penalizes generic or hidden structure.

- AST traversal confirms `describe` and `it`/`test` exist
- Penalizes setup helpers that hide `expect()` calls — failures should point at the broken contract, not at a helper
- Penalizes single-test files when component complexity (branches, branch hints) suggests multiple focused cases
- Penalizes duplicated inline renders that should share a `renderWithOverrides` helper or a base-props constant
- A test block is unverified when Taro recognizes no assertion in it. Mock-call matchers verify the block, including negations. The unverified-block deduction scales by `clamp(share * 2, 0.4, 1)`.

### D. Boundary Isolation

Rewards mock contracts that match the real repo. Penalizes drift.

- Counts imported collaborators and checks each has a mock or an intentional pass-through
- Flags shared mutable state controlling mock behavior (e.g. a `let outcome = ...` toggled in `beforeEach`, or a `vi.hoisted(() => ({...}))` factory carrying state)
- Flags `afterEach(cleanup)` blocks that also touch `document.body` — that's the test patching over a leak in the component or portal layer
- Flags component mocks that reimplement behavior instead of asserting the contract shape

## Deductions that scale by share

For the findings below, Taro multiplies the full deduction by `min(share * 2, 1)`. Share is the number of affected items divided by the total of that kind. Affecting half or more of the items costs the full amount. `unverified-scenario` retains a 40% minimum when it applies. The reason includes both counts.

| Finding | Share unit |
| --- | --- |
| `fire-event-usage` | `fireEvent` calls among `fireEvent` and `userEvent` interactions |
| `regex-text-matcher` | Text queries using a regex among all Testing Library text queries |
| `loose-payload` | Call-payload assertions using an asymmetric loose matcher among all call-payload assertions |
| `implementation-detail-assertions` | Class or style assertions among all `expect()` calls |
| `layout-coupled-selectors` | DOM traversal calls among DOM traversal and Testing Library queries |
| `test-id-queries`, `placeholder-queries` | Queries of the named kind among DOM traversal and Testing Library queries, with Recorder queries included for recorded test-ID scoring |
| `presence-only-assertions`, `weak-assertions-only`, `visibility-assertions-only` | Test blocks limited to the named kinds of checks among all test blocks |
| `static-render-assertions` | Blocks checking only exact-content presence or visibility before an action or awaited outcome among all test blocks |
| `hardcoded-fixture` | Test blocks with inline render props among all test blocks, when the file repeats inline fixture setup |
| `unverified-scenario`, `generic-mock-call-assertions` | Test blocks in the respective assertion category among all test blocks |
| `marker-placement-corrections` | Corrected assertion markers among detected assertion markers |

`recorded-query-stability` already uses a weighted average across recorded queries. The dedicated test-ID reason accounts for test-ID queries in that average.

## Grade letter and review gate

The `overall` number maps to a letter:

| Grade | Range  |
| ----- | ------ |
| A     | 90-100 |
| B     | 80-89  |
| C     | 70-79  |
| D     | 60-69  |
| F     | 0-59   |

A negative blocker caps the merged rubric letter at B. A blocker can affect a small share of a large file and deduct few points while still requiring review. When the cap changes an A to a B, `gradeCappedBy` names the highest-weight negative blocker and the CLI and report display its catalogue title. The numeric overall, dimension values, and reason weights stay as scored. `--min-score` and `--ratchet` compare numeric scores.

`requiresReview` is set to `true` (regardless of letter) when any of these hold:

- `overall < 60`
- any negative reason with blocker severity
- repo contract issues were detected during mock review
- a marker quality gate failed
- marker placement conflicts or corrections were required

A score of 60 or higher can still require review when one of the other conditions applies.

## What's inside a `ScoreResult`

Every command emits the same shape:

```jsonc
{
  "overall": 0, // 0-100 weighted aggregate
  "grade": "F|D|C|B|A",
  // gradeCappedBy is present only when a blocker changed the letter
  "evidence": "code-only",
  "rubricDimensions": {
    "queries": 0,
    "assertions": 0,
    "structure": 0,
    "boundaries": 0,
  },
  "signals": {
    "queryCheckpointCount": 0,
    "roleQueryCount": 0,
    "testIdQueryCount": 0,
    "strongAssertionCount": 0,
    "presenceAssertionCount": 0,
    "visibilityAssertionCount": 0,
    "boundaryWarningCount": 0,
    "boundaryIssueCount": 0,
    "branchCoverageRatio": 1,
    "missingMockCount": 0,
    "fireEventCount": 0,
    "hasBasePropsConstant": false,
    "hasOverrideRenderHelper": false,
    "duplicatedInlineRenderCount": 0,
  },
  "reasons": [
    {
      "code": "helper-assertion",
      "dimension": "testStructure",
      "impact": "negative",
      "weight": 16,
      "message": "Shared helpers contain assertions, obscuring which contract actually failed.",
      "severity": "advisory",
    },
  ],
  "blockers": [],
  "requiresReview": false,
}
```

`reasons` is the human-readable explanation of where points came from or went. Reasons describe the scoring signals. The four rubric dimensions determine the overall score.

## Lifecycle: where the score gets computed

A single `gen` or `target` run goes through three scoring touchpoints:

1. **Pre-write audit** (`src/scorer/pre-audit.ts`) — runs `evaluateQualityGates` on the generated code before the file is written. Any `error`-severity issue becomes a _blocking_ reason and aborts the write. Warnings become advisory.
2. **Post-write verification** (`src/scorer/post-verify.ts`) — runs after the file is on disk. Confirms the file still parses and passes basic sanity checks. A failure here invalidates the run.
3. **Final scoring** (`src/scorer/quality-gates.ts`) — produces the `ScoreResult` that gets returned to the caller and snapshotted into `.taro/grades/snapshots.jsonl`.

`grade` skips steps 1 and 2 — it scores an existing file in place. `regrade` reads the previous grade snapshot, rescores, and flags regressions.

Single-file `gen`, `geni`, and `target` flows may run one bounded mock-review repair pass after Taro emits mock-review findings such as `mock-boundary`, `mock-instability`, `mock-lifecycle`, or `mock-support`. When the user passes `--min-score <0-100>`, the threshold applies to the _post-review_ score, not the first pass — so the second pass has a chance to lift the score over the gate.

## Why heuristic instead of LLM-scored

Three properties matter more than smartness:

- **Deterministic** — the same input produces the same score on every machine, every run. CI gates and regression detection both depend on this.
- **Explainable** — every point lost is traceable to a specific `reason` with a `dimension` and `weight`. Reviewers can see what the score is saying.
- **Cheap** — scoring runs locally in milliseconds. It can sit in a hot loop (regrade across a directory) without budget concerns.

The score summarizes test quality from source signals. Taro uses the review flag to surface low scores, unresolved blockers, and repository contract or marker issues.

## State and regression detection

Every scoring run appends to `.taro/grades/snapshots.jsonl`. Taro uses `.taro/grades/files.jsonl` to match snapshots to package-relative test files. It keeps the latest five snapshots per file. The full explanation of the latest score lives in the ignored `.taro/cache/grade-details/` directory.

This is how `regrade` decides whether to roll a test forward or to flag it for manual review.

History comparisons report a numeric delta only when both snapshots use the same rubric version.

Grade writes leave learned conventions and the scan cache alone. Learning picks up the latest grades on `refresh`, `init`, or the next generation bootstrap.

## Bulk grading performance

`node scripts/bench-grade.mjs` grades 2,000 synthetic rubric fixtures with `--no-write`. The first local run took 6.61 seconds on Node 24.14.0. The automated budget is 14 seconds, twice that measurement rounded up. The audit also interrupts a separate writing run after the first persisted batch and verifies that the next run reuses completed grades.

## Reason catalogue

| Code | Dimension | Severity | Follow-up |
| --- | --- | --- | --- |
| `leaf-render-boundary` | boundaries | advisory | Render the module or page that owns the trigger and dialog lifecycle. |
| `inline-hook-mock` | boundaries | advisory | Use a shared mock fixture or render the boundary that owns the hook. |
| `protected-ui-boundary-mock` | boundaries | advisory | Keep the real repository UI wrapper and fix the environment around it. |
| `boundary-warnings` | structure | blocker | Resolve the render or mock boundary warnings shown with the test. |
| `branch-coverage-signal` | structure | advisory | Add a focused test for an uncovered, user-observable branch or event handler. |
| `clean-mock-reset` | structure | info | Keep mock resets and each scenario’s implementation in the owning test lifecycle. |
| `code-only-query-scoring` | queries | info | Review query quality using the test’s semantic roles, labels, and exact text. |
| `component-mock-reimplementation` | boundaries | blocker | Use a minimal mock and verify the contract passed to the component. |
| `duplicate-const-source` | structure | blocker | Give shared IDs, labels, and roles a single source in the test. |
| `dynamic-prop-shape-dispatcher` | boundaries | blocker | Choose a mock by module identity and verify the actual props it receives. |
| `exact-payload-assertions` | assertions | info | Keep exact expectations for typed values passed to collaborators. |
| `fire-event-usage` | structure | advisory | Replace fireEvent with a userEvent interaction that matches what a person does. |
| `generic-component-contract` | structure | advisory | Split broad component tests into named, focused behaviors. |
| `generic-mock-call-assertions` | assertions | advisory | Assert the exact payload as well as the call count. |
| `hardcoded-fixture` | structure | advisory | Reuse a base fixture and override the values that matter to each test. |
| `helper-assertion` | structure | advisory | Move assertions into the tests that own those behaviors. |
| `incomplete-asset-mock` | boundaries | advisory | Expose a stable identity and forward props from the asset mock. |
| `large-suite` | structure | advisory | Group related cases and extract repeated setup to make each behavior easy to find. |
| `layout-coupled-selectors` | queries | blocker | Replace direct DOM traversal with queries by accessible role, name, or label. |
| `loose-payload` | assertions | advisory | Assert the actual known values passed to the mocked collaborator. |
| `manual-dom-repair` | boundaries | blocker | Fix the leak at the component or portal boundary and rely on normal RTL cleanup. |
| `marker-placement-conflicts` | boundaries | blocker | Put each Recorder assertion marker next to the interaction that establishes its outcome. |
| `marker-placement-corrections` | boundaries | advisory | Verify that each generated assertion follows the interaction it is intended to check. |
| `marker-quality-gate-fail` | assertions | blocker | Convert the unresolved Recorder assertion markers into explicit RTL expectations. |
| `marker-quality-gate-pass` | assertions | info | Preserve the converted assertions as the interaction flow changes. |
| `marker-quality-gate-pass-no-markers` | assertions | info | Use explicit RTL expectations for the outcomes you want to protect. |
| `missing-asset-mock` | boundaries | blocker | Use the repository’s asset handling convention for the rendered import. |
| `missing-dynamic-mock` | boundaries | blocker | Scope a mock to the dynamically imported module when it forms a test boundary. |
| `missing-framework-mock` | boundaries | blocker | Use a real framework wrapper or the repository’s framework mock for that dependency. |
| `missing-helper-mock` | boundaries | advisory | Use a real helper or provide the smallest mock that preserves its contract. |
| `missing-hook-mock` | boundaries | advisory | Configure the hook’s provider or mock its return shape for the scenario. |
| `missing-visible-outcome` | assertions | advisory | Add an assertion for the result the user sees after the action. |
| `mixed-reset-boundary` | boundaries | advisory | Choose one complete mock reset strategy for the suite. |
| `multiple-tests` | structure | info | Keep each test focused on a single observable behavior. |
| `no-assertions` | assertions | blocker | Add an assertion that would fail when the expected behavior breaks. |
| `overloaded-hoisted-state` | boundaries | advisory | Keep hoisted spies, constants, and per-test state in separate declarations. |
| `passthrough-module-mock` | boundaries | info | Keep the real module exports and override only the collaborator under test. |
| `placeholder-queries` | queries | advisory | Query form controls by their associated labels or accessible names. |
| `placeholder-render-target` | structure | blocker | Render the actual component or module that owns the behavior. |
| `positional-role-query` | queries | blocker | Select the element by role and accessible name instead of indexing into a list. |
| `presence-only-assertions` | assertions | advisory | Assert an exact text, value, state, or payload that proves the outcome. |
| `query-checkpoints` | queries | blocker | Replace each checkpoint with a stable query supported by the rendered UI. |
| `query-to-be-defined` | assertions | advisory | Use the throwing query directly or assert a meaningful property of its result. |
| `regex-text-matcher` | queries | advisory | Use the exact text string unless the pattern is part of the behavior. |
| `role-queries` | queries | info | Keep role queries tied to the accessible names that users see or hear. |
| `shared-fixtures` | structure | info | Keep the common fixture and override only the values relevant to a case. |
| `shared-mock-support` | boundaries | info | Reuse the repository’s shared mock factory and configure the scenario locally. |
| `shared-mutable-mock-state` | boundaries | advisory | Configure mock state per test through stable hoisted spies. |
| `source-branch-family-gap` | structure | blocker | Add a focused test for the missing branch listed in the score details. |
| `split-async-mock-assertions` | assertions | advisory | Keep call count and payload checks in the same waitFor callback. |
| `strong-assertions` | assertions | info | Keep exact expectations for important visible and collaborator outcomes. |
| `static-render-assertions` | assertions | advisory | Assert the result of a user action or a state change, not only what is present on first render. |
| `test-id-queries` | queries | advisory | Prefer an accessible role, label, or name for the element. |
| `untested-exports` | structure | advisory | Add a focused case for each exported utility named in the score. |
| `unverified-scenario` | structure | advisory | Add a recognized assertion in each affected test block. |
| `visibility-assertions-only` | assertions | advisory | Check the text, value, or state that changes as part of the behavior. |
| `weak-assertions-only` | assertions | advisory | Use a specific matcher that proves the user-visible outcome. |
