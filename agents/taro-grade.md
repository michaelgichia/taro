---
name: "@tr-rtl/cli-grade"
description: "Grade an existing React Testing Library test file using Taro's shared ScoreResult rubric, then persist a score snapshot in `.taro/grades/snapshots.jsonl`. Use when a user wants a score for an existing test without regenerating it."
---

# Taro Grade

Invoke this skill with `$@tr-rtl/cli-grade`.

## Purpose

Assess an existing RTL test file using the same `ScoreResult` scorer used by `gen`, `geni`, and `target`.

This skill is intentionally example-driven:

- read the target test directly
- use minimal repo context
- run `{{TARO_RUNTIME_COMMAND}} __grade <test-file>` first, then explain the shared scorer result explicitly
- confirm the CLI stored a snapshot for the current test
- persist the shared scorer result in the open with the published scoring rubric

## Inputs

- required: path to an existing `*.test.*` or `*.spec.*` file

## Minimal Context Rules

Read in this order:

1. the target test file
2. resolve the test's nearest owning `package.json`
3. at most 4 nearby files that materially affect provider wrappers, fixtures, helper setup, or boundary support

If that context is still ambiguous, say so directly instead of expanding the scan.

## State Persistence Rules

Run from the target test's owning package root. The CLI matches the test's package-relative path, preserves the source link, and keeps the latest five snapshots. The CLI owns persistence under `.taro/grades/`.

## Scoring Shape

Score the file dimension by dimension:

- `queries` out of 100
- `assertions` out of 100
- `structure` out of 100
- `boundaries` out of 100

Compute the final `overall` score as:

- `queries * 0.25`
- `assertions * 0.30`
- `structure * 0.20`
- `boundaries * 0.25`

Map the total to:

- `A`: 90-100
- `B`: 80-89
- `C`: 70-79
- `D`: 60-69
- `F`: 0-59

Manual review is required below 60 or when the CLI reports blockers, contract issues, or marker problems.

## Worked Examples

Use these examples to calibrate the score instead of inventing a second scoring system.

### Example A: Strong Existing Test

Traits:

- `renderWithProviders(...)` or a package-standard render helper
- main interactions use `getByRole(...)`
- asserts a visible user outcome and the exact mutation payload
- shared fixtures come from a mock store or stable factory
- mocks reset cleanly in `beforeEach`

Typical result:

- `82-90`
- usually `B`
- manual review often `no`

### Example B: Brittle Existing Test

Traits:

- `render(<App />)`
- `container.querySelector(...)` or positional `getAllByRole(...)[1]`
- only `toBeInTheDocument()` or only `expect(mock).toHaveBeenCalled()`
- inline ad hoc fixtures
- design-system components reimplemented in mocks

Typical result:

- `0-59`
- usually `F`
- manual review `yes`

### Example C: Borderline Test Upgraded By Better Assertions

Before:

- role queries were acceptable
- the test only asserted that a dialog stayed visible

After:

- keeps the role queries
- adds exact payload assertions
- adds a visible success outcome

Typical movement:

- from low `70s` / `C`
- to mid/high `80s` / `B`

## Workflow

1. Confirm the target path.
2. Stop if the file is missing or does not look like a test file.
3. Read the test and summarize:
   - render boundary
   - query strategy
   - assertion strategy
   - fixture strategy
   - mock/reset strategy
4. Run `{{TARO_RUNTIME_COMMAND}} __grade <test-file>` and read the prior snapshot and current score from its output.
5. Explain each dimension using the CLI result.
6. Confirm the CLI saved the snapshot.
7. Report the total, grade, blockers, delta versus the previous stored grade when one exists, and the smallest next fixes ordered by impact.

## Response Contract

Return:

- target file path
- resolved package root and package-owned `.taro/grades/snapshots.jsonl` path
- surface scan summary
- previous stored score and grade when present
- per-dimension scores
- total and letter grade
- whether `.taro/grades/snapshots.jsonl` was updated
- whether manual review is required
- top blockers
- the best next fixes ordered by impact

## Managed test rules

For package-wide guidance, run `taro grade --all` and preview the result with `taro rules --dry-run`. Run `taro rules` to refresh the managed block in existing instruction files. Use `--create` to create missing files, `--top <n>` to change the ranked selection, `--add <code>` to pin a pattern, or `--remove <code>` to exclude it. Use `taro rules --check` to check freshness without writing.
