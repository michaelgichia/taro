# How tr Decides What to Write

When the same recording produces a different test in two different repos — or when generation suddenly switches style after a new sibling test is added — the behavior looks like nondeterminism. It isn't. The output is a deterministic function of (a) the recording, (b) what's currently in the repo, and (c) what `.taro/` has learned from past tests. This document explains that function, so a contributor reading a generated test can reason about _why it looks the way it does_ and trace any surprise back to a specific input.

For the strict module-order contract (which file runs in which stage), see [`PIPELINE.md`](./PIPELINE.md). This document layers two things on top of that contract: what evidence each stage consumes, and the disproportionate role past tests play in shaping the output.

## The eight pre-write stages

`gen`, `geni`, and `target` run nine stages. The first eight assemble evidence; the ninth materializes the file. The first eight are documented here because that's where every "why did it pick X?" question lives.

**1. Intake.** Validate the Testing Library Recorder `.js` export, parse it via AST (not regex), normalize it into Taro's JS baseline. Produces a parsed, normalized recording.

**2. State bootstrap.** Load `.taro/`, layer `.taro/overrides.json` on top, resolve auth inputs. Produces the bootstrapped state, a candidate package profile, the override policy, and the runtime auth config. Every downstream stage reads from this.

**3. Visual preflight.** If the recording has a URL, drive Playwright to the recorded page _before_ the repo is searched. Confirms landmarks, recovers from auth walls, captures a starting-point or auth-checkpoint screenshot. Without this stage, repo grounding would search against the recording's intent alone — Playwright proves that intent against the live DOM and discards selector candidates that don't survive the round trip.

**4. Repo grounding.** Combine recording evidence with the confirmed visual context to search the repo for the file under test. Enrich semantic markers (the `taro-query-checkpoint` tags and role/label hints) with what the repo actually contains. Produces ranked context matches and enriched marker evidence.

**5. Package resolution.** Resolve which monorepo package owns the new test from the grounded matches. Refresh stale learned state if needed. Produces the effective package profile and resolved conventions surface — both critical inputs to how the code will look.

**6. Planning.** Analyze mock boundaries (which collaborators must be mocked, which can stay real). Build the raw suite plan. Assemble render-target candidates from both learned state and grounded matches. Produces mock analysis, raw suite plan, and a render-target candidate set.

**7. Boundary shaping.** Pick the actual render target. Plan shared boundary support (render helpers, provider wrappers). Recover selector evidence from the DOM and recording. Hydrate the suite plan with the strongest trustworthy queries. Produces the resolved render target, boundary support plan, resolved queries, and hydrated suite plan.

**8. Emission.** Generate the RTL test code, apply boundary policy, compute the quality `ScoreResult`, emit review warnings. This stage also runs the pre-write audit — see the next section. Produces the generated code, the score, and marker and boundary diagnostics.

Stage 9 (Materialization) is the actual `writeFileSync`. By the time control reaches it, every decision about _what the test should look like_ has already been made.

## The pre-write gate

Stage 8 doesn't write the file. After it produces code, `preWriteAudit` (`src/scorer/pre-audit.ts`) runs `evaluateQualityGates` on the code. Every quality-gate issue at severity `error` becomes a blocking reason and the orchestrator refuses to call `writeFileSync`. Warnings are recorded as advisory and surface in the score, but they don't block the write.

This is documented because "Taro refused to write my test" otherwise looks like a bug. It's the audit. The full list of blocking conditions is in [`GRADING.md`](./GRADING.md) under the four-dimension scorer.

## What informs the output

Five evidence sources feed Emission. They are layered — later sources refine or override earlier ones.

| Source | Contributes | Lives in |
| --- | --- | --- |
| The recording | User-level intent: clicks, types, navigation, semantic `dblClick` assertion checkpoints, ordered selector chains | `.js` recorder export → `ParsedStep` → `InteractionIntent` |
| Visual preflight | Live confirmation that the recorded page rendered; live role/label/text evidence; selector validation before the generator trusts them | `src/core/resolver.ts`; screenshots in `.taro/` |
| Repo grounding | Which file owns this flow; its real props and collaborators; sibling tests that already exist; mocks they use | `src/core/semantic-marker-enrichment.ts`; ranked context matches |
| Learned package conventions | Import style, runner, folder pattern, file extension, render helpers actually used in this package, provider wrappers, repeated mock targets, shared mock factories | `.taro/` → `packages.<packagePath>` |
| Explicit overrides | User corrections that take priority over learned conventions for one run | `.taro/overrides.json` |

## Past tests as the dominant signal

Of the five sources above, past tests are the heaviest weight on the output. The recording determines _what_ the test asserts; past tests determine _how it's written_. This section is the largest in the document because the past-test learning subsystem is the part most likely to surprise a reader — it's invisible behavior driven by the package profile and local scan cache.

There are three distinct learning paths, and they feed different stages.

### Convention learning

Taro scans existing tests during initialization, refresh, and generation bootstrap. The scanner records import and mock styles, render helpers, provider wrappers, fixture roots, and evidence from nearby tests. High-quality stored grades give the corresponding examples more influence when the package profile is refreshed.

### Package profile learning

Taro records package signals in `.taro/profile/packages.json` and writes detailed boundary evidence to `.taro/cache/scan/`. Together they describe artifacts such as:

```jsonc
{
  "renderHelpers":      [{ "name": "renderWithProviders", "importPath": "@/tests/renderWithProviders",
                           "importKind": "named", "sourceTestFile": "...", "usageCount": 8, "usesWithin": true }],
  "providerWrappers":   [...],
  "renderTargets":      [...],
  "repeatedMockTargets":[...],
  "sharedMockFactories":[...]
}
```

Each artifact carries a `confidence` (high / medium / low) and a list of evidence files. The generator doesn't invent a `renderWithProviders` helper if your package already has one — it imports the existing one. It doesn't write `vi.mock("../api")` inline if `tests/mocks/api.ts` exists and seven other tests in the package import it.

When confidence is low, the generator falls back deterministically (typically to a more conservative default) rather than guessing.

### Graded test history

Beyond convention learning, Taro grades every existing test using a richer regex+AST scorer (`src/core/existing-test-grader.ts`) than the standard quality gates. It counts strong vs presence assertions, role/label/text/test-id query counts, shared-mock-import patterns, passthrough `vi.mock` patterns, render-helper imports, setup-helper detection, `beforeEach` and mock-reset detection, and `BASE_PROPS`/`DEFAULT_PROPS` constants.

Each grade lands in `.taro/` under `gradedTests` (and under `generatedTests` for tests Taro authored). The history is used three ways:

- **High-graded tests become exemplars.** When the generator needs a pattern for "how does this package handle async form submission?" it pulls the highest-graded sibling test for that component family and mirrors its shape.
- **Low-graded tests become warnings.** Patterns that appear _only_ in low-graded tests get deprioritized. The generator won't propagate a smell just because the smell is already in the repo.
- **The nearest sibling test gets special weight.** From `agents/taro-gen.md`: "Prioritize target source, nearest sibling test, shared mock setup, nearest fixture store, then config." When generating a test for `Foo.tsx`, the test next to it is the strongest single signal for shape.

## Where each source enters the pipeline

This is the table that lets you trace a behavior back to a stage when something looks wrong.

| Source | Enters at | Used by |
| --- | --- | --- |
| Recording (intent) | Stage 1 (Intake) | Stages 3, 4, 6, 7, 8 |
| `.taro/` (state, conventions, ledgers) | Stage 2 (State bootstrap) | Every downstream stage |
| `.taro/overrides.json` | Stage 2 (State bootstrap) | Stages 5, 7, 8 |
| Playwright DOM | Stage 3 (Visual preflight) | Stages 4, 7 |
| Repo file matches | Stage 4 (Repo grounding) | Stages 5, 6, 7, 8 |
| Package profile (`packages.<packagePath>`) | Stage 5 (Package resolution) | Stages 6, 7, 8 |
| Graded test history (`gradedTests`, `generatedTests`) | Stage 5 (Package resolution) | Stages 7, 8 |
| Quality gates | Stage 8 (Emission, pre-write audit) | Blocks or allows Stage 9 |

If a generation picked the wrong render helper, the answer is in Stage 5 or 7 — read the package profile. If it generated `getByTestId` when the repo prefers `getByRole`, the answer is in convention learning — re-derive `TestConvention` for that package. If it mirrored a smell from a sibling test, the answer is in graded test history — that sibling's grade is too high, or its smell is being read as a pattern.

## Why this document exists

Taro's output looks deterministic from the inside (it is) and stochastic from the outside (until you know the inputs). Without a single document mapping evidence sources to pipeline stages, three failure modes are common:

- A contributor "fixes" generation behavior by patching the generator when the real fix is to refresh `.taro/` or correct a convention.
- A user sees the generator change its style after one new test lands in the repo and assumes Taro is broken.
- A reviewer of a generation-stage change can't tell which downstream stages still hold the invariants the old code relied on.

This document exists to short-circuit all three. The pipeline contract belongs to [`PIPELINE.md`](./PIPELINE.md). The scoring contract belongs to [`GRADING.md`](./GRADING.md) and [`../taro/references/quality-scoring.md`](../taro/references/quality-scoring.md). The behavioral rules the generator enforces on top of evidence (one behavior per test, no `.toBeDefined()` wrapping, hoisted `vi.fn()` mocks, etc.) belong to [`../agents/taro-gen.md`](../agents/taro-gen.md). What this document uniquely covers is the _path from inputs to output_ — and specifically how disproportionately past tests shape that path.

## Explicit component scenarios

Use `target --scenarios <file.json>` for a single component when production call sites cannot provide concrete props or user-visible branch expectations. This input is an alternative to a Recorder export, not a replacement for the pre-write, score, review or runtime gates. It cannot be combined with `--recording` or a directory target.

```json
{
  "version": 1,
  "scenarios": [
    {
      "name": "shows the pending status",
      "props": { "status": "pending" },
      "steps": [
        {
          "action": "assert",
          "query": { "role": "status" },
          "matcher": { "kind": "text", "value": "Pending" }
        }
      ]
    }
  ]
}
```

Use JSON-compatible props matching the component's declared prop names. The generated TypeScript setup is typed against the actual component. Supported user actions are `click`, `fill`, and `select`; query by accessible role and optional name. Assertion kinds are `text`, `value`, `attribute`, `absent`, `enabled`, and `disabled`. An assertion can set `"wait": true` to use `findByRole` for an asynchronous positive outcome. Absent queries remain synchronous. Every DOM scenario must finish with an observable assertion.

For function-valued props, React nodes, or deterministic async collaborator fixtures, declare a `fixtureModule` relative to the project root and a named `factory` on a scenario. The factory receives the JSON `props` input and returns an object with `props` for the real component and optionally `controls` for a deterministic collaborator boundary. The generator writes an ordinary import and invokes a fresh factory for each case; it never evaluates fixture code during generation. Absolute and escaping fixture paths, arbitrary expression names, and final unasserted controls are rejected. A pending-state assertion can set `"afterControl": "complete"` so Taro awaits `fixture.controls.complete()` inside RTL `act` before subsequent assertions. Use controls only for external collaborators, not internal UI state or behavior that should be exercised through an actual user action.

Explicit `forbidMocks`, `forbidBoundaryTargets`, or `boundaryPolicies` of `real-runtime` or `forbid` are honored before first-time scaffold inference. For example, keep a pure repo-local URL builder real rather than creating mock scaffolding for it. No grade, review, or scoring rule changes.

Mock review distinguishes actual selected-test findings from repository history: `mock-instability` is checked against the selected code, while `repo-mock-instability` retains HIGH severity and identifies the owning historical test. Likewise, `repo-mock-lifecycle` records unrelated lifecycle exemplars without attributing a mutation to the candidate; matching test evidence and Recorder suite contracts still trigger `mock-lifecycle`. Neither the scoring rubric nor gate is changed. Fixture modules must be regular source files; prototype-related keys and non-finite numbers in raw scenario JSON are rejected before schema parsing.

### Setup-only and explicit render rejection outcomes

A route or component can have no props but still depend on the environment, cookies, or another external collaborator. Use `setupFactory` and optional JSON `setupData`, distinct from the existing prop-producing `factory`. The repo-local setup function is awaited before rendering each case; it does not inject props or return an alternate component. Keep real application modules under the existing boundary policy. Reset external stubs in ordinary runner lifecycle hooks. The setup-only factory and prop-producing factory cannot be combined, and fixture controls still require a prop-producing factory.

A render that intentionally fails (for example, a framework's real not-found error) can declare `renderRejection` instead of `steps`. At least one nonempty exact `message` or `digest` is required; arbitrary matcher code, extra keys, and mixed DOM steps are rejected. A synchronous target uses an exact `toThrow(expect.objectContaining(...))` assertion around RTL render; an awaited Server Component uses `await expect(setup()).rejects.toMatchObject(...)`. Fixture setup remains outside the assertion, so its own errors cannot satisfy the render-rejection expectation. A successful render or wrong error must fail the test.

```json
{
  "version": 1,
  "renderMode": "await-server-component",
  "fixtureModule": "tests/route-boundary-fixture.ts",
  "scenarios": [
    {
      "name": "denies the disabled route",
      "props": {},
      "setupFactory": "setMode",
      "setupData": { "mode": "disabled" },
      "renderRejection": { "digest": "NEXT_HTTP_ERROR_FALLBACK;404" }
    }
  ]
}
```

Render-rejection and ordinary observable DOM scenarios may coexist as separate cases in the same file. A different pre-existing test is not automatically retained or overwritten for rejection scenarios, because DOM flow reconciliation cannot establish that it preserves a thrown outcome. Review/archive that output before regenerating. The existing scoring rubric, review, runtime and minimum gates still apply. Exact awaited or returned native rejection matchers are detected as strong assertions; missing, unawaited, negated or generic checks are not credited. Explicit keep-real policy is honored by component scoring as well as generation, while other runtime collaborators still require their normal evidence. A module mock preserves exports only when its own actual-module import is spread into its returned exports; unrelated mocks, comments, and semicolon style are not evidence. This is not an alternate test acceptance path. Use the actual framework error and never mock it to make the outcome pass.

### Explicit async Server Component scenarios

For an exported async function that resolves to JSX, use the existing explicit scenario format with the opt-in `renderMode` value:

```json
{
  "version": 1,
  "renderMode": "await-server-component",
  "scenarios": [
    {
      "name": "shows the available book",
      "props": { "name": "Fictional book" },
      "steps": [
        {
          "action": "assert",
          "query": { "role": "heading", "name": "Fictional book" },
          "matcher": { "kind": "text", "value": "Fictional book" }
        },
        {
          "action": "assert",
          "query": { "role": "status" },
          "matcher": { "kind": "text", "value": "Ready" }
        }
      ]
    }
  ]
}
```

The emitted setup awaits the real component (`render(await BookPanel(props))`), and each generated test awaits setup before querying or interacting with the rendered UI. This is an isolated async component test, not an emulation of the Next.js RSC Flight protocol, Suspense streaming, serialization, or a complete page with nested unresolved async components. The test runner must supply the framework's actual server-module resolution where required. Keep production server/client import boundaries in place; test-only framework resolution must not become a production alias.

Generated `next/link` boundary support delegates to the installed framework's real Link component through a named `forwardRef` render function (compatible with React display-name linting), and preserves its named exports, forwarded ref, anchor attributes, and URL-object handling. Only automatic prefetch is disabled to isolate ambient router/network activity. As with other framework boundaries, this is not a browser navigation or network acceptance test.

This mode requires a genuinely async export with no `"use client"` directive and with destructured named props (or no parameters). Inferred/Recorder-only async targets, synchronous targets with this opt-in and unresolved prop parameters fail closed. An existing synchronous JSX-target draft is not reused as accepted async output based on score alone; review/archive that incompatible draft before regeneration.

`fixtureModule` imports precede the target module import so explicit repo-local fixture modules can register external collaborator mocks before the target loads. The factory still runs fresh per scenario and receives only validated JSON data. For authenticated server routes, supply a fixture that controls the external HTTP/provider/framework boundary; keep repo-local components, authorization logic and transport adapters real via the existing `real-runtime`/`forbidMocks` policy. The fixture must use the actual boundary's contract; a successful generation grade does not guarantee runtime success.

### Server Action behavior through a real form

Target the actual React form that invokes the action, not a non-JSX action module. Use the existing `fill`, `select` and `click` interaction steps and await visible success/error feedback with `findByRole` (`"wait": true`). Supply fresh external HTTP/provider/framework fixtures as needed and keep repo-local action handlers, form components and adapters real. This tests the actual action through the user's submit interaction; no direct action test or internal action mock is generated. Multi-export modules currently resolve one component; target separate owner component modules for independent form suites. Actual framework transport, cache revalidation and provider correctness still require integration acceptance outside RTL. Scoring, review and minimum gates are unchanged for both async component and form scenarios.
