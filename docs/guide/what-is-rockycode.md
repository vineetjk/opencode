# What is RockyCode

RockyCode is an AI coding agent for the terminal and VS Code. You tell it what you want in plain words, and it reads
your project, edits files, runs commands and checks its own work, asking you first where your rules say so.

It is a private build of [OpenCode](https://github.com/anomalyco/opencode), the open source coding agent. It keeps what
OpenCode can do (agents, tools, MCP servers, skills, the terminal UI) and changes the parts that matter inside a
company.

![RockyCode in the terminal](/screenshots/tui/session.png)

## What is different from OpenCode

- **It runs on your models.** RockyCode talks to OpenAI-compatible servers on your network and reads their model lists
  itself. You add an endpoint once with the setup app or `rockycode setup`, and you never type model names.
- **It doesn't phone home.** Telemetry, crash reporting, update checks and the hosted model catalog are removed. The
  hosted OpenCode providers (Zen, Go and the free tier) and the keyless web search are not included.
- **It can't reach the internet by accident.** A [network guard](/admin/network-guard) inside the program lets it
  connect only to this machine, private addresses and hosts you allow. A repository's config can't open a route on its
  own.
- **Text-only models can use screenshots.** With a vision model added as a second endpoint, RockyCode has it
  [describe each image](/guide/images) for the chat model.
- **It installs like company software.** A per-user MSI for Windows, a `.deb` for Ubuntu, and a VS Code extension, all
  built by one GitHub Actions workflow.

## Where to go next

- [Install](/guide/install) RockyCode on Windows or Ubuntu.
- [Set it up](/guide/setup) with your model endpoints.
- Learn the [terminal UI](/guide/terminal) or the [VS Code extension](/guide/vscode).
- Administrators: read about the [network guard](/admin/network-guard) and how to [lock settings down](/admin/policy).
