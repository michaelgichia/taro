---
name: "@tr-rtl/cli-conventions"
description: "Explain and stabilize how Taro learns project test conventions from `.taro/profile/packages.json`, `.taro/overrides.json`, and nearby repo examples. Use when generated output style, imports, file placement, helpers, or mock structure differ from expectations, or when the user wants Taro to follow local testing conventions more closely."
---

# Taro Conventions

Invoke this skill with `$@tr-rtl/cli-conventions`.

## Package-owned configuration

Resolve the package that owns the target file by walking upward to the nearest `package.json`. Read and write Taro files only under that package root:

- `<package-root>/.taro/profile/packages.json`
- `<package-root>/.taro/overrides.json`
- `<package-root>/.taro/directory-loop/`

Run Taro from the owning package root. Never create or reuse `.taro` from a monorepo ancestor or sibling package. If multiple `.taro` directories exist, select only the owning package's directory and report ancestor state as misplaced rather than treating it as a fallback.

## What `.taro/profile/packages.json` Controls

Taro reads `.taro/profile/packages.json` on generation and resolves a package-scoped profile for the target recording/output path. Key learned signals include:

| Field | Values | Effect |
| --- | --- | --- |
| `packages.<path>.importStyle` | `"esm"` / `"cjs"` | Controls `import` vs `require` in generated tests |
| `packages.<path>.runner` | `"vitest"` / `"jest"` / `"unknown"` | Controls runner-aware imports such as `@testing-library/jest-dom/vitest` |
| `packages.<path>.renderHelpers[]` | learned from repo | Taro can reuse existing render wrapper functions instead of writing `render(...)` directly |
| `packages.<path>.folderPattern` | `colocated`, `__tests__`, `mixed`, `unknown` | Tracks how tests are commonly placed in that package |
| `packages.<path>.mockPattern` | `vi.mock`, `jest.mock`, `none` | Aligns generated mock shape with existing tests |
| `packages.<path>.sharedMockFactories[]` | learned from repo | Legacy signal for shared test support imports |
| `packages.<path>.boundaryProfiles[]` | learned from repo | Captures collaborator boundary strategy, canonical support module, confidence, and reusable exports |
| `packages.<path>.boundaryExemplars[]` | learned from repo | Tells Taro which real tests to derive future boundary structure from |

Taro accumulates this knowledge from existing tests during `init`, `refresh`, and generation bootstrap. Commit `.taro/profile/` and `.taro/grades/` to share package signals and grades. After cloning, use refresh to rebuild the local scan cache for generation.

## What `.taro/overrides.json` Controls

When repo evidence is ambiguous, `.taro/overrides.json` can pin package-level policy:

- `runner`
- `renderHelper.{name,importPath}`
- `forbidMocks[]`
- `preferredSharedMocks`
- `boundaryPolicies`
- `preferredBoundaryImplementations`
- `forbidBoundaryTargets[]`
- `queryHookPolicy`

## Investigation Workflow

1. Resolve the target's nearest owning package and check whether `<package-root>/.taro/profile/packages.json` exists. If it is missing, run `init` from that package root. `gen` can bootstrap lightly, but that is a fallback, not the preferred brownfield workflow.
2. Sample nearby existing tests when repo context is available.
3. Compare generated output against local patterns for runner, imports, render helpers, user-event setup, collaborator boundaries, naming, and file placement.
4. Explain whether the mismatch comes from learned package state, explicit overrides, missing examples, or a current Taro limitation.

## How to Correct Convention Drift

- **Missing initial learning** — run `$@tr-rtl/cli-init` so Taro scans the repo before generation.
- **Wrong import style** — add stronger local examples in the target package, then run `$@tr-rtl/cli-refresh`.
- **Wrong runner import** — set `packages.<path>.runner` in `.taro/overrides.json` when Vitest/Jest evidence is mixed.
- **Wrong file placement** — move one generated test to the correct location and re-run; Taro picks up placement from the nearest examples.
- **Missing render wrapper** — if the project uses a custom `renderWithProviders` helper, add one test that uses it, then refresh; or pin it in `.taro/overrides.json`.
- **Wrong collaborator strategy** — add one strong local exemplar that uses the canonical shared boundary support module or provider wrapper, then refresh. Taro now learns boundary strategy from real tests, not just repeated mock counts.
- **Before re-running generation** — make sure the inferred-component output path is free. Taro must write next to the inferred component when it resolves one; unresolved boundary drafts fall back next to the recording, and existing files are never overwritten.

## Guardrails

- prefer existing project conventions over generic defaults
- surface missing context instead of inventing project-specific patterns
- if there is no stable local pattern, say that directly instead of claiming Taro has a single correct style
- tell the user what repo examples or config need to exist for future generations to improve

## Boundary Pattern Few-Shots

Infer the principle first, then choose the concrete repo artifact. Use the strongest local exemplar instead of generic mocking.

- Partial support import: A shared boundary stays mostly real and a support import overrides only the unstable slice. Reuse that support import; do not recreate the package inline.
- Keep-real wrapper: A local wrapper is part of the render surface. Keep it real and solve boundary issues at the render layer instead of mocking through it.
- Factory support: A collaborator exposes stable factory/reset handles. Import those handles and configure behavior per test.
- Inline-safe boundary: A simple router, env, or platform seam can use a lightweight inline mock when no stronger local pattern exists.

Never invent a fake shared UI implementation when a partial-support or keep-real pattern exists.

## Response Contract

Summarize:

- what package-scoped conventions Taro is currently picking up (runner, importStyle, render helper, file placement, boundary strategy)
- where the generated output matches or diverges from local patterns
- whether `.taro/profile/packages.json`, `.taro/overrides.json`, or repo examples are driving the current behavior
- the specific field or example the user needs to add or fix to improve future generations
