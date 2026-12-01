# Taro V2 Implementation Plan

Baseline: local `~/workspace/taro`, `main` at `ae3d967` ("enforce package-local Taro state"), which is one commit ahead of `origin/main`. Revision 2, 2026-11-30: fact-checked against that checkout. Section 15 lists what changed from revision 1.
Evidence: source read of `src/`, plus `.taro/state.json` from `@digitax/dashboard` (Taro 1.6.0, 167 snapshots, 76 files, 6.0 MB).

File and line references below are against `ae3d967`. Re-check them before editing if `main` has moved.

---

## 0. How to run this plan

### Rules

1. Work the phases in order. Each phase lists the stories it closes.
2. A story is done only when its audit passes. "Code merged" is not done.
3. Every audit is a command with an expected result. No audit relies on reading code and agreeing with it.
4. All audits are collected in one script, `scripts/audit-v2.mjs`, built in Phase 0 and extended in every phase. It prints one PASS or FAIL line per story and exits non-zero on any FAIL. It runs in CI on every PR.
5. One PR per phase step where possible. Each PR adds or updates its own audit check in the same commit as the feature.
6. Bugs found along the way go in section 11 with a regression test, even when the fix is one line.
### Definition of done for the release

```
pnpm lint:check && pnpm type:check && pnpm test:run && pnpm build && node scripts/audit-v2.mjs
```

All five succeed, and `audit-v2` prints PASS for every story ID in section 12.

### What this plan cannot guarantee

- Story 6.3 (find out whether the Recorder path is unused or just hard) is research. Its audit checks that a decision record exists, not that the decision is right.
- Rubric weights in Phase 3 are starting values. The golden fixtures are the contract. Tune the numbers until the fixtures pass, then freeze them.
---

## 1. Root causes found in the code

These drive the design. Each has a fix in a later phase.

| # | Problem | Where | Effect |
|---|---|---|---|
| R1 | `recordingFile` is stored raw. `testFile` is normalised, `recordingFile` is not. | `src/core/state.ts:1629` (`appendGeneratedTestRecord`), `src/core/graded-test-history.ts:100` | Absolute paths like `/Users/michaelgichia/...` in committed state. 94 occurrences in the DigiTax file. |
| R2 | Callers pass absolute paths into R1. | `src/cli/commands/target.ts:626, 895, 1188, 1346`; `src/cli/commands/generate.actors.ts:704` | Same as R1. |
| R3 | On regrade the stored path is resolved and read. A missing file returns `null` without warning. | `src/cli/commands/grade-runner.ts:108-132`; `src/core/component-score-context.ts:535-543` | On another laptop or in CI the component is not found, so the same test is scored without component context. Scores differ by machine and nobody is told. |
| R4 | `testFile` also falls back to an absolute path when it is outside the project root. | `src/core/state-paths.ts:93-104` (`normalizeGeneratedTestHistoryPath`) | Same class of bug as R1, rarer. |
| R5 | `recordingFile` holds a component path for `target` runs. | `target.ts:626` passes `componentPath` | The field name lies. 33 of 76 DigiTax files have a `.tsx` component in it. |
| R6 | `requiresReview` is true whenever either family scores under 80. The under-80 rule is documented in `docs/GRADING.md` ("scores under 80 always send the test back to a human"), so the rule is intended. The defect is that it is applied per family and ORed. | `src/core/scorer.ts:1703`, `src/core/existing-test-grader.ts:573`, merged with OR in `src/core/test-quality-scorer.ts:49` | The grading family averages 62 on DigiTax, so the flag is true on 167 of 167 records. |
| R7 | Overall score is a plain average of two families with different scales. `docs/GRADING.md` documents only four weighted dimensions and does not mention the second family, so code and docs disagree. | `src/core/test-quality-scorer.ts:43-45` | Generation uses 0-100 dimensions weighted 30/25/20/25. Grading sums five capped sub-scores (25/15/20/20/20) starting from a base of 45. Result: no file reaches an A. |
| R8 | Grade thresholds are written three times: two `toGrade` functions and one inline ladder. | `existing-test-grader.ts:130`, `test-quality-scorer.ts:10`, inline in `calculateAggregateScore` at `scorer.ts:1481-1508` | Thresholds can drift apart. |
| R9 | Code-only grading adds a negative reason for missing Recorder evidence. | `src/core/scorer.ts:1148-1159` (code `code-only-query-scoring` at line 1151, weight 6) | Top blocker on DigiTax (33 files) and it describes the input, not the test. |
| R10 | Every grade write rewrites the whole state file, rewrites `summary.md`, then rescans the repo. The rescan exists because grade history feeds score-aware learning (`state-weighting.ts`). | `state.ts:1672-1674` and `graded-test-history.ts:141-142` (`writeTaroState` then `refreshTaroState`) | Bulk grading 2,000 files would do 2,000 full rescans and 2,000 rewrites of a 6 MB file. |
| R11 | Grading bootstraps full project state before scoring. | `grade-runner.ts:138` (`runLoadOrBootstrapStateWorkflow`) | A fresh CI checkout scans the whole repo to grade one file. |
| R12 | Learned scan data and grade history live in one file. | `TaroState` in `src/types/state.ts:266` | 5.2 MB of the 6.0 MB is scan output (`boundaryProfiles` 821 KB, `boundaryExemplars` 820 KB, `renderTargets` 561 KB, `conventions` 448 KB). Grades are 756 KB. |
| R13 | Non-RTL tests are counted as test files. | `conventions.testFiles` includes `e2e/authentication.spec.ts` | Playwright specs would be graded with an RTL rubric in a bulk run. |
| R14 | Grade commands are internal only. | `src/index.ts:29-55` (`__grade`, `__regrade`, ...) | No public `taro grade` to call from CI. The public CLI only installs. |
| R15 | Directory-loop tracker file names are built from an absolute path when the directory is outside the project root. | `src/cli/commands/target-directory-tracker.ts:47-62` (`toDisplayPath` fallback) | Taro's own `.taro/directory-loop/` contains `__Users__michaelgichia__workspace__namiri__...uae.md`. Same class of bug as R1, in a file name. |
| R16 | `TARO_VERSION` is hardcoded and stale. | `src/version.ts` says `"1.6.0"`; `package.json` says `1.7.1` | `taro --version` prints 1.6.0 and every state file is stamped 1.6.0. The DigiTax state's `taroVersion` cannot be trusted. |
| R17 | Every command loads Playwright at startup. | `src/index.ts` imports all commands statically; `src/core/resolver.ts:20-25` imports `chromium` as a value | `--version` takes about 1.6 s. A CI job running `npx @tr-rtl/cli grade` installs Playwright and the native `better-sqlite3` build to score text files. |
| R18 | `better-sqlite3` is only used by dead code. | `src/learner/storage.ts` is imported only by `src/core/orchestrator.ts`, which nothing imports | A native dependency in every install, with no live use. |
| R19 | Grade errors print twice. | `src/cli/commands/grade.ts:41-45` and the catch block call both `console.error` and `process.stderr.write` | Duplicate error lines on stderr. |

---

## 2. Target `.taro/` layout

Design rules:

- One file per entity. Each file maps to one database table.
- Every row has a stable ID. Rows refer to each other by ID only.
- Every path is package-relative, POSIX separators, no leading `./`. The root is the package root returned by `resolveTaroPackageRoot` (`src/core/package-root.ts`): the nearest directory with a `package.json` that has no `workspaces` field. That is the directory that contains `.taro/`. Wherever this plan says "repo-relative" or "repo root", read "package-relative" and "package root".
- Every file carries its own `schemaVersion`. Files can be read alone.
- History is append-only JSON Lines. Config and indexes are JSON.
- Derived data is never committed.
```
.taro/
  manifest.json                 committed   registry of files and schema versions
  overrides.json                committed   unchanged from v1
  grades/
    files.jsonl                 committed   one row per graded test file
    snapshots.jsonl             committed   one row per grading run, append-only
    baseline.json               committed   ratchet floor per file
  profile/
    packages.json               committed   small per-package signals (runner, import style, helpers)
  cache/                        gitignored  rebuildable with `taro refresh`
    scan/<packageKey>/
      conventions.json
      render-targets.json
      boundary-profiles.json
      boundary-exemplars.json
      interaction-contracts.json
      mutation-lifecycles.json
      mock-targets.json
      mock-recommendations.json
      instability-warnings.json
    grade-details/<fileId>.json latest full result per file (signals, reasons with messages)
  directory-loop/*.md           gitignored  existing agent-loop trackers, unchanged apart from the R15 file-name fix
  summary.md                    gitignored  derived
  playwright/, visual/          gitignored  unchanged
  .gitattributes                committed   `grades/*.jsonl merge=union`
  .gitignore                    committed   ignores cache/, summary.md, playwright/, visual/
```

`<packageKey>` is the package path with `/` replaced by `__`, and `.` written as `_root`.

### 2.1 IDs

```
fileId     = first 12 hex chars of sha1(packagePath + "\n" + testFile)
snapshotId = first 16 hex chars of sha1(fileId + "\n" + createdAt + "\n" + contentHash)
contentHash = "sha256:" + sha256 of the test file bytes
```

IDs are deterministic, so two machines grading the same file produce the same `fileId`.

### 2.2 `manifest.json`

```json
{
  "schemaVersion": 3,
  "taroVersion": "2.0.0",
  "rubricVersion": 2,
  "createdAt": "2026-09-11T08:12:31.659Z",
  "updatedAt": "2026-12-01T10:00:00.000Z",
  "files": {
    "grades/files.jsonl": { "schemaVersion": 1 },
    "grades/snapshots.jsonl": { "schemaVersion": 1 },
    "grades/baseline.json": { "schemaVersion": 1 },
    "profile/packages.json": { "schemaVersion": 1 }
  }
}
```

### 2.3 `grades/files.jsonl` (table `test_files`)

One line per test file. Rewritten sorted by `fileId` on change.

```json
{"fileId":"a1b2c3d4e5f6","packagePath":".","testFile":"src/app/x/tests/Foo.test.tsx","source":{"kind":"component","path":"src/app/x/Foo.tsx"},"firstGradedAt":"2026-09-11T08:12:36.792Z"}
```

`source` replaces `recordingFile` (fixes R5):

| `source.kind` | Meaning | `source.path` |
|---|---|---|
| `"recording"` | Generated from a Recorder export | repo-relative path of the `.js` export |
| `"component"` | Generated by `target`, or linked to a component | repo-relative path of the component |
| `"none"` | Existing test graded with no known source | `null` |

`source.path` is never absolute. A path outside the repo is stored as `null` with `kind: "none"`.

### 2.4 `grades/snapshots.jsonl` (table `grade_snapshots`)

Append-only. Target size about 700 bytes per line (v1 records average 4,526 bytes).

```json
{"snapshotId":"0f9e8d7c6b5a4321","fileId":"a1b2c3d4e5f6","createdAt":"2026-12-01T10:00:00.000Z","rubricVersion":2,"taroVersion":"2.0.0","contentHash":"sha256:...","evidence":"code-only","overall":84,"grade":"B","requiresReview":false,"dimensions":{"queries":90,"assertions":80,"structure":85,"boundaries":82},"reasons":[{"code":"fire-event-usage","dimension":"queries","impact":"negative","weight":8,"severity":"advisory"}]}
```

- `evidence`: `"recording"` or `"code-only"`.
- `reasons` hold codes and weights only. Human messages live in `cache/grade-details/` and in the reason catalogue (Phase 3).
- History cap stays at 5 snapshots per `fileId` (existing behaviour in `trimGeneratedTestHistory`). Make it configurable later, not now.
### 2.5 `grades/baseline.json` (table `baselines`)

```json
{
  "schemaVersion": 1,
  "rubricVersion": 2,
  "updatedAt": "2026-12-01T10:00:00.000Z",
  "entries": { "a1b2c3d4e5f6": { "testFile": "src/app/x/tests/Foo.test.tsx", "overall": 84 } }
}
```

Keys sorted. `testFile` is repeated so the file is readable alone.

### 2.6 `profile/packages.json` (table `package_profiles`)

Per package: `packagePath`, `packageName`, `scannedAt`, `testFileCount`, `rtlTestFileCount`, and the six signals (`importStyle`, `runner`, `jestDomSetup`, `mockPattern`, `folderPattern`, `fileExtension`) with `evidence` trimmed to 5 entries, plus `renderHelpers`, `providerWrappers`, `fixtureRoots`, `teaching`, `playwrightAuth`, `warnings`. Everything else from `TaroPackageProfile` moves to `cache/scan/`.

### 2.7 Database mapping

| File | Table | Primary key | Foreign keys |
|---|---|---|---|
| `grades/files.jsonl` | `test_files` | `fileId` | `packagePath` to `package_profiles` |
| `grades/snapshots.jsonl` | `grade_snapshots` | `snapshotId` | `fileId` to `test_files` |
| `snapshots[].reasons[]` | `snapshot_reasons` | (`snapshotId`, `code`) | `snapshotId`, `code` to `reason_catalog` |
| `grades/baseline.json` | `baselines` | `fileId` | `fileId` to `test_files` |
| `profile/packages.json` | `package_profiles` | `packagePath` | none |
| reason catalogue (in package) | `reason_catalog` | `code` | none |

The DB import is out of scope for V2. The layout is chosen so that import is a row-for-row copy with no transformation.

---

## 3. Phase 0: Safety net

Stories: none. Everything after depends on it.

### Steps

**0.1 Fixture repo.** `vitest.config.ts` includes `tests/**/*.{test,spec}.ts`, so the Playwright-style spec below would be collected. Add `"tests/fixtures/**"` to `test.exclude` in `vitest.config.ts`, to the ignores in `eslint.config.mjs`, and to `knip.json` before adding fixtures.

Create `tests/fixtures/sample-app/`: a tiny React package (its `package.json` must have no `workspaces` field, so it is a valid Taro root) with
- `package.json` (name `sample-app`), `src/components/Greeting.tsx`, `src/components/Form.tsx`
- `src/components/tests/Greeting.test.tsx`, `src/components/tests/Form.test.tsx`
- `e2e/login.spec.ts` (Playwright style, imports `@playwright/test`, for R13)
**0.2 Golden rubric fixtures.** Create `tests/fixtures/rubric/`:

| File | Content | Expected in v2 |
|---|---|---|
| `gold.test.tsx` | Follows every rule in `agents/taro-generate.md`: `userEvent`, exact text matchers, setup helper returning `{ user, ...renderResult }`, exact payload assertions, shape-only `vi.mock` | overall >= 90, grade A, `requiresReview: false` |
| `fire-event.test.tsx` | Gold, but `fireEvent` everywhere | lower than gold, reason `fire-event-usage` present |
| `dom-traversal.test.tsx` | Gold, plus `container.querySelector` and `.closest()` | lower than gold, reason `layout-coupled-selectors` present |
| `regex-matchers.test.tsx` | Gold, with `/text/i` matchers | lower than gold, repo-contract issue `regex-text-matcher` present |
| `loose-payload.test.tsx` | Gold, with `expect.anything()` on typed values | lower than gold, repo-contract issue `loose-payload` present |
| `presence-only.test.tsx` | Only `toBeInTheDocument()` and `toBeVisible()` | grade C or below, reason `presence-only-assertions` or `weak-assertions-only` present |
| `no-assertions.test.tsx` | Renders, asserts nothing | grade F, reason `no-assertions`, `requiresReview: true` |
| `class-assertions.test.tsx` | Asserts Tailwind class names | lower than gold |

**0.3 Legacy state fixtures.** Create `tests/fixtures/state/`:
- `v2-absolute-paths.json`: synthetic v2 state for `sample-app` with `recordingFile` values in four forms: POSIX absolute inside another user's home (`/Users/someone/work/sample-app/src/components/Greeting.tsx`), Windows absolute (`C:\\Users\\someone\\sample-app\\src\\components\\Form.tsx`), already relative, and `null`.
- Do not commit the real DigiTax `state.json`. It contains internal file paths from a private repo.
**0.4 Audit script skeleton.** Create `scripts/audit-v2.mjs`:
- A registry: `check("1.1", "Single overall score", async () => {...})`.
- Each check returns `{ pass: boolean, detail: string }`.
- Runs against a temp copy of `tests/fixtures/sample-app` so it never touches the repo's own state.
- Output: one line per story, `PASS 1.1 Single overall score` or `FAIL 1.1 ... <detail>`. Exit 1 on any FAIL. Stories with no check yet print `TODO` and count as FAIL.
- Add `"audit:v2": "pnpm build && node scripts/audit-v2.mjs"` to `package.json` scripts. Do not name it `audit`: `pnpm audit` is pnpm's built-in dependency audit and would run instead.
**0.5 CI.** Add `pnpm audit:v2` as a non-blocking step in `.github/workflows/dry-run.yml` now. Make it blocking in Phase 8.

### Audit for Phase 0

```
pnpm audit:v2
```

Expected: script runs, prints every story ID from section 12 as `TODO`, exits 1.

---

## 4. Phase 1: Path fix as a 1.7.2 hotfix

Ship this before V2. It is small and it stops new bad data today.

Bugs closed: R1, R2, R3, R4. Story 2.2 partly.

### Steps

**1.1 One normaliser.** In `src/core/state-paths.ts` add:

```ts
export function toRepoPath(projectRoot: string, filePath: string | null | undefined): string | null
```

- `null` or empty in, `null` out.
- Convert backslashes to `/` first.
- Resolve against `projectRoot`, then reuse `normalizeRepoRelativePath`.
- If the result is outside the repo, return `null`. Never return an absolute path.
**1.2 Apply at the write choke points, not at callers.**
- `src/core/state.ts:1656`: `recordingFile: toRepoPath(projectRoot, record.recordingFile)`.
- `src/core/graded-test-history.ts:127`: same.
- Leave the five callers in R2 alone. One choke point is easier to audit than five.
**1.3 Fix the `testFile` fallback.** In `normalizeGeneratedTestHistoryPath` (`state-paths.ts:93`), remove the absolute fallback. If the test file is outside the repo, throw `Error("Test file is outside the project root: <path>")`. `appendSelectedTargetOutputRecord` and `finalizeGeneratedOutput` already catch and log a skipped state update.

**1.4 Repair on read.** In `src/core/state.validation.ts`, add `repairStoredPath(projectRoot, value)` and run it over `recordingFile` and `testFile` of every record after parsing:

1. Convert backslashes to `/`.
2. If relative and not starting with `../`: keep.
3. If absolute and inside `projectRoot`: make relative.
4. If absolute and outside `projectRoot` (written on another machine): drop leading path segments one at a time until `existsSync(join(projectRoot, suffix))` is true. Keep the longest matching suffix.
5. No suffix matches: `null` for `recordingFile`. For `testFile`, drop the record and add a warning.
`safeParseTaroState` currently takes only the payload. Add an optional `projectRoot` parameter, pass it from `state.ts:921` region where the file is read.

**1.5 Warn when the source is missing.** In `grade-runner.ts` `resolveRecordedComponentScoreContext`: if `recordingFile` is set and `loadComponentScoreContext` returns `null`, push a follow-up comment: `Source file not found: <path>. Scored without component context.` Print it to stderr.

**1.6 Tracker file names (R15).** In `target-directory-tracker.ts` `toDisplayPath`, remove the absolute fallback at line 47. A directory outside the package root is an error now that `resolveTaroPackageRoot` picks the root from the target. Add a test in `target-directory-tracker.test.ts`.

**1.7 Version (R16).** Replace the literal in `src/version.ts` with a value read from `package.json` at build time (generate `src/version.ts` in `scripts/build-hooks.js`, or read `../package.json` relative to `import.meta.url`). Add a test asserting `TARO_VERSION === packageJson.version`. Add the same assertion to `audit-v2.mjs` as `BUG-R16`.

**1.8 Duplicate errors (R19).** Keep `process.stderr.write`, drop the paired `console.error` calls in `grade.ts` and `regrade.ts`.

**1.9 Tests.**
- `src/core/tests/state-paths.test.ts`: `toRepoPath` for POSIX absolute inside, absolute outside, Windows path, relative, `../` escape, `null`.
- `src/core/tests/state.test.ts`: `appendGeneratedTestRecord` called with an absolute `recordingFile` writes a relative one.
- New `src/core/tests/state.validation.repair.test.ts`: load `v2-absolute-paths.json` against a temp copy of `sample-app`, assert all four forms resolve as specified.
- `src/cli/commands/tests/grade-runner` (new or existing): missing source produces the warning.
### Audit for Phase 1

Add check `BUG-R1` to `audit-v2.mjs`:

1. Copy `sample-app` to a temp dir A. Run `node dist/index.js __target <abs path to Greeting.tsx>` or, if `target` needs a model step, call `appendGeneratedTestRecord` directly with an absolute path.
2. Read every string value in `.taro/` JSON files recursively.
3. FAIL if any value matches `^(/|[A-Za-z]:[\\/])` or contains the temp dir path or `os.homedir()`.
4. Copy `.taro/` from A into a second temp dir B at a different absolute path. Run `__grade` on the same test in both.
5. FAIL if `overall` differs between A and B.
Manual check on DigiTax after upgrading to 1.7.2:

```
cd digitax/packages/dashboard
node <taro>/dist/index.js __refresh
grep -c '"/Users/' .taro/state.json     # expected: 0
grep -c '"recordingFile": "src/' .taro/state.json   # expected: 33 or more
```

---

## 5. Phase 2: Split the state

Stories: 2.1, 2.2, 2.3. Bugs: R5, R10, R11, R12.

### Steps

**2.1 Types.** New `src/types/store.ts` with `TaroManifest`, `TestFileRow`, `GradeSnapshotRow`, `SnapshotReason`, `BaselineFile`, `PackageProfileFile`, matching section 2. Keep `TaroState` in `src/types/state.ts` as the legacy read type only.

**2.2 Schemas.** New `src/core/store/schemas.ts`: one zod schema per file. Export `STORE_SCHEMA_VERSION = 3` and per-file versions.

**2.3 Store modules.** New directory `src/core/store/`:

| Module | Responsibility |
|---|---|
| `paths.ts` | Returns the path of each store file from `projectRoot`. The only place that knows the layout. |
| `ids.ts` | `computeFileId`, `computeSnapshotId`, `computeContentHash`. |
| `jsonl.ts` | `readJsonl(path, schema)`, `appendJsonl(path, rows)`, `rewriteJsonl(path, rows)`. Atomic write through temp file and rename, same pattern as `writeTaroState`. Skips and reports malformed lines instead of throwing. |
| `manifest.ts` | Read, write, `touch(updatedAt)`. |
| `grades.ts` | `upsertTestFile`, `appendSnapshots(rows[])` (batch), `latestSnapshotByFile()`, `historyForFile(fileId)`, `trimHistory(cap = 5)`. |
| `baseline.ts` | Read, write, `raise(entries)`. |
| `profile.ts` | Read and write `profile/packages.json`. |
| `scan-cache.ts` | Read and write each `cache/scan/<packageKey>/*.json`. Missing cache returns `null`. |
| `details.ts` | Write and read `cache/grade-details/<fileId>.json`. |
| `gitfiles.ts` | Ensure `.taro/.gitignore` and `.taro/.gitattributes` exist with the lines in section 2. |

**2.4 Compatibility facade.** Keep the public functions other modules import from `#core/state.ts`, and reimplement them on the store:
- `runLoadOrBootstrapStateWorkflow` assembles a `TaroState`-shaped object from `profile` + `scan-cache` + `grades`. This keeps `generate`, `target`, and the scan code compiling during the transition.
- `writeTaroState` splits the object and writes each part through the store.
- `appendGeneratedTestRecord` becomes a thin wrapper over `grades.upsertTestFile` + `grades.appendSnapshots`. Remove the `refreshTaroState` calls at `state.ts:1674` and `graded-test-history.ts:142` (fixes R10).
- Learning still needs grade history. `state-weighting.ts` reads only `testFile`, `createdAt`, `quality.overall`, and `requiresReview` from each record, so the slim snapshot rows carry everything it needs. Feed `generatedHistoryForLearning` from `grades.latestSnapshotByFile()` in `state.actors.ts:119-129`. Consequence of removing the per-grade refresh: learned weights update on the next `refresh`, `init`, or `generate` bootstrap, not after every grade. State this in `docs/GRADING.md`.
**2.5 Grade path without bootstrap.** In `grade-runner.ts`, replace `runLoadOrBootstrapStateWorkflow` with direct reads: `grades.historyForFile` for the matched record, `profile` for the package path (fall back to nearest `package.json` when no profile exists). Grading must work with an empty `.taro/` (fixes R11).

**2.6 `source` model.** Map on write:
- `generate` (Recorder) passes `{ kind: "recording", path }`.
- `target` passes `{ kind: "component", path }`. At `target.ts:1180` it is `"recording"` when `commandOptions.recording` is set, else `"component"`.
- `grade` and `regrade` reuse the stored source, else `{ kind: "none", path: null }`.
- Add a `source` parameter to `finalizeGeneratedOutput` and `appendGeneratedTestRecord`. Keep `recordingFile` accepted as a deprecated alias for one release.
**2.7 Migration.** New `src/core/store/migrate.ts`, `migrateLegacyState(projectRoot)`:

1. Trigger: `.taro/state.json` exists and `.taro/manifest.json` does not.
2. Parse with the existing v1 and v2 schemas (`safeParseTaroState`), including Phase 1 path repair.
3. Copy `state.json` to `.taro/backup/state.v2.<timestamp>.json`. Add `backup/` to `.taro/.gitignore`.
4. Write `profile/packages.json` and `cache/scan/**` from `packages`.
5. For each `generatedTests` and `gradedTests` record: compute `fileId`; build the `TestFileRow` (source kind: `.js` path means `recording`, any other non-null path means `component`, `null` means `none`); build the `GradeSnapshotRow` with `rubricVersion: 1`, `evidence` from whether reason `code-only-query-scoring` is present, `contentHash: null`, v1 dimensions mapped into the four v2 dimensions with the Phase 3 mapping, and reasons reduced to code, dimension, impact, weight, severity.
6. Write `manifest.json` last. Its presence is the commit marker.
7. Delete `state.json` only after every write succeeded. On any error: remove partial new files, leave `state.json` untouched, print the error and the backup path, exit 2.
8. Print a summary: files, snapshots, paths repaired, paths nulled.
Run automatically at the start of every command, and expose as `taro migrate` with `--dry-run`.

**2.8 Hooks and docs.** `README.md:373` and `docs/USER-GUIDE.md:102` tell users to commit `.taro/state.json` so learned profiles reach teammates and CI. This plan reverses that for the scan cache: `profile/packages.json` and `grades/` are committed, the heavy scan output is rebuilt locally. Rewrite both passages and say what a teammate must run after cloning (`taro refresh`, or nothing if they only grade). `src/cli/commands/tests/` and `src/install/tests/` contain tests that lock installed prompt output; expect them to fail when `agents/*.md` and `commands/**` change, and update them in the same PR. Update `hooks/taro-statusline.js`, `hooks/taro-context-monitor.js`, and `hooks/state-paths.js` to check `manifest.json`. Update `docs/context-monitor.md` and reference files under `agents/` and `commands/` that mention `.taro/state.json` (grep for `state.json` across `agents/`, `commands/`, `docs/`, `src/`). The regrade skill currently tells the agent to edit `.taro/state.json` by hand (`agents/taro-regrade.md`); change it to say the CLI owns persistence.

**2.9 Tests.**
- Unit tests per store module in `src/core/store/tests/`.
- `migrate.test.ts`: migrate `v2-absolute-paths.json`; assert row counts match, no absolute paths, backup exists, `state.json` removed; assert an injected write failure leaves `state.json` intact.
- Round-trip test: facade `runLoadOrBootstrapStateWorkflow` after migration returns the same `packages` keys and the same number of history records as before.
### Audits for Phase 2

**Story 2.1 (grade history separate from scan cache)**
1. In a temp `sample-app`: `taro init`, then `taro grade src/components/tests/Greeting.test.tsx`.
2. PASS if `grades/files.jsonl`, `grades/snapshots.jsonl`, `manifest.json`, `profile/packages.json` exist; `state.json` does not exist; `git check-ignore .taro/cache/scan/_root/conventions.json` exits 0; `git check-ignore .taro/grades/snapshots.jsonl` exits 1.
3. Grade the same file a second time. PASS if `git status --porcelain .taro` lists only `grades/snapshots.jsonl` and `manifest.json`.
4. Delete `.taro/cache/`, grade again. PASS if exit code is 0 and the score is unchanged.
**Story 2.2 (repo-relative paths only)**
Same recursive scan as `BUG-R1`, now over every file under `.taro/` including `cache/`. Zero absolute paths. Then the two-directory score comparison from Phase 1.

**Story 2.3 (automatic upgrade)**
1. Temp `sample-app` with `tests/fixtures/state/v2-absolute-paths.json` copied to `.taro/state.json`.
2. Run `taro grade <file>`.
3. PASS if: exit 0; `manifest.json` has `schemaVersion: 3`; one file exists under `.taro/backup/`; `state.json` is gone; snapshot count equals legacy `generatedTests.length` + 1.
4. Failure path: make `.taro/grades` a read-only file before running. PASS if exit code is 2 and `state.json` still exists byte-identical.
Manual check on DigiTax:

```
cp -r .taro /tmp/taro-before
taro migrate --dry-run     # prints: 76 files, 167 snapshots, 94 paths repaired
taro migrate
wc -l .taro/grades/files.jsonl        # 76
wc -l .taro/grades/snapshots.jsonl    # 167
du -sh .taro/grades                   # under 300 KB
git status --porcelain .taro | wc -l  # small: grades, manifest, profile, gitfiles, state.json deleted
```

---

## 6. Phase 3: One trustworthy score (rubric v2)

Stories: 1.1, 1.2, 1.3, 1.4. Bugs: R6, R7, R8, R9.

### Steps

**3.1 Single grade function.** Add `toGrade` to `src/core/score-utils.ts`. Delete the copies at `existing-test-grader.ts:130` and `test-quality-scorer.ts:10`, and replace the inline ladder in `calculateAggregateScore` (`scorer.ts:1491-1507`) with a call to it. Thresholds stay 90/80/70/60.

**3.2 Rubric constants.** New `src/core/rubric.ts`:

```ts
export const RUBRIC_VERSION = 2;
export const RUBRIC_WEIGHTS = { queries: 0.25, assertions: 0.30, structure: 0.20, boundaries: 0.25 };
```

**3.3 Unified dimensions.** Replace the family average in `mergeScoreFamilies` (`test-quality-scorer.ts:39`). Normalise each grading sub-score to 0-100 by dividing by its cap (`robustness/25`, `readability/15`, `assertionStrength/20`, `mockFidelity/20`, `maintainability/20`), then combine:

| v2 dimension | From generation (0-100) | From grading (normalised) |
|---|---|---|
| `queries` | `queryQuality` | `robustness` |
| `assertions` | `assertionSpecificity` | `assertionStrength` |
| `structure` | `testStructure` | mean of `readability`, `maintainability` |
| `boundaries` | `boundaryIsolation` | `mockFidelity` |

Each v2 dimension is the mean of its two inputs. `overall = round(sum(dimension * weight))`.

Then calibrate against the Phase 0 fixtures: if `gold.test.tsx` scores under 90, the cause is the grading base values (10, 8, 6, 12, 9 out of 25, 15, 20, 20, 20). Raise the bases or the positive weights in `existing-test-grader.ts:183-509` until gold reaches 90 and every degraded fixture stays below gold. Change nothing else to make the fixtures pass.

Keep `families` on the in-memory `ScoreResult` so existing reporters keep working. Persist only the four v2 dimensions.

**3.4 Recorder evidence is not a penalty.** At `scorer.ts:1148-1159`: change the reason to `impact: "neutral"`, weight 0, severity `"info"`. Extend the `impact` union in `src/types/score.ts`. Make sure `deriveBlockers` ignores neutral reasons. Record `evidence: "code-only"` on the snapshot instead. Confirm `calculateCodeOnlyQueryScore` (`scorer.ts:699`) contains no fixed deduction for missing evidence.

**3.5 `requiresReview` with a real rule.** New `src/core/review-policy.ts`:

```ts
export function requiresReview(result): boolean
```

This is a product decision, not a bug fix: `docs/GRADING.md` currently says scores under 80 always go to a human. Two options, pick one before coding:

- **Option A (keep the documented rule):** `overall < 80` on the single v2 score, plus the conditions below. On today's DigiTax numbers (mean 71) most files stay flagged until the suite improves.
- **Option B (recommended):** drop the score threshold to `overall < 60`. The flag then means "something specific is wrong", and the letter grade carries the score signal.
True when at least one holds:
- any negative reason has `severity: "blocker"`
- repo contract issues were detected (current rule at `scorer.ts:1704`, keep)
- `markerQualityGate.failing`, or marker placement corrections or conflicts > 0
- the score threshold from the chosen option
Side effect to test: `state-weighting.ts:53-61` gives records a different learning weight when `requiresReview` is true. Today that branch always takes the same side. After this change, exemplar weighting in generation shifts. Add a test for `state-weighting` with mixed flags and run the existing generation tests.

Remove the per-family checks: `aggregate.total < 80` at `scorer.ts:1703` and `total < 80` at `existing-test-grader.ts:573`. `mergeScoreFamilies` calls the new function once. Check `passesScoreGate` (`min-score.ts:49`) and `state-weighting.ts:53-61`, which read the flag, still behave sensibly, and update their tests.

**3.6 Reason catalogue.** New `src/core/reason-catalog.ts`: a map from every reason `code` to `{ title, dimension, defaultSeverity, fix }`, where `fix` is one sentence on how to resolve it. There are about 29 `createReason` calls in `scorer.ts` and about 15 codes in `existing-test-grader.ts`. Add a unit test that fails when a code is emitted that is missing from the catalogue (collect codes by running the scorer over all rubric fixtures, plus a static grep of `createReason(` first arguments).

**3.7 Rubric version on history.** Every new snapshot gets `rubricVersion: 2`. Migrated snapshots have `rubricVersion: 1`. In all output that shows a delta, when the previous snapshot has a different `rubricVersion`, print `rubric changed (v1 to v2), delta not comparable` instead of a number.

**3.8 Docs.** `docs/GRADING.md` already describes four weighted dimensions, so rubric v2 brings the code back to what the docs promise. Update it: the four dimensions, weights, the formula, grade thresholds, the review rule, the catalogue table. Update `references/quality-scoring.md` and any skill text under `agents/` that describes the 30/25/20/25 weights.

**3.9 Tests.** `src/core/tests/rubric.fixtures.test.ts`: one test per row of the Phase 0 table.

### Audits for Phase 3

**Story 1.1 (single score, clear formula)**
1. `taro grade tests/fixtures/rubric/gold.test.tsx --format json --no-write`.
2. PASS if `overall >= 90`, `grade == "A"`, the JSON has exactly four dimensions, and `round(sum(dimension * weight))` computed by the audit from the output equals `overall`.
3. PASS if `grep -rn "function toGrade" src --include=*.ts` (excluding tests) returns one line, and `grep -rnE "total >= (90|80|70|60)" src --include=*.ts` (excluding tests) returns matches only in `score-utils.ts`.
4. PASS if every degraded fixture scores strictly below gold.
**Story 1.2 (no Recorder penalty)**
1. Grade `gold.test.tsx` with no recording.
2. PASS if no reason with code `code-only-query-scoring` has `impact: "negative"`, the blockers list does not contain the string `Recorder query evidence`, and `evidence == "code-only"`.
**Story 1.3 (`requiresReview` means something)**
1. Grade all rubric fixtures.
2. PASS if `gold` is `false`, `no-assertions` is `true`, and both values occur across the set.
3. Unit: a result with one blocker-severity reason and overall 95 returns `true`; a result with only advisory reasons and overall 72 returns `false`.
**Story 1.4 (history comparable)**
1. Migrate the legacy fixture, then grade one of its files.
2. PASS if that file has snapshots with `rubricVersion` 1 and 2, and command output contains `rubric changed`.
Manual check on DigiTax after regrading the 76 files:

```
taro grade --all --format json --no-write > /tmp/v2.json
```

Expected: at least one A; `requiresReview` true on fewer than 100% of files; zero blockers mentioning Recorder evidence. If no file reaches an A, calibration in 3.3 is not finished.

---

## 7. Phase 4: Public CLI, bulk grade, ratchet

Stories: 3.1, 3.2, 3.3. Bugs: R13, R14.

### Steps

**4.0 What already exists.** `regrade <dir> --directory-loop` shipped in milestone v1.0: it discovers `*.test.*` and `*.spec.*` files, regrades them one at a time through `runRegradeForTestFile`, and keeps a resumable Markdown tracker under `.taro/directory-loop/`. That loop is built for an agent that fixes each file between grades. `taro grade --all` is a different job (score everything, change nothing) and should not replace it. Rules:
- Both use the same scoring call (`runGradeForTestFile` core, refactored in step 2.5 so it can run without writing).
- `grade --all` does not write a Markdown tracker. Resume comes from the `contentHash` skip.
- `regrade --directory-loop` keeps its tracker and sequential behaviour.
- `.planning/PROJECT.md` lists three things as out of scope for v1.0: parallel regrading, rubric changes, and replacing the tracker with a DB or UI. V2 does the second on purpose and adds a report beside the tracker. Record these as new Key Decisions in `.planning/PROJECT.md` and open a V2 milestone there so the repo's own planning files match this plan.
**4.0b Package roots.** `resolveTaroPackageRoot` throws when run at a workspace root. So:
- `taro grade --all` run inside a package grades that package.
- Run at a workspace root, it must not throw: discover member packages that contain RTL tests, and grade each against its own `.taro/`. Output groups results by package.
- `--changed` gets paths relative to the git root. Convert each to an absolute path, resolve its package root, and group. `grade.ts` already resolves the root per target file; reuse that.
- File paths in output and in the PR comment are git-root-relative so they are clickable in GitHub. Paths in `.taro/` stay package-relative.
**4.1 Public commands.** In `src/index.ts`, register public subcommands on `program`: `grade`, `report` (Phase 6), `migrate`, `init`, `refresh`. Keep `__grade`, `__regrade`, `__init`, `__refresh`, `__target`, `__generate`, `__overrides` working as aliases, because installed skills call them. `taro` with no subcommand still runs the installer. `bin/install.js` only imports `dist/index.js`, so no change there.

**4.2 `taro grade` interface.**

```
taro grade [paths...] [options]

  paths                 test files or directories; default is none
  --all                 every RTL test file in the repo
  --changed <base-ref>  RTL test files changed between <base-ref> and HEAD
  --min-score <n>       fail if any graded file scores below n (0-100)
  --ratchet             fail if any graded file scores below its baseline
  --update-baseline     write current scores to the baseline (raise only)
  --force               with --update-baseline, allow lowering
  --format <f>          text | json | markdown   (default text)
  --output <file>       write the formatted result to a file
  --no-write            do not persist snapshots
  --concurrency <n>     default: number of CPUs
```

Exit codes: `0` all gates passed; `1` a gate failed; `2` usage error or internal error. Exactly one of `paths`, `--all`, `--changed` is required.

**4.3 Discovery.** New `src/core/test-discovery.ts`:
- Reuse the existing patterns (`isTestFilePath` in `existing-test-grading.ts:18`, `TEST_FILE_REGEX` in `convention-intelligence.ts:23`) and merge them into one exported helper. Find files matching `*.test.{ts,tsx,js,jsx}` and `*.spec.{ts,tsx,js,jsx}`, skipping `node_modules`, build output, `.taro`, and anything matched by ignore patterns.
- Classify each: `rtl` if the source imports from `@testing-library/react` (direct or through a render helper listed in `profile.renderHelpers`); `other` otherwise. Only `rtl` files are graded (fixes R13).
- `--changed`: `git diff --name-only --diff-filter=ACMR <base-ref>...HEAD`, intersect with discovered RTL files. If `git` fails, exit 2 with the git error.
**4.4 Ignore patterns (story 3.3).** Add `grade?: { ignore?: string[] }` to `TaroOverrides` (`src/types/state.ts:295`) and its zod schema. Glob patterns, repo-relative. Add a matcher dependency such as `picomatch` (not installed today; discovery in `convention-intelligence.ts` walks directories with `readdir` and a regex). The project targets Node 18+, so do not use `fs.glob`. Update the overrides scaffold in `src/cli/commands/overrides.ts`.

**4.5 Batch runner.** New `src/cli/commands/grade-batch.ts`:
1. Resolve the file list.
2. Load grade history once.
3. For each file with bounded concurrency (parallel scoring only; one writer, because v1.0 chose sequential loops to avoid state conflicts): read, compute `contentHash`, load component context if `source.kind == "component"`, call `scoreTestQuality`.
4. If `contentHash` and `rubricVersion` equal the latest snapshot's, skip the append and report the file as `unchanged`. This makes reruns and resume cheap.
5. Persist every 100 files with one `appendSnapshots` call, and once at the end. An interrupted run keeps completed work; the next run skips unchanged files.
6. Write `cache/grade-details/<fileId>.json` per file.
7. Print progress to stderr as `graded 400/2052`.
8. No scan, no `refreshTaroState`, no `summary.md` rewrite in the loop.
**4.6 Ratchet.** In `src/core/store/baseline.ts` and `src/cli/commands/grade-gates.ts`:
- `--ratchet`: for each graded file with a baseline entry, fail if `overall < baseline.overall`. Files with no entry pass the ratchet and are subject to `--min-score` only.
- `--update-baseline`: set each entry to `max(existing, current)`. With `--force`, set to current.
- Baseline `rubricVersion` differs from current: exit 2 with `Baseline was written with rubric v1. Re-create it: taro grade --all --update-baseline --force`.
- Failure output lists each failing file with baseline, current, delta, and its top three negative reasons.
**4.7 Performance budget.** Add `scripts/bench-grade.mjs`: generate 2,000 copies of the rubric fixtures in a temp dir and time `taro grade --all --no-write`. Record the result in `docs/GRADING.md`. Initial budget: under 120 s on the CI runner. Replace 120 with 2x the measured number after the first run.

**4.8 Tests.** Unit tests for discovery and classification, ignore patterns, ratchet decisions, unchanged-skip. Integration test in a temp git repo for `--changed`.

### Audits for Phase 4

**Story 3.1 (grade the whole suite)**
1. In temp `sample-app`: `taro grade --all --format json --output out.json`.
2. PASS if exit 0; `out.json` lists exactly the two RTL tests; `e2e/login.spec.ts` is absent; `grades/files.jsonl` has 2 lines.
3. Run again. PASS if both files report `unchanged` and `snapshots.jsonl` line count did not change.
4. Resume: kill the bench run partway (send SIGINT after the first progress line), rerun. PASS if the second run reports a non-zero `unchanged` count and exits 0.
5. `node scripts/bench-grade.mjs` finishes within the budget.
**Story 3.2 (ratchet)**
1. `taro grade --all --update-baseline`. PASS if `baseline.json` has 2 entries.
2. Replace `userEvent` with `fireEvent` in `Form.test.tsx`. `taro grade --all --ratchet`. PASS if exit code is 1 and stdout names `Form.test.tsx`.
3. Revert and improve the file (add an exact payload assertion). `taro grade --all --ratchet --update-baseline`. PASS if exit 0 and the baseline entry increased.
4. Lower the file again, run `--update-baseline` without `--force`. PASS if the baseline entry did not decrease.
5. Edit `baseline.json` to `rubricVersion: 1`, run `--ratchet`. PASS if exit code is 2.
**Story 3.3 (exclude files)**
1. Add `{"grade":{"ignore":["src/components/tests/Form.test.tsx"]}}` to `.taro/overrides.json`.
2. `taro grade --all --format json`. PASS if only `Greeting.test.tsx` is listed.
---

## 8. Phase 5: CI grading

Stories: 4.1, 4.2, 4.3.

### Steps

**5.1 Lazy loading and install weight (R17, R18).** Today `src/index.ts` statically imports every command, and `generate.ts` pulls in `resolver.ts`, which imports `chromium` from `playwright` at module load. So `taro grade` loads Playwright. Fix:
- In `src/index.ts`, switch to `await import()` per subcommand so `grade`, `report`, and `migrate` never load `generate.ts` or `target.ts`.
- In `resolver.ts`, `selector-resolution.ts`, and `visual-auth.ts`, load `playwright` with a dynamic `import()` at the point of use.
- Move `playwright` to `optionalDependencies` (or `peerDependenciesMeta.optional`) with a clear error when the visual step needs it and it is missing.
- Delete `src/core/orchestrator.ts` and `src/learner/` if nothing else needs them (confirm with `pnpm knip`), and remove `better-sqlite3`. If you want SQLite for the future DB, add it back in that work, behind the store interface.
- `taro grade` must not open a network connection or read outside the package. Test by running `grade` with `HTTP_PROXY` and `HTTPS_PROXY` pointed at a closed port.
- Budget: `node dist/index.js --version` under 300 ms (it is about 1.6 s today).
**5.2 Markdown formatter.** New `src/cli/commands/grade-format.ts` with `text`, `json`, `markdown` renderers over one result object. Markdown layout:

```
<!-- taro-grade -->
## Taro: test quality

**2 files graded** · 1 improved · 1 regressed · gate: FAILED

| File | Score | Grade | Delta | Top issues |
|---|---|---|---|---|
| src/.../Form.test.tsx | 71 | C | -9 | fireEvent used; regex matcher |
```

First line is the marker used to find the comment again. Cap the table at 50 rows and say how many were omitted.

**5.3 JSON contract.** Document the `--format json` shape in `docs/CI.md` and add a zod schema for it in `src/cli/commands/grade-format.ts`. The audit validates output against the schema. The report in Phase 6 reads the same shape.

**5.4 Sticky comment helper.** New `taro ci comment --file <markdown> [--repo o/r --pr n]`: uses `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, and the PR number from `GITHUB_EVENT_PATH`. Lists PR comments, finds the one containing `<!-- taro-grade -->`, updates it, or creates one. Uses Node's built-in `fetch`. No new dependency.

**5.5 Workflow snippet.** Add `docs/CI.md` and a short README section:

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npx @tr-rtl/cli grade --changed origin/${{ github.base_ref }} --ratchet --no-write --format markdown --output taro.md
- if: always()
  run: npx @tr-rtl/cli ci comment --file taro.md
  env: { GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }} }
```

`--no-write` on PRs. Baseline updates happen on `main` or locally, never from a PR job.

**5.6 Dogfood.** Add a job to `.github/workflows/dry-run.yml` that builds Taro, runs `taro grade --all --ratchet` inside `tests/fixtures/sample-app` with a committed baseline, and fails the build if it fails.

### Audits for Phase 5

**Story 4.1 (changed tests graded automatically)**
1. Temp git repo from `sample-app`, commit, branch, degrade `Form.test.tsx`, commit.
2. `taro grade --changed main --ratchet --no-write`. PASS if exit 1 and only `Form.test.tsx` was graded.
3. PASS if `git status --porcelain` is empty afterwards (nothing written).
4. Same command with network disabled as in 5.1. PASS if result is identical.
4b. Run `node --input-type=module -e` that imports `dist/index.js` with argv `grade --help` and inspects loaded modules, or simpler: temporarily rename `node_modules/playwright` in the audit sandbox and run `taro grade --all`. PASS if exit 0.
5. `taro grade --changed does-not-exist`. PASS if exit code is 2.
**Story 4.2 (PR comment)**
1. `taro grade --changed main --format markdown --output taro.md --no-write`.
2. PASS if `taro.md` starts with `<!-- taro-grade -->`, contains a table row for `Form.test.tsx` with a negative delta, and the word `FAILED`.
3. Unit test `ci comment` against a mocked `fetch`: with no existing marked comment it POSTs once; with one it PATCHes that comment ID and does not POST.
4. Manual, once: open a PR on a test repo, push twice, confirm one comment that was edited.
**Story 4.3 (ready-made workflow)**
1. PASS if `docs/CI.md` exists and the YAML block in it parses.
2. PASS if the snippet is 10 lines or fewer of step config.
3. PASS if the dogfood job in `dry-run.yml` is present and green on the PR.
---

## 9. Phase 6: HTML report

Stories: 5.1, 5.2, 5.3, 5.4.

### Steps

**6.1 Data builder.** New `src/report/build-data.ts`: reads `grades/files.jsonl`, `grades/snapshots.jsonl`, `grades/baseline.json`, `cache/grade-details/` when present, the reason catalogue, and runs test discovery for the ungraded list. Returns one `ReportData` object with a zod schema:

```ts
{ meta, summary: { gradedCount, rtlTestCount, mean, median, gradeCounts, trend[] },
  files: [{ fileId, testFile, folder, overall, grade, delta, lastGradedAt, requiresReview, dimensions, history[], reasons[] }],
  blockers: [{ code, title, fix, fileIds[] }],
  ungraded: [{ testFile, folder }] }
```

This is the same object a future API would return, so the UI and DB work can reuse it.

**6.2 Renderer.** New `src/report/template.ts`: returns one HTML string with inline CSS, inline JS, and the data embedded as `<script type="application/json" id="taro-data">`. No external requests, no CDN, no fonts. Vanilla JS, no framework, no build step. Escape `</script` in the embedded JSON.

**6.3 Views.** Four tabs, hash-routed:
- Overview (5.1): grade distribution bars, mean and median, `graded / RTL total`, trend of mean score by week.
- Worklist (5.2): reason codes ranked by number of files, each expandable to its files, with the catalogue `fix` text.
- Files (5.3): sortable table (score, grade, delta, last graded), filter by folder prefix and by reason code. Row click opens detail: score history across snapshots, four dimensions, weighted reasons. Mark history points where `rubricVersion` changes.
- Ungraded (5.4): list with a folder filter and a copyable `taro grade <path>` command per folder.
**6.4 Command.** `taro report [--output taro-report.html] [--open]`. Default output is `taro-report.html` in the repo root. Add `taro-report.html` to the `.gitignore` suggestions printed by `taro init`.

**6.5 Tests.** Unit test `build-data` on the migrated fixture. Playwright smoke test (already a dependency) that opens the generated file from `file://`, clicks each tab, and asserts counts.

### Audits for Phase 6

Shared setup: temp `sample-app`, `taro grade --all`, degrade one file and grade again, `taro report --output r.html`. The audit extracts `#taro-data` and parses it.

**Story 5.1 (overview)**
- PASS if `r.html` exists and is one file.
- PASS if the HTML, with the embedded JSON removed, has no `src=` or `href=` pointing to `http`.
- PASS if `summary.gradedCount == 2`, `summary.rtlTestCount == 2`, and `summary.mean` equals the mean of latest `overall` values computed independently from `snapshots.jsonl`.
- Playwright: overview tab shows text `2 of 2`.
**Story 5.2 (worklist by blocker)**
- PASS if `blockers` is sorted by `fileIds.length` descending and contains `fire-event-usage` with the degraded file's `fileId`.
- Playwright: clicking that blocker shows the file name.
**Story 5.3 (file detail)**
- PASS if the degraded file has `history.length == 2`, four dimensions, and a non-empty `reasons` list with weights.
- Playwright: clicking the file row shows two history points.
**Story 5.4 (ungraded)**
- Add a third RTL test without grading it, regenerate.
- PASS if `ungraded` has exactly that file and `e2e/login.spec.ts` is absent.
---

## 10. Phase 7: Positioning and docs

Stories: 6.1, 6.2, 6.3.

### Steps

**7.1 README.** New order: one-line description ("Grade and improve your React Testing Library tests"), 5-minute quick start (`npx @tr-rtl/cli grade --all`, then `taro report`), CI section, then "Generate from a Recorder export" as its own section, then agent install. Update the `description` in `package.json` and the `program.description` in `src/index.ts:59-61`. Update `keywords`.

**7.1b One name.** The repo uses several names for the same thing: `@tr-rtl/cli` (package.json), `@taro-test/rtl` and version `1.5.1` (AGENTS.md), `@taro-dev/rtl` and `@tayo-dev` (installer paths), and "How tr Grades a Test" (GRADING.md title). Pick the published name, grep for the others (`grep -rnE "@taro-test/rtl|@taro-dev|@tayo-dev|\btr\b Grades" --exclude-dir=node_modules .`), and fix docs and AGENTS.md. Leave legacy installer paths that exist to clean up old installs.

**7.2 Migration guide.** New `docs/MIGRATING-TO-V2.md`: state layout change and automatic migration; `recordingFile` to `source`; rubric v2 and why old scores are not comparable; `requiresReview` rule; new public commands and that `__*` commands still work; how to rebaseline.

**7.3 Changelog and package files.** Update `CHANGELOG.md`. Add `docs/CI.md`, `docs/MIGRATING-TO-V2.md` to `files` in `package.json`. Check with `pnpm pack:check`.

**7.4 Recorder path decision.** Create `docs/decisions/0001-recorder-path.md` with: the question, who was asked (at least 3 people who have used Taro), what they said, the decision (invest, keep as is, or deprecate), and the date. This is the only non-code story.

### Audits for Phase 7

**Story 6.1**
- PASS if the first heading or paragraph of `README.md` contains `grade` (case-insensitive) before the first occurrence of `Recorder`.
- PASS if the quick-start command block, run verbatim inside temp `sample-app`, exits 0 and prints a score. The audit extracts the first fenced `bash` block under the quick-start heading and runs it.
- Manual: time a clean run from `npx` to first score. Under 5 minutes.
**Story 6.2**
- PASS if `docs/MIGRATING-TO-V2.md` exists and contains each of: `source`, `rubric`, `requiresReview`, `taro migrate`, `baseline`.
- PASS if `pnpm pack --json --dry-run` lists that file.
**Story 6.3**
- PASS if `docs/decisions/0001-recorder-path.md` exists and has non-empty `## Decision` and `## Evidence` sections.
---

## 11. Bugs fixed along the way

| ID | Bug | Fixed in | Regression test |
|---|---|---|---|
| R1, R2 | Absolute `recordingFile` written to state | Phase 1, steps 1.1, 1.2 | `state.test.ts`: absolute in, relative out |
| R3 | Missing source file silently changes the score | Phase 1, step 1.5 | grade-runner test: warning emitted; audit `BUG-R1` two-directory comparison |
| R4 | Absolute `testFile` fallback | Phase 1, step 1.3 | `state-paths.test.ts` |
| R5 | `recordingFile` holds component paths | Phase 2, step 2.6 | `migrate.test.ts`: `.tsx` maps to `kind: "component"` |
| R6 | `requiresReview` always true | Phase 3, step 3.5 | `review-policy` unit tests; audit 1.3 |
| R7 | Average of two incompatible scales | Phase 3, step 3.3 | `rubric.fixtures.test.ts` |
| R8 | Three copies of `toGrade` | Phase 3, step 3.1 | audit 1.1 grep |
| R9 | Recorder-evidence penalty on code-only runs | Phase 3, step 3.4 | audit 1.2 |
| R10 | Rescan and full rewrite on every grade | Phase 2, step 2.4 | test: spy asserts `refreshTaroState` not called by grade |
| R11 | Grade requires full bootstrap | Phase 2, step 2.5 | audit 2.1 step 4 (grade with no cache) |
| R12 | One 6 MB state file | Phase 2 | audit 2.1 |
| R13 | Playwright specs counted as RTL tests | Phase 4, step 4.3 | discovery unit test; audit 3.1 |
| R14 | No public grade command | Phase 4, step 4.1 | audit 3.1 |
| R15 | Absolute path in tracker file names | Phase 1, step 1.6 | `target-directory-tracker.test.ts` |
| R16 | Stale hardcoded `TARO_VERSION` | Phase 1, step 1.7 | version test; audit `BUG-R16` |
| R17 | Playwright loaded by every command | Phase 5, step 5.1 | audit 4.1 step 4b; startup budget |
| R18 | `better-sqlite3` used only by dead code | Phase 5, step 5.1 | `pnpm knip` clean; dependency absent from `package.json` |
| R19 | Duplicate error output | Phase 1, step 1.8 | `grade.test.ts`: one error line |

Also check while in the code:
- `existing-test-grading.ts:87` and `generate-postprocess.ts:58` print "Updated .taro/state.json". Update the messages.
- `agents/taro-regrade.md` instructs the agent to hand-edit state JSON and keep "2-space JSON with a trailing newline". Remove; the CLI owns the files.
- `src/learner/storage.ts` logs with `console.log` to stdout on init (`[ConventionStore] Initialized database`). That would corrupt `--format json` output if it runs during grade. Route it to stderr or confirm it is not on the grade path.
---

## 12. Master audit checklist

Every row is one `check()` in `scripts/audit-v2.mjs`. The release ships when all are PASS.

| ID | Story | Phase | Automated audit | Manual evidence |
|---|---|---|---|---|
| BUG-R1 | No absolute paths; same score on two machines | 1 | path scan + two-directory grade | DigiTax grep returns 0 |
| BUG-R16 | Version matches `package.json` | 1 | `taro --version` equals `package.json` version | none |
| 1.1 | Single score, clear formula, A is reachable | 3 | gold >= 90, formula recomputed, one `toGrade` | At least one A on DigiTax |
| 1.2 | No Recorder penalty on existing tests | 3 | no negative `code-only-query-scoring` | none |
| 1.3 | `requiresReview` is selective | 3 | both values occur; unit rules | Under 100% on DigiTax |
| 1.4 | History comparable across rubrics | 3 | mixed `rubricVersion`, "rubric changed" printed | none |
| 2.1 | Grade history separate from scan cache | 2 | file layout, gitignore, small diff, works without cache | `du -sh .taro/grades` under 300 KB on DigiTax |
| 2.2 | Repo-relative paths only | 2 | recursive path scan of `.taro/` | none |
| 2.3 | Automatic upgrade with backup | 2 | migrate fixture; failure leaves `state.json` intact | 76 files, 167 snapshots on DigiTax |
| 3.1 | Bulk grade | 4 | `--all` counts, unchanged skip, resume, bench budget | Time for 2,052 files recorded |
| 3.2 | Ratchet | 4 | five-step ratchet scenario | none |
| 3.3 | Ignore patterns | 4 | ignored file absent from output | none |
| 4.1 | Changed tests graded, deterministic | 5 | `--changed` scenario, no writes, no network | none |
| 4.2 | PR comment | 5 | markdown shape; mocked create vs update | One real PR with one edited comment |
| 4.3 | Workflow snippet | 5 | YAML parses, 10 lines or fewer, dogfood job green | none |
| 5.1 | Report overview | 6 | single file, no external URLs, numbers match | none |
| 5.2 | Worklist by blocker | 6 | sorted blockers; Playwright click | none |
| 5.3 | File detail | 6 | history, dimensions, reasons present | none |
| 5.4 | Ungraded list | 6 | exact ungraded set, e2e excluded | none |
| 6.1 | README leads with grading | 7 | word order check; quick start runs | Clean run under 5 minutes |
| 6.2 | Migration guide | 7 | file exists, keywords, in package | none |
| 6.3 | Recorder decision recorded | 7 | decision file with sections | The interviews themselves |

### Self-audit procedure for each story

Run this for every story before marking it done. Do not skip steps.

1. Re-read the story's acceptance criteria in section 12 and its phase audit.
2. Run `pnpm audit:v2` and confirm the story's line says PASS.
3. Break the feature on purpose (revert the key line), run `pnpm audit:v2`, and confirm the line turns to FAIL. An audit that cannot fail proves nothing. Restore the code.
4. Run the full gate: `pnpm lint:check && pnpm type:check && pnpm test:run`.
5. If the row has manual evidence, do it and paste the command output into the PR description.
6. Tick the story in the tracking issue with a link to the PR and the audit output.
---

## 13. Phase 8: Release

1. Make `pnpm audit:v2` a required step in `dry-run.yml` and `publish.yml`.
2. Ship `1.7.2` after Phase 1 alone.
3. Publish `2.0.0-beta.1` after Phase 4. Run it on DigiTax: migrate, `grade --all`, `--update-baseline`, commit `.taro/grades` and `.taro/profile`, confirm `.taro/cache` is ignored.
4. Run the DigiTax manual checks from Phases 1 to 4 and record the numbers in the release PR.
5. Publish `2.0.0` after Phases 5 and 7. Phase 6 can ship in `2.0.0` or `2.1.0`; views 5.1 and 5.2 are the minimum worth shipping.
6. Bump `TARO_VERSION`, update `CHANGELOG.md`, run `pnpm pack:check`.
### Order and dependencies

```
Phase 0 -> Phase 1 (1.7.2) -> Phase 2 -> Phase 3 -> Phase 4 -> Phase 5 -> Phase 7 -> 2.0.0
                                                          \-> Phase 6 ------------/
```

Phase 3 can start in parallel with Phase 2 once the fixtures exist, because the scorer is pure. Merge Phase 2 first so snapshots are written in the new shape from the start.

---

## 14. Open decisions

Decide these before the phase that needs them.

| Decision | Needed by | Recommendation |
|---|---|---|
| `requiresReview` threshold: keep documented `< 80` (Option A) or move to `< 60` (Option B) | Phase 3 | Option B. With A the flag stays true for most files and remains uninformative. |
| Stop committing the scan cache, against current README guidance | Phase 2 | Yes. Commit `profile/` and `grades/` only. |
| Remove `better-sqlite3` now, or keep it for the DB work | Phase 5 | Remove. It serves dead code today and costs every install a native build. |
| Commit `cache/grade-details/`? | Phase 2 | No. A fresh clone gets reason codes and catalogue text from `snapshots.jsonl`; full messages come back after one `taro grade`. Keeps the committed footprint small. |
| Keep 5 snapshots per file? | Phase 2 | Yes for 2.0. At 700 bytes each, 2,052 files at the cap is about 7 MB. Revisit when the DB exists. |
| Rubric weights 25/30/20/25 | Phase 3 | Start here, calibrate on fixtures, then freeze and bump `RUBRIC_VERSION` on any later change. |
| Should `--ratchet` allow a tolerance? | Phase 4 | No. A zero-tolerance ratchet is simple to explain. Add `--ratchet-tolerance` only if teams hit noise. |
| Report in 2.0 or 2.1 | Phase 6 | 2.0 if 5.1 and 5.2 are ready; do not block the release on 5.3 and 5.4. |

---

## 15. Changes from revision 1

Revision 1 was written from a clone of `origin/main`. Revision 2 was checked against the local checkout.

**Confirmed unchanged:** R1 to R5, R7, R9 to R14. The functions, behaviour, and history cap (`GENERATED_TEST_HISTORY_LIMIT_PER_TEST = 5`) are as described. `fire-event-usage` is a real reason code.

**Corrected:**

| Revision 1 said | Checked fact | Effect on plan |
|---|---|---|
| Baseline is v1.7.1 on `origin/main` | Local `main` is one commit ahead (`ae3d967`), adding `resolveTaroPackageRoot`, which makes state package-local and throws at a workspace root | Paths are package-relative. `--all` and `--changed` must group by package (step 4.0b). |
| Line refs in `target.ts`, `grade-runner.ts`, `scorer.ts` | Shifted by 1 to 8 lines | Updated in section 1. |
| `toGrade` is defined three times | Two functions plus one inline ladder in `scorer.ts` | Step 3.1 and audit 1.1 rewritten. The old grep audit would have passed with the bug still present. |
| `requiresReview` under 80 is a bug | It is the documented rule in `docs/GRADING.md` | Now a product decision with two options (step 3.5). |
| Rubric v2 is a new model | `docs/GRADING.md` already documents four weighted dimensions; the second family is undocumented | V2 aligns code with existing docs. Less to explain to users. |
| Bulk grading is new | `regrade --directory-loop` with a resumable tracker shipped in v1.0 | Step 4.0: `grade --all` sits beside it and shares the scoring call. |
| Removing the per-grade refresh is free | Grade history feeds score-aware learning | Step 2.4 keeps the feed and documents the delayed update. Changing `requiresReview` also shifts learning weights (step 3.5). |
| Scan cache can simply be gitignored | README and USER-GUIDE tell users to commit state for teammates and CI | Flagged as a reversal, docs updated in step 2.8, added to section 14. |
| Fixtures go under `tests/fixtures/` | Vitest collects `tests/**/*.spec.ts` | Exclusions added in step 0.1. |
| DigiTax state was written by Taro 1.6.0 | `src/version.ts` is hardcoded to `1.6.0` while the package is 1.7.1 | New bug R16. The stamp is unreliable. |
| `taro grade` only needs a lazy-import check | Every command loads Playwright; startup is about 1.6 s; `better-sqlite3` serves dead code | New bugs R17, R18, step 5.1 expanded. |

**Added:** R15 (absolute path in tracker file names), R19 (duplicate error output), step 7.1b (four package names in use), and the instruction to open a V2 milestone in `.planning/` and record the reversed v1.0 decisions.

**Not verified by running code:** R3 (score differs across machines) is read from the code path, not reproduced. The Phase 1 audit reproduces it.
