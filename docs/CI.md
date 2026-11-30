# Taro in CI

## JSON output

`taro grade --format json` emits one JSON object when grading completes. A failed gate still emits a report and exits 1. Invalid input or an internal error exits 2 and writes the diagnostic to stderr. Progress also goes to stderr.

`files` is ordered by package and test path. `testFile` and `packagePath` are relative to the Git root when available. `.` identifies the Git root package. Grade history on disk uses paths relative to each package.

```json
{
  "rubricVersion": 2,
  "taroVersion": "1.7.1",
  "summary": {
    "graded": 1,
    "unchanged": 0,
    "improved": 0,
    "regressed": 1,
    "gate": "failed"
  },
  "files": [
    {
      "fileId": "012345abcdef",
      "testFile": "packages/app/src/Form.test.tsx",
      "packagePath": "packages/app",
      "status": "graded",
      "overall": 71,
      "grade": "C",
      "requiresReview": false,
      "evidence": "code-only",
      "dimensions": {
        "queries": 80,
        "assertions": 65,
        "structure": 70,
        "boundaries": 70
      },
      "previousOverall": 80,
      "previousRubricVersion": 2,
      "delta": -9,
      "baseline": 80,
      "reasons": [
        {
          "code": "fire-event-usage",
          "dimension": "structure",
          "impact": "negative",
          "weight": 8,
          "severity": "advisory",
          "message": "The suite uses fireEvent where userEvent-level interactions are expected."
        }
      ]
    }
  ],
  "failures": [
    {
      "testFile": "packages/app/src/Form.test.tsx",
      "current": 71,
      "baseline": 80,
      "delta": -9,
      "belowMinimum": false,
      "regressedFromBaseline": true,
      "topIssues": [
        "The suite uses fireEvent where userEvent-level interactions are expected."
      ]
    }
  ]
}
```

- `status` is `graded` or `unchanged`. A cached score still runs through any requested gates.
- File `delta` compares with the previous snapshot and is `null` when the previous snapshot is missing or uses a different rubric. A gate failure's `delta` compares with the baseline.
- `baseline` is `null` when the test has no compatible baseline. A missing baseline leaves the test subject to `--min-score` when supplied.
- Reasons have `positive`, `negative`, or `neutral` impact. Severity is optional and can be `info`, `advisory`, or `blocker`.
