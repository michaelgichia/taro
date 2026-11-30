# Taro's package-local state

Taro chooses the closest owning package and stores its data in that package's `.taro/` directory. Stored paths use forward slashes and are relative to that package root.

| File | What it stores |
| --- | --- |
| `.taro/manifest.json` | Store schema, Taro version, rubric version, and file schema versions |
| `.taro/profile/packages.json` | Learned runner, import style, helpers, wrappers, and fixture roots |
| `.taro/grades/files.jsonl` | Test file IDs, package-relative paths, and known source links |
| `.taro/grades/snapshots.jsonl` | Latest five snapshots per test file, each with dimensions and reason codes |
| `.taro/grades/baseline.json` | Optional score floors for regression checks |
| `.taro/cache/scan/` | Local scan inputs and learned boundary data |
| `.taro/cache/grade-details/` | Full details for the latest score per file |
| `.taro/overrides.json` | Optional manual policy, read separately |
| `.taro/directory-loop/` | Resumable Markdown trackers for iterative target and regrade runs |

A test's source is a Recorder export, an owning component, or unknown. Taro records an unknown source when it cannot associate the file with a source inside the package.

The CLI owns the grade files. Run the installed grade or regrade command to append a snapshot. Commit the profile and grades directories when sharing package signals and grade history. Run refresh to rebuild scan data for generation. Grading works without it.

Taro upgrades legacy `.taro/state.json` when a package command first uses it. `taro migrate --dry-run` previews the conversion. A completed migration writes the manifest and retains a repaired copy of the legacy JSON under `.taro/backup/`.
