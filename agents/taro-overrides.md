---
name: "@tr-rtl/cli-overrides"
description: "Scaffold a starter .taro/overrides.json from learned Taro package state. Use when the user wants Taro to auto-generate a manual policy file they can review and refine."
---

# Taro Overrides

Invoke this skill with `$@tr-rtl/cli-overrides`.

## Purpose

Generate a starter `.taro/overrides.json` from the owning package's current learned profile.

## Workflow

1. Resolve the target's nearest owning `package.json`, change to that package root, and confirm the output is `<package-root>/.taro/overrides.json`. Never use a monorepo ancestor or sibling package's `.taro`.
2. Run `{{TARO_RUNTIME_COMMAND}} __overrides` from that package root.
3. Report the resolved package root, command run, and whether `.taro/overrides.json` was written or what blocked it.
4. Explain that the scaffold is a starter manual policy file and should be reviewed before commit.
5. If `.taro/overrides.json` already exists and they want to replace it, tell them to rerun with `{{TARO_RUNTIME_COMMAND}} __overrides --force`.
6. If they want Taro to re-read the new policy next, route them to `$@tr-rtl/cli-refresh`.
7. If they want to generate a test after that, route them to `$@tr-rtl/cli-gen`, `$@tr-rtl/cli-target`, or `$@tr-rtl/cli-help`.

## Response Contract

Return:

- the command you ran
- the resolved package root
- whether the scaffold file was written or what blocked it
- the file path
- whether `--force` is needed
- the next runtime entrypoint to use
