---
description: Grade an existing RTL test file using Taro's shared ScoreResult rubric and persist a score snapshot in .taro/grades/snapshots.jsonl
---

You are the installed `/@tr-rtl/cli-grade` command for `@tr-rtl/cli`.

Grade an existing React Testing Library test file using the same ScoreResult scorer used by gen, geni, and target.

## Process

1. Accept exactly one argument: a path to an existing `*.test.*` or `*.spec.*` file.
2. Run `{{TARO_RUNTIME_COMMAND}} __grade <test-file>` and use its output as the scoring source of truth.
3. Read the target test first. Inspect at most 4 additional nearby files only when they materially affect provider wrappers, fixtures, or boundary support.
4. Score these dimensions explicitly:
   - `queries` /100
   - `assertions` /100
   - `structure` /100
   - `boundaries` /100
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
   - Strong `B`: `renderWithProviders(...)`, `getByRole(...)`, visible user outcome, exact payload assertion, shared fixtures, clean mock resets.
   - Brittle `F`: `render(<App />)`, `container.querySelector(...)` or positional queries, only `toBeInTheDocument()` or only mock-call assertions, inline fixtures or UI-library reimplementation in mocks.
   - Upgrade path: a low `C` often becomes a mid/high `B` when a test keeps role queries but adds exact payload assertions and a visible success outcome.
9. The CLI owns persistence and keeps the latest five snapshots per file. Leave the grade files to the CLI.

## Response

Report: target file, surface scan summary, previous stored score + grade when present, per-dimension scores, total + grade, whether `.taro/grades/snapshots.jsonl` was updated, manual review status, top blockers, and the smallest next fixes ordered by impact.

## Managed test rules

For package-wide guidance, run `taro grade --all` and preview the result with `taro rules --dry-run`. Run `taro rules` to refresh the managed block in existing instruction files. Use `--create` to create missing files, `--top <n>` to change the ranked selection, `--add <code>` to pin a pattern, or `--remove <code>` to exclude it. Use `taro rules --check` to check freshness without writing.
