# Upstream workflows (parked)

These are OpenCode's own CI, deploy and triage workflows. GitHub only runs workflows in `.github/workflows`, so they
are kept here unused: they need anomalyco's paid runners and secrets, and the scheduled triage jobs would close this
fork's issues and pull requests. This fork's release workflow is `.github/workflows/private-release.yml`.

When merging upstream changes, compare with these files to pick up build changes that matter.
