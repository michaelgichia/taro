# Taro V2 audit log

| Story | Result | Failure confirmed before restoring | Feature commit |
| --- | --- | --- | --- |
| BUG-R1 | PASS | Dropping an incoming source path made the audit report `FAIL BUG-R1` and exit 1. | `cdea728` |
| BUG-R16 | PASS | Restoring the hardcoded version made the audit report `FAIL BUG-R16` and exit 1. | `8a82f41` |
| 2.1 | PASS | Removing the scan cache ignore entry made the audit report `FAIL 2.1` and exit 1. | `9118cf4` |
| 2.2 | PASS | Dropping explicit source links made the audit report `FAIL 2.2` and exit 1. | `1e482db` |
| 2.3 | PASS | Leaving legacy state in place made the audit report `FAIL 2.3` and exit 1. | `0f40c04` |
