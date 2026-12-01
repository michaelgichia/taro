# Taro in CI

## GitHub Actions

Add these steps to a pull request job. Give the job `contents: read` and `pull-requests: write` when its token is permitted to comment. [GitHub issue comment API](https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28)

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npx @tr-rtl/cli grade --changed origin/${{ github.base_ref }} --ratchet --no-write --format markdown --output taro.md
- if: ${{ always() && hashFiles('taro.md') != '' }}
  run: npx @tr-rtl/cli ci comment --file taro.md
  env: { GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}" }
```

Create or raise baselines on the default branch or locally with `taro grade --all --update-baseline` and commit `.taro/grades/baseline.json`. Pull requests use `--no-write` so routine grading leaves package state untouched.

`--ratchet` exits 2 when the package has no `.taro/grades/baseline.json`. With a baseline, a file without an entry appears as `new, no baseline` and still passes the ratchet. With legacy state and `--no-write`, Taro advises running `taro migrate`. Adding `--ratchet` or `--min-score` in that state exits 2.

The comment command uses the repository and pull request from the GitHub Actions environment. Outside Actions, supply `--repo owner/repo --pr 42` along with the token. The command looks for the marker embedded in the Markdown and updates the existing comment when it finds one.

## Check managed agent rules

A writing `taro grade --all` records a suite run for the package. Pass `--coverage coverage/coverage-final.json` if the job already produces Istanbul coverage. Taro reads the file and uses `sources.include` and `sources.ignore` from `.taro/overrides.json` to customize source discovery.

Run `taro rules` after the writing grade job to update the managed guidance from the latest suite run. Commit the refreshed instruction blocks and the package's grading evidence where appropriate. In a read-only pull request job, run:

```yaml
- run: npx @tr-rtl/cli rules --check
```

The check exits 1 when a managed block differs from the catalogue and stored run. Pass the same `--top` value to generation and checks if the package uses a custom limit. Run `taro rules --dry-run` to inspect the expected block, then `taro rules` to refresh it. Rule measurements appear once a full-suite run is available.

## Export nightly evidence

Use a separate scheduled job with a writing full-suite grade. Restore the package's previous grading evidence before grading and persist the updated store after the job. Upload `taro-report/` as a CI artifact or serve it on a protected static host. [Nightly commands, artifact upload, and hosting](EVIDENCE-UI.md)

## JSON output

`taro grade --format json` emits one JSON object when grading completes. A failed gate still emits a report and exits 1. Invalid input or an internal error exits 2 and writes the diagnostic to stderr. Progress also goes to stderr.

`files` is ordered by package and test path. `testFile` and `packagePath` are relative to the Git root when available. `.` identifies the Git root package. Grade history on disk uses paths relative to each package.

`gradeCappedBy` is an optional, additive field on each file. It contains the highest-weight negative blocker reason code when that blocker changes the letter from A to B. Numeric scores and gate comparisons use `overall`.

```json
{
  "rubricVersion": 3,
  "taroVersion": "1.7.1",
  "summary": {
    "graded": 1,
    "unchanged": 0,
    "improved": 0,
    "regressed": 1,
    "compared": 1,
    "new": 0,
    "gate": "failed"
  },
  "files": [
    {
      "fileId": "012345abcdef",
      "testFile": "packages/app/src/Form.test.tsx",
      "packagePath": "packages/app",
      "status": "graded",
      "overall": 95,
      "grade": "B",
      "gradeCappedBy": "layout-coupled-selectors",
      "requiresReview": true,
      "evidence": "code-only",
      "dimensions": {
        "queries": 80,
        "assertions": 100,
        "structure": 100,
        "boundaries": 100
      },
      "previousOverall": 100,
      "previousRubricVersion": 2,
      "delta": -5,
      "baseline": 100,
      "reasons": [
        {
          "code": "layout-coupled-selectors",
          "dimension": "queries",
          "impact": "negative",
          "weight": 20,
          "severity": "blocker",
          "message": "The suite uses DOM traversal selectors that couple the test to layout details."
        }
      ]
    }
  ],
  "failures": [
    {
      "testFile": "packages/app/src/Form.test.tsx",
      "current": 95,
      "baseline": 100,
      "delta": -5,
      "belowMinimum": false,
      "regressedFromBaseline": true,
      "topIssues": [
        "The suite uses DOM traversal selectors that couple the test to layout details."
      ]
    }
  ]
}
```

- `status` is `graded` or `unchanged`. A cached score still runs through any requested gates.
- File `delta` compares with the previous snapshot and is `null` when the previous snapshot is missing or uses a different rubric. A gate failure's `delta` compares with the baseline.
- `baseline` is `null` when the test has no compatible baseline. A missing baseline leaves the test subject to `--min-score` when supplied.
- `summary.compared` counts tests checked against an existing ratchet entry. `summary.new` counts tests without an entry in that run. Both counts are zero when `--ratchet` is absent.
- Reasons have `positive`, `negative`, or `neutral` impact. Severity is optional and can be `info`, `advisory`, or `blocker`.
- Subtract the sum of a dimension's negative reason weights from 100, then round to one decimal place to reproduce its score.
