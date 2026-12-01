# Migrate to Taro V2

Use `@tr-rtl/cli` with Node.js 18 or later. Run these steps from each package that owns a Taro store in a workspace.

## Upgrade the local state

Preview the migration to see the file and snapshot counts and any path repairs. Then migrate explicitly or let a state-writing command such as `taro init`, `taro refresh`, or `taro grade --all` upgrade the store.

```bash
taro migrate --dry-run
taro migrate
```

Migration preserves the five newest snapshots per test and makes paths relative to the package. It stores a repaired legacy copy in `.taro/backup/` and removes `.taro/state.json` after all new files are in place. A failed migration leaves the original state file intact and reports where the backup was written when one is available.

| Path | Contents |
| --- | --- |
| `.taro/profile/packages.json` | Package-level runner, render helper, and test conventions |
| `.taro/grades/files.jsonl` | Test identity and input source |
| `.taro/grades/snapshots.jsonl` | Scores, rubric versions, and weighted reasons |
| `.taro/grades/baseline.json` | Saved scores for the ratchet |
| `.taro/cache/` | Rebuildable scan data and grade details |

Commit `.taro/profile/` and `.taro/grades/` to share the package profile and grades. Keep the cache and the backup local. After cloning, grade immediately or run `taro refresh` to rebuild the cache for generation.

### Test sources

The old `recordingFile` field becomes `source` in `grades/files.jsonl`. A Recorder export is stored as `{"kind":"recording","path":"recordings/checkout.js"}`. A component is stored as `{"kind":"component","path":"src/Checkout.tsx"}`. Source-free tests use `{"kind":"none","path":null}`.

## Read scores under rubric v2

Rubric v2 combines four dimensions into one score. Queries contribute 25%, assertions 30%, test structure 20%, and mock and provider boundaries 25%. Missing Recorder evidence carries zero weight. Legacy snapshots retain rubric v1. Taro displays a numeric delta only between scores that use the same rubric version.

`requiresReview` is true when the score is below 60, a negative reason has blocker severity, repo contract issues were detected, or Recorder marker validation found a failure or placement issue. [Grading rubric and review rules](GRADING.md)

## Rebuild your baseline

Grade the current tests to establish comparable V2 snapshots, then save and verify a fresh baseline.

```bash
taro grade --all
taro grade --all --update-baseline
taro grade --all --ratchet --no-write
```

If the baseline contains a different rubric version, use `taro grade --all --update-baseline --force` to replace it. Commit the refreshed grade files. [Set up grade checks and pull request comments](CI.md)

## Public and installed commands

Use `taro grade` for explicit paths, `--all`, or `--changed <base-ref>`. Use `taro report` to export the Evidence UI, `taro migrate` to upgrade the store explicitly, and `taro ci comment` to post or update the pull request result. Use `taro init` and `taro refresh` to manage the package profile.

Existing agent entrypoints still call `__grade`, `__regrade`, `__init`, `__refresh`, `__target`, `__generate`, and `__overrides`. The CLI manages the split store for these commands.

## Switch report consumers to the static folder

`taro report` now writes `taro-report/` in the package root. If a script uses `--output report.html`, replace it with `--output report` and update any artifact paths to include the whole directory. Passing an HTML filename exits with code 2.

Run `taro report --open` to serve the report on localhost and open the browser. Keep `index.html`, `data.json`, and `_next/` together when hosting it. [Evidence UI guide](EVIDENCE-UI.md)
