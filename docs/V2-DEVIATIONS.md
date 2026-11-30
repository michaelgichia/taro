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
| 5.1 | Convention scanning calls the existing TypeScript parser directly. | A clean Node 18 npm install rejected a newer `brace-expansion` dependency pulled in by `ts-morph`. The scanner uses syntax analysis and produced identical convention results before and after the change. |
| 5.2 | The failed-gate Markdown audit passes `--ratchet`. | Grading without a requested gate can show a negative delta and still exit successfully. |
| 5.6 | The dry-run workflow posts the synthetic fixture grades to one sticky comment on same-repository pull requests. | The hosted check uses the fixture baseline and the same comment command documented for consumers. |
| 6.4 | Init prints a suggestion to ignore the generated report at the repository root. | The existing init output has no ignore suggestions. Store initialization writes a separate `.taro/.gitignore` for state internals. |
| 7.1 | The quick start invokes `report` through `npx` and shows the equivalent `taro report` command for users with the executable on PATH. The audit runs the README commands against a local tarball with npm offline. | Running `npx` to grade leaves no persistent `taro` executable on PATH. The V2 candidate is verified locally under the no-publish constraint. |
| 7.1b | Current documentation uses Taro or `@tr-rtl/cli`. Historical release notes and installer cleanup paths retain the package names they describe. | `AGENTS.md` is ignored and absent in this linked worktree. The instructions provided for this task already use the current naming. |
| 7.4 | The Recorder decision record contains the question and empty Evidence and Decision sections. The story remains `TODO`. | User interviews are outside the implementation scope. |
