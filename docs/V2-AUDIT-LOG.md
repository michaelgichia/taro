# Taro V2 audit log

| Story | Result | Failure confirmed before restoring | Feature commit |
| --- | --- | --- | --- |
| BUG-R1 | PASS | Dropping an incoming source path made the audit report `FAIL BUG-R1` and exit 1. | `cdea728` |
| BUG-R16 | PASS | Restoring the hardcoded version made the audit report `FAIL BUG-R16` and exit 1. | `8a82f41` |
