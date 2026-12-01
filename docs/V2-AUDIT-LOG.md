# Taro V2 audit log

| Story | Result | Failure confirmed before restoring | Feature commit |
| --- | --- | --- | --- |
| BUG-R1 | PASS | Dropping an incoming source path made the audit report `FAIL BUG-R1` and exit 1. | `cdea728` |
| BUG-R16 | PASS | Restoring the hardcoded version made the audit report `FAIL BUG-R16` and exit 1. | `8a82f41` |
| 2.1 | PASS | Removing the scan cache ignore entry made the audit report `FAIL 2.1` and exit 1. | `9118cf4` |
| 2.2 | PASS | Dropping explicit source links made the audit report `FAIL 2.2` and exit 1. | `1e482db` |
| 2.3 | PASS | Leaving legacy state in place made the audit report `FAIL 2.3` and exit 1. | `0f40c04` |
| 1.1 | PASS | Lowering the queries weight made the audit report `FAIL 1.1` and exit 1. | `0c5e2cf` |
| 1.2 | PASS | Restoring the Recorder penalty made the audit report `FAIL 1.2` and exit 1. | `2db8bf0` |
| 1.3 | PASS | Restoring the review threshold of 80 made the audit report `FAIL 1.3` and exit 1. | `e48f51e` |
| 1.4 | PASS | Allowing a numeric delta across rubric versions made the audit report `FAIL 1.4` and exit 1. | `aa486a0` |
| 3.1 | PASS | Disabling unchanged-file reuse made the audit report `FAIL 3.1` and exit 1. | `bece9c3` |
| 3.2 | PASS | Allowing regressions below baseline made the audit report `FAIL 3.2` and exit 1. | `ed0db09` |
| 3.3 | PASS | Ignoring the package's exclusion patterns made the audit report `FAIL 3.3` and exit 1. | `8a51895` |
| 4.1 | PASS | Eagerly importing generation made the audit report `FAIL 4.1` and exit 1. | `0760586` |
| 4.2 | PASS | Changing the comment marker made the audit report `FAIL 4.2` and exit 1. | `72dfe2a` |
| 4.3 | PASS | Removing the ratchet flag from the dogfood workflow made the audit report `FAIL 4.3` and exit 1. | `dad3350` |
| 5.1 | PASS | Suppressing the mean score made the audit report `FAIL 5.1` and exit 1. | `84f9654` |
| 5.2 | PASS | Suppressing the worklist issues made the audit report `FAIL 5.2` and exit 1. | `84f9654` |
| 5.3 | PASS | Dropping earlier score history made the audit report `FAIL 5.3` and exit 1. | `84f9654` |
| 5.4 | PASS | Suppressing the ungraded files made the audit report `FAIL 5.4` and exit 1. | `84f9654` |
| 6.1 | PASS | Replacing the grading command with `--version` made the audit report `FAIL 6.1` and exit 1. | `7a30062` |
| 6.2 | PASS | Removing the migration guide from the package file list made the audit report `FAIL 6.2` and exit 1. | `8a43ce8` |
| 6.3 | TODO | Evidence and decision await user interviews. | |
| Review fix 1 (3.2) | PASS | Disabling the missing-baseline guard made `FAIL 3.2` report exit 0 for a ratchet without a baseline. Restoring the guard passed the full gate. | `9988484` |
| Review fix 2 (CI-GATE) | PASS | Adding `continue-on-error` to the dry-run audit emitted `FAIL CI-GATE`. Removing it passed the full gate. | `99ea86b` |
| Review fix 3 (1.5) | PASS | Publishing raw reason weights without dimension scaling made the class-assertions fixture fail `1.5` with an unexplained assertions deduction. Restoring the scaled weights passed the full gate. | `5110e27` |
| Review fix 4 (1.1) | PASS | Restoring the old FireEvent weight reduced the CLI score gap to 1 point and emitted `FAIL 1.1`. The tuned weights passed the full gate with the refreshed synthetic baseline. | Fix 4 |
| Beta fix 1 (BETA1-1) | PASS | Restoring the plural regex code brought back the two deductions and emitted `FAIL BETA1-1` with exit 1. | Beta fix 1 |
| Beta fix 2 (BETA1-2) | PASS | Mapping inline hook findings back to `boundary-issue-1` emitted `FAIL BETA1-2` with exit 1. | Beta fix 2 |
| Beta fix 3 (BETA1-3) | PASS | Disabling the cap restored a 70-point assertions deduction and emitted `FAIL BETA1-3` with exit 1. Restoring the cap reduced the deduction to 43.75 while retaining all three reasons. | Beta fix 3 |
| Beta fix 4 (BETA1-4) | PASS | Changing the transition label made the browser fail to find the heading after both file counts rendered. The audit emitted `FAIL BETA1-4` with exit 1. | Beta fix 4 |
| Beta calibration 1 (BETA1-5) | PASS | Removing `toHaveBeenCalled` from recognized mock-call matchers made the negative-path fixture score 89 with `unverified-scenario` and emitted `FAIL BETA1-5`. Restoring the matcher returned the fixture to 92 and kept the unverified-block and no-assertions fixtures at 89 (B) and 54 (F). | Calibration 1 |
| Beta calibration 2 (BETA1-6) | PASS | Charging the full FireEvent weight for one of six interactions made the single-occurrence and whole-suite fixtures tie at 88 and emitted `FAIL BETA1-6`. Restoring the share produced 95 versus 88 for FireEvent and 92 versus 83 for DOM traversal. | Calibration 2 |
| Beta calibration 3 (1.1, BETA1-3) | PASS | Restoring the 35-point full presence-only deduction returned presence-only and stacked weak assertions to 87 (B) and emitted `FAIL 1.1` and `FAIL BETA1-3`. Restoring 56 points brought both scores to 79 (C) with the 125% cap. | Calibration 3 |
| Beta calibration amendment (BETA1-7) | PASS | Removing exact-text and negated-call specificity, restoring the 40% floor, and halving the normalized generic mock deduction made `BETA1-7` fail. It reported weak exact-text outcomes, a 40-point deduction for single traversal, mock-call-only at 88, and realistic mixed at 57. Restoring the amendment returned the audit to PASS. | Calibration amendment |
| Beta calibration render-only checks (BETA1-7) | PASS | Counting render-only blocks as weak as well as static made `BETA1-7` fail. Exact-text presence fell to 70 and the single static fixture to 76. The mixed probe reported two weak blocks where only one was weak. Restoring the exclusive classification passed the audit. | Render-only amendment |
| Beta calibration blocker grade cap (BETA1-8) | PASS | Disabling the letter cap kept single DOM traversal at 93 but returned A. `BETA1-8` reported the grade-A blocker and failed. Restoring the cap returned 93 B with the same numeric score. | Blocker grade cap |

The README quick start printed its first score after 1.11 seconds and finished grading and reporting after 1.85 seconds using a locally packed candidate, installed dependencies, and an empty npm cache in the synthetic sample app.

## Clean Node 18 install

The locally packed candidate passed `npm install --engine-strict` with an empty npm cache on Node 18.20.8 and npm 10.8.2 (macOS ARM64). The standalone install resolved 28 packages. In a separate fresh sample app, the installed CLI migrated the synthetic legacy state, graded two RTL files, produced an offline report, and ran `init` and `refresh`. All seven internal commands loaded via `--help`. The package contained no compiled learner or orchestrator files, and the installed dependency trees contained neither SQLite nor `ts-morph`.

## Evidence phases

| Audit | Result | Failure confirmed before restoring |
| --- | --- | --- |
| UI-0 | PASS | Limiting the fixture to three commits and grade invocations emitted `FAIL UI-0` with ten test files and three snapshot dates. |
| UI-1 | PASS | Adding one to the recorded file count emitted `FAIL UI-1` when the audit compared the run with the snapshots. |
| UI-2 | PASS | Setting affected counts above their denominators emitted `FAIL UI-2`. All 12 score projections matched hashes captured with the 2.0.0 CLI. |
| UI-3 | PASS | Using undimensioned reason weights emitted `FAIL UI-3`. The largest fixture difference between recoverable points and rounded overall loss was 0.4286 points against a 1-point limit. |
| UI-4 | PASS | Zeroing Istanbul hits emitted `FAIL UI-4`. The fixture has 4 covered lines out of 7 coverable lines and 2 unlinked sources. The no-coverage and no-Git probes also passed. |
| UI-5 | PASS | Replacing the good fireEvent example with its bad counterpart emitted `FAIL UI-5`. All 15 original pairs passed across 30 independently graded test files. |
| UI-6 | PASS | Dropping the original bytes before the managed block emitted `FAIL UI-6`. The restored command preserved both files, removed exactly one rule, detected a stale block, and matched independently counted rule cohorts. |
| UI-7 | PASS | Replacing relative asset URLs in the built index with absolute paths returned `FAIL UI-7` at the nested mount. Restoring the relative URLs passed the root and nested Chromium checks. |
| UI-8 | PASS | Adding a forbidden React effect import to the trend machine returned `FAIL UI-8`. After restoration, lint rejected both forms of every prohibited hook, the six machine suites passed, and Chromium showed named errors for missing or invalid data. |
| UI-9 | PASS | Removing the Evidence UI guide from the package allowlist returned `FAIL UI-9`. The restored allowlist includes both guides and the static app. |

### Evidence export measurements

The 1,500-file and 60-run store exported **2,404,629 bytes** of JSON. Chromium paged through at most 48 files at once and rendered at most 97 table rows including the header and collapsed details. Cold navigation to visible file rows took **190–194 ms** with a median of **192 ms** on this Apple Silicon machine using Playwright Chromium and localhost.

The initial route references **1,003,499 bytes** of uncompressed JavaScript and CSS. The static output contained **1,408,876 bytes** of JavaScript and CSS across all chunks. A separate source-mapped production build attributed **279,623 bytes** of initial JavaScript to UI SDK and **56,951 bytes** to Zod v3. The deployed package excludes source maps.

The Phase 7 package measured **1.11 MB** compressed, up **0.44 MB** from main. The pack check included `dist/ui/index.html` and its compiled assets. The packed CLI also served a fixture report on Node 18.20.8 at the requested port, passed the URL to the platform opener, and shut down on SIGINT.

The final tarball with both guides measured **1,109,485 bytes** compressed, an increase of **446,938 bytes** over main. The sample JSON remained available to the developer preview and was excluded from the package during the final build.
