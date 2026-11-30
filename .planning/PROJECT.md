# Taro

## What This Is

Taro installs runtime-native workflows into Claude Code, OpenCode, Gemini CLI, and Codex so teams can generate, grade, and regrade React Testing Library tests with repository-aware conventions. It is built for agent-assisted test authoring and review where the output, score history, and follow-up guidance need to stay grounded in the local codebase.

## Core Value

Taro should produce repo-aware, auditable RTL output and score history that make uncertainty explicit instead of hiding it.

## Requirements

### Validated

- ✓ Users can install runtime-native `generate`, `grade`, `regrade`, and `target` entrypoints across supported agent runtimes.
- ✓ Users can batch-generate component tests through `target --directory-loop` with a resumable Markdown tracker under `.taro/directory-loop/`.
- ✓ Taro stores recent generated-test scoring history in `.taro/state.json` and uses it to bias future learning.
- ✓ Users can batch regrade eligible test directories through `regrade --directory-loop` with resumable tracker state and score-history persistence. — v1.0
- ✓ Regrade directory trackers record prior score thresholds, updated thresholds, and follow-up comments for each completed test. — v1.0
- ✓ Directory-loop regrade resumes safely after failures without changing single-file `regrade` history guarantees. — v1.0

### Active

- [ ] Complete Taro V2 according to the phased implementation plan.
- [ ] Ship package-local grading, CI score gates, and a standalone HTML report.

### Out of Scope

- Parallel regrading across multiple workers — the existing directory-loop model is sequential and avoids tracker/state conflicts.
- Replacing the Markdown tracker with a database or UI dashboard — current batch UX is file-based under `.taro/directory-loop/`.

### Was out of scope in v1.0, reversed in V2

Changes to the scoring rubric and letter-grade thresholds were out of scope in v1.0. V2 introduces a new scoring rubric and retains the existing letter-grade thresholds.

## Context

- Existing directory-loop behavior lives in `src/cli/commands/target.ts` and `src/cli/commands/target-directory-tracker.ts`.
- Existing `regrade` behavior is runtime-skill driven and appends `generatedTests` snapshots into `.taro/state.json`.
- The current tracker schema only stores status plus component/output paths, so this milestone likely expands the tracker model for test-centric metadata.
- The repo already has strong Vitest coverage for tracker semantics, score history trimming, and generated-test state writes.

## Constraints

- **Tech stack**: TypeScript ESM on Node 18+ — new behavior should fit the existing command/state modules and test style.
- **State safety**: Preserve `.taro/state.json` matching and latest-5 trimming rules for `generatedTests` entries.
- **UX continuity**: Reuse the canonical `.taro/directory-loop/` tracker pattern instead of inventing a second batch-progress surface.
- **Runtime compatibility**: Keep runtime-facing docs and installed prompts/skills aligned across Codex, Claude Code, Gemini CLI, and OpenCode.

## Key Decisions

| Decision | Rationale | Outcome |
| --- | --- | --- |
| Reuse the existing directory-loop tracker abstraction as the base for regrade batching | The repo already has resume/retry semantics, tracker persistence, and tests around this path | ✓ Shipped in v1.0 |
| Keep directory-loop regrade sequential with one in-progress entry at a time | This matches current batch behavior and reduces write conflicts in tracker/state files | ✓ Shipped in v1.0 |
| Treat follow-up comments as tracker output, not a change to the score rubric | The user asked for richer batch reporting, not a new evaluation model | ✓ Shipped in v1.0 |
| Introduce rubric v2 for new scores | One weighted score supports reliable comparisons within a rubric version | Active in V2 |
| Keep directory-loop regrade sequential and add a separate bulk grade command | Agents still use the Markdown tracker for iterative fixes. Bulk grading can score concurrently with one writer per package. | Active in V2 |
| Add a standalone report alongside the Markdown tracker | Score trends and worklists use committed grade history. The tracker continues to record iterative regrade progress. | Active in V2 |

## Current State

- Latest shipped milestone: `v1.0 Regrade a test directory`
- Archive summary: `.planning/MILESTONES.md`
- Roadmap archive: `.planning/milestones/v1.0-ROADMAP.md`
- Requirements archive: `.planning/milestones/v1.0-REQUIREMENTS.md`
- Active milestone: Taro V2.

## Next Milestone Goals

- Complete the public grade command, CI integration, offline report, and migration guide.

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `$gsd-transition`):

1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `$gsd-complete-milestone`):

1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---

_Last updated: 2026-03-31 after milestone v1.0 completion_
