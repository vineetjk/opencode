# Private build of OpenCode

This fork is built to run inside a company network with company-hosted models. Nothing it does on its own sends data
to opencode.ai or any other outside service, and a network guard inside the app refuses connections to public hosts.

## What changed

| Area                        | Upstream behaviour                                                                                                                               | This build                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Telemetry                   | OTLP log and trace export when `OTEL_EXPORTER_OTLP_*` is set                                                                                     | Exporter removed (TypeScript and Rust CLIs). Logs stay in the local log file.                                    |
| Crash reporting             | Sentry in the web app and desktop app when built with a DSN                                                                                      | Removed. The error page has no Report button.                                                                    |
| Self-update                 | CLI checks `opencode.ai/update` and installs through npm, Homebrew, WinGet or `curl \| bash`; the desktop app uses an update feed on opencode.ai | Disabled. `opencode upgrade` explains that updates are off.                                                      |
| What's New                  | Desktop app downloads `opencode.ai/changelog.json` after an update                                                                               | Never fetched.                                                                                                   |
| Model catalog               | Refreshed from `models.opencode.ai` every few minutes                                                                                            | Uses the catalog bundled in the binary. Refreshes only from an internal mirror you set in `OPENCODE_MODELS_URL`. |
| OpenCode Console / Zen / Go | Built-in provider that works signed-out and sends prompts to opencode.ai                                                                         | Not registered.                                                                                                  |
| Web search                  | Exa works without a key, so agents' searches leave the network                                                                                   | No web search providers and no `websearch` tool.                                                                 |
| Machines over Iroh          | Uses n0's public relays and discovery servers                                                                                                    | Iroh is never started; machines connect over WebSockets only.                                                    |
| Notification icon           | Loaded from opencode.ai                                                                                                                          | Loaded from the app's own files.                                                                                 |
| **Network guard**           | —                                                                                                                                                | New. See below.                                                                                                  |

## Network guard

`packages/util/src/egress.ts` is installed as the first import of the CLI (and so of the background service the CLI
starts, and the server the desktop app runs). From then on every `fetch`, `WebSocket` and TCP/TLS socket the process
opens must go to:

- the machine itself (`localhost`, `127.0.0.0/8`, `::1`);
- a private address: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `fc00::/7`,
  `fe80::/10`;
- an internal-only DNS name ending in `.local`, `.internal`, `.lan`, `.localhost` or `.home.arpa`;
- or a host listed in `OPENCODE_EGRESS_ALLOW`.

Anything else fails before a byte is sent, with an error naming the host:

```text
EGRESS_BLOCKED: Blocked outbound fetch connection to api.openai.com: this build only reaches private networks.
Add the host to OPENCODE_EGRESS_ALLOW to allow it.
```

If your model servers have company DNS names, allow them. Exact names and `*.` wildcards are supported:

```bash
export OPENCODE_EGRESS_ALLOW="llm.example.corp,*.ai.example.corp"
```

The background service does not inherit your shell, so set it there too and restart it:

```bash
opencode service set env OPENCODE_EGRESS_ALLOW "llm.example.corp,*.ai.example.corp"
opencode service set env COMPANY_LLM_API_KEY "<key>"
opencode service set env COMPANY_VLM_API_KEY "<key>"
opencode service start
```

The allowlist only comes from the environment. A provider's `baseURL` in an `opencode.json` never opens a route by
itself, so a repository's config cannot send code to a host you did not approve.

### What the guard does not cover

The guard runs inside the OpenCode process. These have their own network stack:

- commands the agent runs in the shell tool (`curl`, `git push`, `npm install`, ...), language servers, formatters and
  stdio MCP servers;
- the desktop app's built-in browser panel.

For a hard guarantee, also block outbound traffic at the network: run OpenCode on machines whose firewall or egress
proxy only reaches your internal ranges. The policies below stop agents from using the browser and `webfetch`.

Syntax highlighting for some languages in the terminal UI downloads tree-sitter grammars from GitHub the first time a
file of that language is shown. With the guard on those downloads are refused and the file is shown without
highlighting. Allow `github.com,raw.githubusercontent.com,objects.githubusercontent.com` if you are happy for those
downloads (which carry no project data) to happen.

## Connect your models

`opencode.jsonc` in this folder defines two OpenAI-compatible providers: `company-llm` (a coding model and an optional
fast model) and `company-vlm` (a vision-language model), plus a `vision` subagent that the coding agent can hand images
to.

1. Copy it to `~/.config/opencode/opencode.jsonc`.
2. Replace every `CHANGE ME`: each `baseURL` (up to and including `/v1`), each `modelID` (as listed by
   `GET <baseURL>/models`) and each context limit.
3. Export the keys named in `env`:

   ```bash
   export COMPANY_LLM_API_KEY=...
   export COMPANY_VLM_API_KEY=...
   ```

   They are sent as `Authorization: Bearer <key>`. Omit `env` for an endpoint without authentication.

4. Check that the models are listed, then send a prompt:

   ```bash
   opencode models
   opencode run "reply with OK"
   ```

Add more endpoints (an embedding or reranking server is not used by OpenCode, but a second chat model is) by adding
another provider with its own `baseURL`. Pick a model for a session with `/models`, or set `"model"` for the default.

For images: the coding model is text-only, so either switch the session to `company-vlm/vision` with `/models` when
you attach a screenshot, or let the coding agent ask the `vision` subagent to read the image files.

## Lock it down for everyone

`managed-opencode.json` is a system policy file. Users and repositories cannot override it.

| Platform | Copy it to                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Linux    | `/etc/opencode/opencode.json`                                                                                                |
| macOS    | `/Library/Application Support/opencode/opencode.json`                                                                        |
| Windows  | `C:\ProgramData\opencode\opencode.json` (see the folder permissions note in `services/site/src/docs/content/enterprise.mdx`) |

It allows only providers whose ID starts with `company-`, so a personal `OPENAI_API_KEY` or AWS credentials in someone's
environment cannot activate a cloud provider. It also blocks `webfetch`, the agent browser, remote pairing, npm
plugins and MCP servers. To approve an MCP server or plugin, add an `allow` statement after the `deny`:

```json
{ "action": "mcp.use", "resource": "jira", "effect": "allow" }
```

## Release with GitHub Actions

`.github/workflows/private-release.yml` builds `opencode.exe` for Windows x64, x64-baseline (CPUs without AVX2) and
ARM64, plus the optional Rust client, and publishes them as a GitHub Release. Each Windows target gets:

| File                                         | Size    | What it is                                                                                                                                                        |
| -------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opencode-private-<version>-windows-x64.msi` | ~115 MB | Installer. Per user, no administrator rights, adds `opencode` to `PATH`, upgrades older versions, and appears in Installed apps for removal. Not built for ARM64. |
| `opencode-private-<version>-windows-x64.exe` | ~245 MB | The program alone. Rename it to `opencode.exe` and put it on your `PATH`.                                                                                         |
| `opencode-private-<version>-windows-x64.zip` | ~105 MB | The program, the config templates, this guide and `install.ps1`.                                                                                                  |

The MSI installs to `%LOCALAPPDATA%\Programs\opencode` and puts the config templates in its `config-templates`
folder. Neither the MSI nor the `.exe` is code-signed, so Windows SmartScreen asks for confirmation (**More info** >
**Run anyway**) unless you sign them with your company's certificate.

1. In the fork on GitHub, open **Actions** and enable workflows (forks start with them off). OpenCode's own workflows
   are parked in `.github/workflows-upstream/`, so only this one runs.
2. Push a tag:

   ```bash
   git tag v2.4.6-private.1
   git push origin v2.4.6-private.1
   ```

   Or run **private-release** from the Actions tab with a version, once the workflow is on the default branch.

3. When it finishes (about 15 minutes), the zips are under **Releases**.

On a Windows machine, unzip `opencode-private-<version>-windows-x64.zip` and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

It copies the executables to `%LOCALAPPDATA%\Programs\opencode`, adds that folder to your `PATH`, and creates
`%USERPROFILE%\.config\opencode\opencode.jsonc` from the template if you don't have one. Then set your keys with
`setx` and the background service's copy with `opencode service set env` (see above).

## Build

Requires Bun 1.4.4 and access to the npm registry (or your mirror) for `bun install`.

```bash
bun install
# Single binary for this machine. OPENCODE_CHANNEL=private keeps experimental features off.
OPENCODE_CHANNEL=private OPENCODE_VERSION=2.4.6-private.1 \
  bun run --cwd packages/cli build --single --skip-web-ui
./packages/cli/dist/cli-*/bin/opencode --version
```

Drop `--single` to build every platform. Drop `--skip-web-ui` to bundle the web UI as well. Distribute the binary through your
own software channel; it never updates itself.

When you merge upstream changes, search the new code for outside hosts and add anything new to this list:

```bash
git diff origin/dev...HEAD --stat
grep -rnE "https://[a-z0-9.-]+\.(ai|com|dev|io|sh|app)" packages/*/src --include=*.ts | grep -v test
```

The Sentry packages are still listed in `packages/app/package.json`, `packages/desktop/package.json` and the root
catalog, but no code imports them. Remove them with `bun remove` when you next refresh the lockfile.
