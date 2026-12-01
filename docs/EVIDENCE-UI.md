# Taro Evidence UI

Run `taro report --open` from the package that owns the tests. Taro exports the report to `taro-report/`, serves it on localhost, and opens your browser. Use `--output <dir>` to choose a folder and `--port <n>` with `--open` to choose a port. Ctrl+C stops the local server.

The report uses a snapshot of the package's `.taro/` store. Run `taro report` again after grading or changing rules to refresh what the browser shows. Existing stores open with the evidence they already contain.

| Screen | What it answers | Where the numbers come from |
| --- | --- | --- |
| Where are we? | How well is this package's RTL suite doing? | The latest snapshot of each discovered RTL test supplies its score, grade, and findings. Taro computes the mean, median, grade counts, and number of clean files. The most recent full-suite run supplies source and test lines, coverage, and counts of sources without a linked test. Istanbul determines which lines are coverable and which were hit. |
| What costs us most? | Which shared finding could recover the most points? | Taro sums the [recoverable points](GRADING.md#recoverable-points) for each negative finding across the latest file snapshots. The Files order counts distinct affected files, with the total graded files as the denominator for share. Titles, fixes, and examples come from the reason catalogue. |
| What do I fix today? | What should I fix in a specific test? | The latest snapshot supplies the numeric score, letter, cap reason, four dimensions, and findings, including recorded occurrence counts and line numbers. Retained snapshots supply per-file history. Churn is the highest recorded 90-day commit count among linked source files. The fix brief includes the path, findings, and a regrade command. |
| What stops it coming back? | Which rules are in force and how often does the finding recur? | The rule log records activation dates. Taro counts affected files created before and since that date, using each file's latest snapshot. A verdict is Too early with fewer than 30 files since activation. With enough history, Working requires at least a 25% relative drop in share. Files without Git creation dates are excluded and counted separately. |
| Is it working? | How do scores and coverage compare over time? | Only whole-suite runs in `grades/runs.jsonl` contribute trend points. Each point carries its file count, and the chart breaks at rubric changes. Score erosion compares the latest file score with its saved baseline under the same rubric. Coverage compares the latest suite measurement with the newest measurement recorded on or before the baseline date under the baseline rubric, when both are available. |

The Rules screen copies commands for you to run in the package. Use `taro rules` to refresh the managed block or `taro rules --add <code>` and `taro rules --remove <code>` to manage a specific finding.

## Record nightly runs

In a scheduled job, run these steps after your test runner has produced Istanbul coverage. Start the job with the package's previous grading evidence and persist the updated `.taro/grades/` and manifest between runs so the chart has a history.

```yaml
- run: npx @tr-rtl/cli grade --all --coverage coverage/coverage-final.json
- run: npx @tr-rtl/cli report --output taro-report
```

Omit the `--coverage` flag when the job has no coverage file. The report will show the available grading evidence and a coverage empty state.

## Host the report

The generated folder is a static site for one package. Serve it over HTTP with `index.html`, `data.json`, and `_next/` together. The same export works at a site root or a nested URL with a trailing slash.

Anyone who can open the report URL can read its file paths and scores, including by opening `data.json` directly. For a private repository, use a protected deployment that also protects the JSON and assets.

For Vercel, link the folder to its own project, select the **Other** framework preset for static output, and deploy the folder. [Vercel deploy CLI](https://vercel.com/docs/cli/deploy) · [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection)

```bash
vercel deploy taro-report --prod
```

To keep the export with a GitHub Actions run, upload the entire folder as an artifact. Download and extract the artifact before serving it locally.

```yaml
- uses: actions/upload-artifact@v4
  with:
    name: taro-evidence
    path: taro-report/
    if-no-files-found: error
```
