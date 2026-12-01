# Taro V2 plan deviations

| Step | Deviation | Reason |
| --- | --- | --- |
| 0.4 | Future stories can print `TODO` with exit code 0. Missing checks for completed phases print `FAIL` and exit 1. Story 6.3 stays `TODO` pending interviews. | The user clarified that future TODOs must allow the phase gate to pass. |
| 1.4 | Path repair also runs when reading the pre-state `history.json` format. | This reader feeds migrated records directly into history trimming, which now rejects test paths outside the package. |
| 1.5 | Confirm a source is inaccessible before emitting the missing-source warning. | The component context loader also returns null for an existing Recorder script because that script exports no component. |
| 2.1 | Each JSONL row includes `schemaVersion`. | This makes the version available when reading a nonempty JSONL file on its own, as required by section 2. |
| 2.3 | The scan cache's conventions file includes exemplars, and its mock-targets file includes shared factories and the root mock store. | These fields exist in the current scanner and compatibility facade. Grouping them in the planned cache files preserves them without expanding the public layout. |
| 2.5 | The Phase 2 audit uses `__grade` and `__init`. | The corresponding public commands are added in Phase 4. The installed commands already expose the behavior the audit must exercise. |
| 2.7 | The backup contains repaired legacy JSON. A migration failure leaves the original `state.json` byte-for-byte intact. | The user confirmed that the backup must follow the same package-relative path rule as the rest of `.taro/`. |
| 3.3 | Rubric audits call the scorer directly and read its four unified dimensions. The old generation dimensions remain available to internal callers. | Public JSON grading arrives in Phase 4. Generation code still reads the existing dimension keys for detailed findings. |
| 4.5 | Public `grade --no-write` skips automatic legacy migration. | A read-only CI grade must leave the working tree untouched. Run `taro migrate` before CI if the package still uses legacy state. |
| 5.1 | Playwright loads inside the shared browser launcher. The SQLite learner, orchestrator, dependencies, and dedicated tests were removed in a follow-up commit after Phase 7. | The shared launcher owns browser startup. Production Knip and a source search found no live callers of the SQLite code. Automatic review deferred the removal until the user approved those paths directly. |
| 5.1 | Convention scanning calls the existing TypeScript parser directly. The duplicate-function tool uses `ts-morph` as a development dependency. | A clean Node 18 consumer install rejected a newer `brace-expansion` dependency pulled in by `ts-morph`. The scanner produced identical convention results with the direct parser. |
| 5.2 | The failed-gate Markdown audit passes `--ratchet`. | Grading without a requested gate can show a negative delta and still exit successfully. |
| 5.6 | The dry-run workflow posts the synthetic fixture grades to one sticky comment on same-repository pull requests. | The hosted check uses the fixture baseline and the same comment command documented for consumers. |
| 6.4 | Init prints a suggestion to ignore the generated report at the repository root. | The existing init output has no ignore suggestions. Store initialization writes a separate `.taro/.gitignore` for state internals. |
| 7.1 | The quick start invokes `report` through `npx` and shows the equivalent `taro report` command for users with the executable on PATH. The audit runs the README commands against a local tarball with npm offline. | Running `npx` to grade leaves no persistent `taro` executable on PATH. The V2 candidate is verified locally under the no-publish constraint. |
| 7.1b | Current documentation uses Taro or `@tr-rtl/cli`. Historical release notes and installer cleanup paths retain the package names they describe. | `AGENTS.md` is ignored and absent in this linked worktree. The instructions provided for this task already use the current naming. |
| 7.4 | The Recorder decision record contains the question and empty Evidence and Decision sections. The story remains `TODO`. | User interviews are outside the implementation scope. |
| Review fix 1 | The public JSON summary adds `compared` and `new`. Ratchets require a baseline, and gated read-only grading requires migrated state. | The review found that CI could report a passed ratchet before any baseline comparisons took place. |
| Review fix 2 | Both workflows require lint, type checking, and the V2 audit. The publish job uses Ubuntu 24.04 for the pinned Chromium build. | The release gates must finish before publishing, and the current Playwright version supports Ubuntu 24.04. |
| Review fix 3 | Both scoring families start at their caps and subtract only emitted negative reasons. Public negative weights use the resulting four-dimension point scale. | The deduction list now reproduces each rounded dimension. Greeting's exact `strong-assertions` result and `role-queries` already verify the static behavior, so it earns full credit without additional interaction, payload, or mock checks. |
| Review fix 4 | The CLI fixture audit enforces minimum gaps of 6 points for the advisory fixtures and 10 points for DOM traversal. The synthetic sample-app baseline was regenerated with `grade --all --update-baseline --force`. | The larger penalties distinguish these issues from the gold fixture. Rubric V2 has not been published, so its rubric version stays at 2. |
| Beta fix 1 | Rubric v3 scores each canonical finding once across the generation and grading analyses. When both detect a finding, Taro uses the stronger normalized contribution and one catalogue dimension. Regex text, loose payload, and unverified scenarios use calibrated single deductions of up to 23, 20, and 55 points on their dimensions. | The previous two contributions inflated deductions. The calibration retains the existing minimum fixture gaps and the F grade for a test with no assertions. |
| Beta fix 2 | Boundary reasons use the kinds the analyser already returns. Helper assertions and positional role selection reuse their existing canonical reasons. | A reason code now identifies a specific finding with the same catalogue fix across files. |
| Beta fix 3 | The combined weak-assertion deduction is capped at 125% of the largest individual deduction. The existing presence-only fixture moves from 79 (C) to 87 (B); the regression test verifies both the uncapped and capped outcomes. | Related lack-of-specificity findings retain independent explanations and share a bounded deduction. |
| Beta fix 4 | The weekly overview groups points by rubric version, labels the transition from the first retained grade date, and displays the file count next to each mean. | Scores across rubric versions are incomparable, and the weekly population can differ even within one rubric. |
| Beta calibration 1 | The scenario and generic mock-call deductions use the amended block-share formula. The full structure deduction for an unverified file is 80 points. The two analyzers publish one `no-assertions` blocker in place of separate file-level absence reasons. | A mock-call contract verifies its scenario. The per-block classification reserves the unverified deduction for blocks with no recognized checks. |
| Beta calibration 1 audit coverage | Audit 1.1 rubric fixture count 9 → 11. Audit 1.5 graded RTL fixture count 11 → 13 and invariant cases 12 → 14. | Covers the two new scenario fixtures. Existing score expectations are unchanged in Part 1. |

## Duplicate detection pairs

| Generation finding | Grading finding |
| --- | --- |
| `regex-text-matchers` | `regex-text-matcher` |
| `testid-queries` | `test-id-queries` |
| `helper-assertions` | `helper-assertion` |
| `loose-payload-matchers` | `loose-payload` |
| `unverified-scenario` | `generic-mock-call-assertions` (mutually exclusive per block, both allowed across distinct blocks) |
| Same code in both | `component-mock-reimplementation`, `duplicate-const-source`, `dynamic-prop-shape-dispatcher`, `generic-component-contract`, `implementation-detail-assertions`, `incomplete-asset-mock`, `manual-dom-repair`, `mixed-reset-boundary`, `no-assertions`, `overloaded-hoisted-state`, `placeholder-render-target`, `query-to-be-defined`, `shared-mutable-mock-state`, `split-async-mock-assertions`, `unverified-scenario` |

The boundary analyser also finds helper-embedded assertions and positional control selection. These overlap with the repository helper-assertion check and the grading positional-role check, respectively.
