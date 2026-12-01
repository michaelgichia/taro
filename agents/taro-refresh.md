---
name: "@tr-rtl/cli-refresh"
description: "Refresh installed Taro runtime assets and repair missing owned files. Use when @tr-rtl/cli is already installed and the user wants maintenance, resync, or repair."
---

# Taro Refresh

Invoke this skill with `$@tr-rtl/cli-refresh`.

## Purpose

Run Taro's maintenance entrypoint after `@tr-rtl/cli` is already installed.

## Workflow

1. Resolve the package being refreshed from its nearest owning `package.json`, change to that package root, and confirm Taro will use `<package-root>/.taro`. Never refresh state from a monorepo ancestor or sibling package.
2. Run `{{TARO_RUNTIME_COMMAND}} __refresh` from that package root.
3. Report the resolved package root, state path, command run, and important output or blocker.
4. Use this for maintenance, resync, and owned-asset repair.
5. If this is a fresh install or reinstall, tell the user to start with `$@tr-rtl/cli-init`.
6. If refresh succeeds and they want to generate a test next, route them to `$@tr-rtl/cli-gen` or `$@tr-rtl/cli-help`.

## Response Contract

Return:

- the command you ran
- the resolved package root and package-owned `.taro/manifest.json` path
- whether refresh completed or what blocked it
- the next runtime entrypoint to use
