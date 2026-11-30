---
name: "@tr-rtl/cli-init"
description: "Initialize the installed Taro runtime surface. Use when the user has just installed or reinstalled @tr-rtl/cli and needs the recommended first runtime-native step before generation."
---

# Taro Init

Invoke this skill with `$@tr-rtl/cli-init`.

## Purpose

Run Taro's initialization entrypoint. This is the recommended first runtime-native step after installing or reinstalling `@tr-rtl/cli`.

## Workflow

1. Resolve the package being initialized from its nearest owning `package.json`, change to that package root, and confirm the intended state path is `<package-root>/.taro/manifest.json`. Never initialize from a monorepo ancestor or sibling package.
2. Run `{{TARO_RUNTIME_COMMAND}} __init` from that package root.
3. If the installed runtime launcher path is stale or missing before Taro starts:
   - Do not claim the Codex skill install is missing just because the launcher path is stale.
   - For local development from a Taro checkout, tell the user to rerun `npm run build:codex` from that checkout.
   - For package installs, tell the user to rerun `npx @tr-rtl/cli@latest --codex --global` or the equivalent local install flow.
4. Report the resolved package root, state path, command run, and important output or blocker.
5. If the user wants maintenance or owned-asset repair later, route them to `$@tr-rtl/cli-refresh`.
6. If initialization succeeds and the user has a Testing Library Recorder `.js` export, route them to `$@tr-rtl/cli-gen`.
7. If they only need routing help, use `$@tr-rtl/cli-help`.

## Response Contract

Return:

- the command you ran
- the resolved package root and package-owned `.taro/manifest.json` path
- whether initialization completed or what blocked it
- whether the blocker was a stale runtime launcher versus a missing Codex skill install
- the next runtime entrypoint to use
