# Taro V2 plan deviations

| Step | Deviation | Reason |
| --- | --- | --- |
| 0.4 | Future stories can print `TODO` with exit code 0. Missing checks for completed phases print `FAIL` and exit 1. Story 6.3 stays `TODO` pending interviews. | The user clarified that future TODOs must allow the phase gate to pass. |
| 1.4 | Path repair also runs when reading the pre-state `history.json` format. | This reader feeds migrated records directly into history trimming, which now rejects test paths outside the package. |
