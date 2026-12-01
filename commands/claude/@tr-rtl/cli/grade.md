---
name: "@tr-rtl/cli:grade"
description: Grade an existing RTL test file using Taro's shared ScoreResult rubric and persist a score snapshot in `.taro/grades/snapshots.jsonl`.
argument-hint: "<path/to/test-file>"
allowed-tools:
  - Read
  - Write
  - Glob
argument-instructions: |
  Accept exactly one argument: the path to an existing RTL test file.
  Example: /@tr-rtl/cli:grade src/features/FeatureFlow.test.tsx
  Stop if the input is missing or does not look like a test file.
---

<objective>
Grade an existing React Testing Library test file using the same ScoreResult scorer used by `gen`, `geni`, and `target`.

This command is example-driven:

- read the target test directly
- use minimal repo context
- score each dimension explicitly
- persist a new score snapshot so progress can be tracked over time
- explain the score in the open </objective>

<context>
Target test file: $ARGUMENTS
</context>

<process>
1. Accept exactly one argument: a path to an existing `*.test.*` or `*.spec.*` file.
2. Run `{{TARO_RUNTIME_COMMAND}} __grade <test-file>` and use its output as the scoring source of truth.
3. Read the target test first. Inspect at most 4 additional nearby files only when they materially affect provider wrappers, fixtures, or boundary support.
4. Score these dimensions explicitly:
   - `queries` out of 100
   - `assertions` out of 100
   - `structure` out of 100
   - `boundaries` out of 100
5. Compute the final `overall` score as:
   - `queries * 0.25`
   - `assertions * 0.30`
   - `structure * 0.20`
   - `boundaries * 0.25`
6. Grade mapping:
   - `A`: 90-100
   - `B`: 80-89
   - `C`: 70-79
   - `D`: 60-69
   - `F`: 0-59
7. Manual review is required below 60 or when the CLI reports blockers, contract issues, or marker problems.
8. Calibrate the score with these worked examples:
   - Strong `B` example:
     - uses `renderWithProviders(...)`
     - main interactions use `getByRole(...)`
     - asserts a visible user outcome and the exact payload
     - uses shared fixtures and clean mock resets
   - Brittle `F` example:
     - uses `render(<App />)`
     - uses `container.querySelector(...)` or positional queries
     - only asserts `toBeInTheDocument()` or only mock-call assertions
     - uses inline ad hoc fixtures or reimplements UI-library components in mocks
   - Upgrade example:
     - role queries stay the same
     - exact payload and visible success assertions are added
     - a low `C` often becomes a mid/high `B`
9. The CLI owns persistence and keeps the latest five snapshots per file. Leave the grade files to the CLI.
10. Report:
   - target file
   - surface scan summary
   - previous stored score and grade when present
   - per-dimension scores
   - total and letter grade
   - whether `.taro/grades/snapshots.jsonl` was updated
   - whether manual review is required
   - top blockers
   - the smallest next fixes ordered by impact
</process>

## Managed test rules

For package-wide guidance, run `taro grade --all` and preview the result with `taro rules --dry-run`. Run `taro rules` to refresh the managed block in existing instruction files. Use `--create` to create missing files, `--top <n>` to change the ranked selection, `--add <code>` to pin a pattern, or `--remove <code>` to exclude it. Use `taro rules --check` to check freshness without writing.
