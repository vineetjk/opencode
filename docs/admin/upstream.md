# Syncing with upstream OpenCode

RockyCode follows OpenCode's `dev` branch. Upstream changes are merged in, and the RockyCode changes (the network guard,
the removed telemetry and services, model setup, the rename and the packaging) are carried on top.

The repository's `dev` branch is a plain copy of OpenCode. RockyCode lives on `private-build`.

## After each merge

When you merge upstream changes, search the new code for outside hosts and add anything new to this list:

```bash
git diff origin/dev...HEAD --stat
grep -rnE "https://[a-z0-9.-]+\.(ai|com|dev|io|sh|app)" packages/*/src --include=*.ts | grep -v test
```

The Sentry packages are still listed in the root `package.json` catalog, but no code imports them. Remove them when you
next refresh the lockfile.

## The desktop app

Since 2.6, upstream's desktop app is a new program written in Rust (`packages/desktop`, "OpenCode Rune"); the old
Electron desktop app and the `packages/app` web app it used are gone, and with them their Sentry, update and What's New
code. This build does not ship the Rust desktop app: the release workflow builds only the `rockycode` program and the
VS Code extension. If you ever build the desktop app, note that it has its own updater and download feeds on
opencode.ai, which the network guard (a TypeScript module) does not cover.
