# Evidence UI development

Run these commands from the repository root with pnpm and Node.js 20.9 or later. The history fixture uses synthetic tests, coverage, and rule history.

```bash
pnpm install --frozen-lockfile
pnpm build
taro_repo="$PWD"
taro_fixture="$(node scripts/make-history-fixture.mjs)"
taro_sample_report="$(mktemp -d)"
(cd "$taro_fixture" && node "$taro_repo/dist/index.js" report --output "$taro_sample_report")
mkdir -p ui/public
cp "$taro_sample_report/data.json" ui/public/data.json
pnpm --dir ui dev
```

Open the dev server URL the command prints. The page fetches `./data.json`. The bundled CLI assets in `dist/ui/` exclude this local sample. The CLI writes each package's own data alongside the bundled assets when you run `taro report`.

Run `pnpm --dir ui lint:check`, `pnpm --dir ui type:check`, and `pnpm --dir ui test:run` for focused checks. From the repository root, `pnpm audit:v2` builds the package and runs the Playwright audits. Install Chromium first with `pnpm exec playwright install --only-shell chromium`. To capture the five fixture screens, set `TARO_EVIDENCE_SCREENSHOTS` to the destination directory before running the audit.

## State machines

| Machine | States | Events | Invoked actors |
| --- | --- | --- | --- |
| App | `loading`, `ready`, `failed` | `NAVIGATE`, `HASH_CHANGED`, `OPEN_PATTERNS`, `SHOW_FILES`, `SHOW_GRADE`, `FOCUS_PANEL` | Data fetch and validation, hash subscription |
| Patterns | `byPoints`, `byFiles` | `ORDER`, `SELECT` | — |
| Files | `idle`, `empty` | `SEARCH`, `GRADE`, `FILTER`, `SHOW_GRADE`, `SHOW_PATTERN`, `SORT`, `EXPAND`, `PAGE`, `CLEAR` | — |
| Rule sheet | `closed`, `open` | `OPEN`, `CLOSE` | — |
| Trend | `range30`, `range90`, `rangeAll` | `RANGE` | — |
| Copy | `idle`, `copying`, `copied`, `failed` | `COPY` | Clipboard write |

The app starts the four screen actors when the data is ready. Each copy control uses the same copy machine and announces its result through UI SDK Toast.

## Validation boundaries

| Schema | Boundary |
| --- | --- |
| `reportDataSchema` | The CLI's assembled report and the browser's fetched JSON share the schema in `src/report/schema.ts`. |
| `screenSchema` | The five hash targets and screen names in navigation events. |
| `searchSchema`, `reportGradeSchema`, `gradeFilterSchema`, `patternCodeSchema`, `sortKeySchema`, `directionSchema` | File search, grade and known-pattern filters, and table sort inputs. Path matching trims the search text. |
| `patternOrderSchema`, `trendRangeSchema` | Pattern ranking and trend range controls. |
| `appEventSchema`, `patternsEventSchema`, `filesEventSchema`, `ruleSheetEventSchema`, `trendEventSchema`, `copyEventSchema` | Events sent from controls to XState. |
| `clipboardPayloadSchema` | Clipboard text after building a fix brief, rule preview, or command. |
| `reportOptions` | The CLI output directory, open flag, and optional port. |
| Store schemas | Persisted runs, sources, rule changes, snapshots, baseline, and manifest. The grading command validates Istanbul coverage when it records a run. |

Both `@ui-sdk/react` and `@ui-sdk/core` are pinned to `0.1.0-beta.23`. The app uses Tabs, Listbox, Select, Segmented Control, Dialog, Tooltip, Collapsible, Pagination, Toast, Button, and Input.
