---
name: "@tr-rtl/cli-regrade"
description: "Regrade an existing RTL test against the latest file contents, compare it to the latest stored snapshot when present, and persist new progress either in `.taro/grades/snapshots.jsonl` for a single file or in a directory-loop tracker for a batch run."
---

# Taro Regrade

Invoke this skill with `$@tr-rtl/cli-regrade`.

## Purpose

Re-score an existing RTL test in one of two supported modes:

- single-file regrade against `.taro/grades/snapshots.jsonl`
- directory-loop regrade for every matching test in a directory via `{{TARO_RUNTIME_COMMAND}} __regrade <test-directory> --directory-loop`

This skill is example-driven:

- read the current test file or test directory request
- run `{{TARO_RUNTIME_COMMAND}} __regrade <test-file>` for single-file mode and compare the result to the latest matching stored score snapshot when one exists
- apply the shared `ScoreResult` scoring shape openly
- confirm the CLI saved a fresh snapshot for single-file mode so repeated regrades show grade movement over time
- report the directory-loop tracker path and row progress for batch mode

## Inputs

- required: path to an existing `*.test.*` or `*.spec.*` file, or a test directory
- required for directory mode: the request must explicitly include `--directory-loop`

## Guardrails

- Resolve the target's nearest owning `package.json` and run the CLI from that package root.
- Let the CLI match the previous package-relative file, reuse its source, and keep the latest five snapshots per file. The CLI owns all grade writes.
- When the CLI finds no prior score, report the fresh grade as the first stored snapshot.

## Scoring Shape

Score the file dimension by dimension:

- `queryQuality` out of 100
- `assertionSpecificity` out of 100
- `testStructure` out of 100
- `boundaryIsolation` out of 100

Compute the final `overall` score as:

- `queryQuality * 0.30`
- `assertionSpecificity * 0.25`
- `testStructure * 0.20`
- `boundaryIsolation * 0.25`

Map the total to:

- `A`: 90-100
- `B`: 80-89
- `C`: 70-79
- `D`: 60-69
- `F`: 0-59

Manual review is still required when blockers remain or the result is below `80`.

## Worked Examples

### Example A: Healthy Upgrade

Stored state:

- `72 / C`

Current file:

- replaced weak text queries with `getByRole(...)`
- added exact payload assertions
- added a visible success outcome

Expected result:

- new score in the `80s`
- `B`
- append a better snapshot and call out the improvement

### Example B: Regression

Stored state:

- `88 / B`

Current file:

- now renders `<App />`
- lost visible outcome assertions
- added brittle selectors

Expected result:

- score drops into `D` or `F`
- append a worse snapshot
- call out the regression explicitly

### Example C: No Safe Stored Match

The CLI reports that the test has no prior snapshot.

Expected result:

- report the fresh grade
- explain that there was no previous stored snapshot
- confirm the CLI saved the first snapshot

## Workflow

1. Confirm the target path.
2. Stop if the path is missing, inaccessible, or neither a test file nor a directory.
3. If the target is a directory:
   - require the user to pass `--directory-loop`
   - run `{{TARO_RUNTIME_COMMAND}} __regrade <test-directory> --directory-loop`
   - report the tracker path under `.taro/directory-loop/`
   - explain that each row starts as `pending`, becomes `in-progress` when selected, and ends as `completed` with current score threshold, updated score threshold, and follow-up comments
4. For a single file, run `{{TARO_RUNTIME_COMMAND}} __regrade <test-file>` and use its output for the previous score, the updated score, and the delta.
5. Confirm the CLI saved the new snapshot and report the highest-impact fixes.

## Response Contract

Return:

- target file path or directory path
- resolved package root and package-owned `.taro/grades/snapshots.jsonl` or `.taro/directory-loop/` path
- whether the run used single-file mode or `--directory-loop`
- for single-file mode: whether a stored score record was matched
- for single-file mode: previous score and grade when present
- for single-file mode: new per-dimension scores
- for single-file mode: new total and letter grade
- for single-file mode: whether `.taro/grades/snapshots.jsonl` was updated
- for directory-loop mode: the tracker path under `.taro/directory-loop/`
- for directory-loop mode: the batch progress state and completed-row metadata shape
- regression or improvement summary
- top blockers and best next fixes
