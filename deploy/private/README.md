# RockyCode: private build of OpenCode

RockyCode is this fork's name: the command is `rockycode` (`rockycode.exe` on Windows) and the VS Code extension is
RockyCode. Settings live in RockyCode's own places: `~/.config/rockycode`, `/etc/rockycode`, `.rockycode/` in projects,
`rockycode.json` and `ROCKYCODE_*` environment variables. The older OpenCode places (`~/.config/opencode`,
`/etc/opencode`, `.opencode/`, `opencode.json`, `OPENCODE_*`) are still read, so existing setups keep working. Internal
package names are unchanged, so upstream changes still merge cleanly.

This fork is built to run inside a company network with company-hosted models. Nothing it does on its own sends data
to opencode.ai or any other outside service, and a network guard inside the app refuses connections to public hosts.

## What changed

| Area                        | Upstream behaviour                                                                                                                               | This build                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Telemetry                   | OTLP log and trace export when `OTEL_EXPORTER_OTLP_*` is set                                                                                     | Exporter removed (TypeScript and Rust CLIs). Logs stay in the local log file.                                    |
| Crash reporting             | Sentry in the web app and desktop app when built with a DSN                                                                                      | Removed. (Upstream has since dropped that web app and desktop app; see below.)                                   |
| Self-update                 | CLI checks `opencode.ai/update` and installs through npm, Homebrew, WinGet or `curl \| bash`; the desktop app uses an update feed on opencode.ai | Disabled. `rockycode upgrade` explains that updates are off.                                                     |
| What's New                  | Desktop app downloads `opencode.ai/changelog.json` after an update                                                                               | Never fetched.                                                                                                   |
| Model catalog               | Refreshed from `models.opencode.ai` every few minutes                                                                                            | Uses the catalog bundled in the binary. Refreshes only from an internal mirror you set in `OPENCODE_MODELS_URL`. |
| OpenCode Console / Zen / Go | Built-in provider that works signed-out and sends prompts to opencode.ai                                                                         | Not registered.                                                                                                  |
| Web search                  | Exa works without a key, so agents' searches leave the network                                                                                   | No hosted providers. Off by default; opt-in web mode searches through your own SearXNG (see below).              |
| Machines over Iroh          | Uses n0's public relays and discovery servers                                                                                                    | Iroh is never started; machines connect over WebSockets only.                                                    |
| Notification icon           | Loaded from opencode.ai                                                                                                                          | Loaded from the app's own files.                                                                                 |
| **Network guard**           | —                                                                                                                                                | New. See below.                                                                                                  |
| **Model setup**             | Model names typed into config by hand                                                                                                            | `rockycode setup` menu, and models discovered from each endpoint's `/models`.                                    |

## Network guard

`packages/util/src/egress.ts` is installed as the first import of the CLI (and so of the background service the CLI
starts, and the server the desktop app runs). From then on every `fetch`, `WebSocket` and TCP/TLS socket the process
opens must go to:

- the machine itself (`localhost`, `127.0.0.0/8`, `::1`);
- a private address: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `fc00::/7`,
  `fe80::/10`;
- an internal-only DNS name ending in `.local`, `.internal`, `.lan`, `.localhost` or `.home.arpa`;
- or a host listed in an allowlist: the `ROCKYCODE_EGRESS_ALLOW` environment variable, `egress-allow.txt` in your
  config folder (`rockycode setup` adds hosts there), or `egress-allow.txt` in the system config folder (`/etc/rockycode`,
  `/Library/Application Support/rockycode`, `C:\ProgramData\rockycode`, or the older `opencode` folder) for
  administrators.

Anything else fails before a byte is sent, with an error naming the host:

```text
EGRESS_BLOCKED: Blocked outbound fetch connection to api.openai.com: this build only reaches private networks.
To allow it, run rockycode setup, or add the host to egress-allow.txt in your config folder.
For a site to read in web mode, add it to web-allow.txt.
```

If your model servers have company DNS names, `rockycode setup` offers to allow them. To do it by hand, put one host
per line in `egress-allow.txt` in your config folder (`~/.config/rockycode/`, or `%USERPROFILE%\.config\rockycode\` on
Windows). Exact names and `*.` wildcards are supported:

```text
llm.example.corp
*.ai.example.corp
```

The files are read again whenever a connection would be blocked, so changes apply without restarting anything.

The allowlist only comes from the environment and those files. A provider's `baseURL` in a `rockycode.json` never opens
a route by itself, so a repository's config cannot send code to a host you did not approve.

### What the guard does not cover

The guard runs inside the RockyCode process. These have their own network stack:

- commands the agent runs in the shell tool (`curl`, `git push`, `npm install`, ...), language servers, formatters and
  stdio MCP servers;
- the built-in terminal in RockyCode Desktop (it runs your shell, like the shell tool), and its connections to a
  remote RockyCode server you add by hand. RockyCode Desktop's own HTTP requests follow the same allowlist (see below).

For a hard guarantee, also block outbound traffic at the network: run RockyCode on machines whose firewall or egress
proxy only reaches your internal ranges. The policies below stop agents from using the browser and `webfetch`, and keep
web mode off.

Syntax highlighting for some languages in the terminal UI downloads tree-sitter grammars from GitHub the first time a
file of that language is shown. With the guard on those downloads are refused and the file is shown without
highlighting. Allow `github.com,raw.githubusercontent.com,objects.githubusercontent.com` if you are happy for those
downloads (which carry no project data) to happen.

## Connect your models

Run the setup menu and follow the prompts:

```bash
rockycode setup
```

- **Add a model endpoint:** give it a name (`LLM`, `Vision`, ...), the base URL (`http://10.0.0.21:8000/v1`; a bare
  host gets `/v1` added) and the API key. It checks `GET <baseURL>/models`, saves the endpoint as provider
  `company-<name>` in your global `rockycode.json`, stores the key in RockyCode's credential store (not in the file), and
  lists the models it found.
- The key is sent as `Authorization: Bearer <key>`. If the server refuses that, setup tries the `api-key`,
  `x-api-key` and `apikey` headers, and saves the one that works as `settings.apiKeyHeader` (you can also set it by
  hand, e.g. `"apiKeyHeader": "api-key"`).
- If the host is not a private address, it asks to allow it and adds it to `egress-allow.txt` in your config folder.
  The running service picks that up without a restart.
- **Choose the default model**, **Show available models**, **Edit** (URL or key) and **Remove** are in the same menu.

Models are discovered automatically from each endpoint's `/models` list and refreshed every five minutes, so you never
type model names. Each detected model gets:

| Setting      | Value                                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Context size | What the server reports (`max_model_len` from vLLM, `context_length`, `n_ctx_train` from llama.cpp, ...), else 32k     |
| Image input  | When the server reports it, the model or endpoint name looks like vision (`VL`, `company-vlm`), or the catalog says so |
| Tool calling | On. vLLM needs `--enable-auto-tool-choice --tool-call-parser <parser>` for it                                          |
| Skipped      | Embedding, reranking, speech and image-generation models                                                               |

To correct any of that, add the model under `models` in the provider's config entry; your values win:

```jsonc
"company-llm": {
  "models": {
    "Qwen3.5-122B-A10B": { "name": "Coder", "limit": { "context": 131072 } },
    "some-model": { "capabilities": { "tools": false, "input": ["text", "image"] } }
  }
}
```

`rockycode.jsonc` in this folder is a hand-edited alternative to the menu, with keys taken from environment variables.
To turn discovery off, add `"plugins": ["-opencode.provider.endpoints"]` and list models yourself.

### Images with a text-only chat model

Chat with your LLM and add a vision model (VLM) as a second endpoint; screenshots then just work. When the chat model
can't read images, RockyCode sends each image to a model that can, asks it to describe the image (all visible text
exactly, plus layout, values, charts and diagrams), and gives the chat model that description in the image's place.
Each image is described once; later steps reuse the description while the program runs.

It picks the describing model by itself: a model marked "reads images" from the chat model's own endpoint first, then
your `company-...` endpoints, then any other; if one fails it tries the next. To choose it, or to turn this off:

```jsonc
"experimental": {
  "image_describe": { "model": "company-vlm/Qwen2.5-VL-72B-Instruct" }  // or false to turn it off
}
```

With it off, a text-only model is told it can't read the image. You can still switch the chat itself to the vision
model with `/models` (or the extension's model list) whenever you want it to look at images directly.

## Web mode

Web mode lets agents look things up when accuracy matters: a library's current API, a datasheet, an error message. It
is off by default. While it is off, the `websearch` tool is hidden and no search goes anywhere.

When it is on:

- **Search** goes only to a SearXNG instance you host. SearXNG is an open-source metasearch engine: RockyCode sends it
  the query, and it asks public search engines and returns the results. No search API key or outside AI service is
  involved, and SearXNG is the only search provider RockyCode offers in web mode.
- **Reading pages** with `webfetch` reaches only the sites you list in `web-allow.txt`, besides the private hosts the
  guard always allows.

The search text itself does leave your network through SearXNG, as it would from a browser. Agents may put code
identifiers or error messages in a query, so keep web mode off in projects where that matters.

### 1. Run SearXNG

On a machine inside your network that can reach the internet, with Docker:

```bash
mkdir -p searxng && cat > searxng/settings.yml <<'YAML'
use_default_settings: true
server:
  secret_key: "replace-with-a-long-random-string"
  limiter: false
search:
  formats: [html, json]
YAML
docker run -d --name searxng --restart unless-stopped -p 8080:8080 \
  -v "$PWD/searxng:/etc/searxng" searxng/searxng
```

`formats` must include `json`, because RockyCode reads the JSON results. Check it with
`curl "http://<host>:8080/search?q=test&format=json"`.

If SearXNG has a private address (`10.x`, `192.168.x`, a `.internal` name, ...), the guard already allows it. If it
has a company DNS name, add that name to `egress-allow.txt`.

### 2. Turn web mode on

In your config (`~/.config/rockycode/rockycode.json` for you, or a project's `rockycode.json` for one project):

```json
{
  "web": {
    "enabled": true,
    "searxng": "http://10.0.0.30:8080"
  }
}
```

Each field comes from the highest config layer that sets it, so you can keep `searxng` in your own config and put just
`"web": { "enabled": true }` in the projects where you want it, or `"enabled": false` in a project to keep it off there.
Changes apply without a restart.

### 3. List the sites agents may read

Put one host per line in `web-allow.txt` in your config folder (beside `egress-allow.txt`), or in the system config
folder for everyone on the machine. Exact names and `*.` wildcards work, and `#` starts a comment:

```text
# Documentation
docs.python.org
developer.mozilla.org
# Code and Q&A
github.com
raw.githubusercontent.com
stackoverflow.com
# Vendor manuals
www.st.com
www.ti.com
```

The `ROCKYCODE_WEB_ALLOW` environment variable takes the same comma-separated list. These hosts are reachable only while
web mode is on: with it off they are blocked like any other public host. While web mode is on in any project you have
open, the whole RockyCode process can reach them, not only `webfetch`. A host you put in `egress-allow.txt` stays
reachable whether web mode is on or not.

### For administrators

Managed config loads last, so it decides:

- `"web": { "enabled": false }` keeps web mode off for everyone. `managed-rockycode.json` below does this.
- `"web": { "searxng": "http://..." }` points everyone at the company's SearXNG; users then turn web mode on per
  project.
- `{ "action": "websearch.use", "resource": "searxng", "effect": "deny" }` blocks search, and the `tool.use` statement
  for `webfetch:*` blocks reading pages.
- `web-allow.txt` in the system config folder is the site list for everyone on the machine.

## Lock it down for everyone

`managed-rockycode.json` is a system policy file. Users and repositories cannot override it.

| Platform | Copy it to                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Linux    | `/etc/rockycode/rockycode.json`                                                                                                |
| macOS    | `/Library/Application Support/rockycode/rockycode.json`                                                                        |
| Windows  | `C:\ProgramData\rockycode\rockycode.json` (see the folder permissions note in `services/site/src/docs/content/enterprise.mdx`) |

It allows only providers whose ID starts with `company-`, so a personal `OPENAI_API_KEY` or AWS credentials in someone's
environment cannot activate a cloud provider. It also keeps web mode off and blocks `webfetch`, the agent browser, remote
pairing, npm plugins and MCP servers. To allow web mode, set `"enabled": true` (or remove the `web` setting) and remove
the `webfetch` statement. To approve an MCP server or plugin, add an `allow` statement after the `deny`:

```json
{ "action": "mcp.use", "resource": "jira", "effect": "allow" }
```

## Release with GitHub Actions

`.github/workflows/private-release.yml` builds RockyCode for Windows x64, x64-baseline (CPUs without AVX2) and ARM64,
and for Ubuntu x64, and publishes them as a GitHub Release with the VS Code extension:

| File                                   | Size    | What it is                                                                                                                                                                                                 |
| -------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rockycode-<version>-windows-x64.msi`  | ~115 MB | Windows installer. Per user, no administrator rights, adds `rockycode` to `PATH`, replaces older versions (including ones named OpenCode), and appears in Installed apps for removal. Not built for ARM64. |
| `rockycode-<version>-windows-x64.exe`  | ~245 MB | The program alone. Rename it to `rockycode.exe` and put it on your `PATH`.                                                                                                                                 |
| `rockycode-<version>-windows-x64.zip`  | ~105 MB | The program, the config templates, this guide and `install.ps1`.                                                                                                                                           |
| `rockycode_<version>_amd64.deb`        | ~80 MB  | Ubuntu and Debian package (x64). Installs `/usr/bin/rockycode` and the templates in `/usr/share/rockycode/config-templates`.                                                                               |
| `rockycode-<version>-linux-x64.tar.gz` | ~80 MB  | The Linux program alone, for other distributions.                                                                                                                                                          |
| `rockycode-<version>.vsix`             | ~150 KB | The RockyCode VS Code extension: a chat panel that uses the installed program. See `sdks/vscode/README.md`.                                                                                                |

In the `.deb` name the version's first `-` becomes `+` (`2.6.1+private.1`), as Debian versions require.

The MSI installs to `%LOCALAPPDATA%\Programs\rockycode` and puts the config templates in its `config-templates`
folder. Neither the MSI nor the `.exe` is code-signed, so Windows SmartScreen asks for confirmation (**More info** >
**Run anyway**) unless you sign them with your company's certificate.

1. In the fork on GitHub, open **Actions** and enable workflows (forks start with them off). OpenCode's own workflows
   are parked in `.github/workflows-upstream/`, so only this one runs.
2. Push a tag:

   ```bash
   git tag v2.6.1-private.1
   git push origin v2.6.1-private.1
   ```

   Or run **private-release** from the Actions tab with a version, once the workflow is on the default branch.

3. When it finishes (about 15 minutes), the files are under **Releases**.

On a Windows machine without the MSI, unzip `rockycode-<version>-windows-x64.zip` and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

It copies the executables to `%LOCALAPPDATA%\Programs\rockycode` and adds that folder to your `PATH`. Then run
`rockycode setup` in a new terminal.

On Ubuntu or Debian:

```bash
sudo apt install ./rockycode_<version>_amd64.deb
rockycode setup
```

To lock it down for everyone on the machine, copy the policy into place:
`sudo install -Dm644 /usr/share/rockycode/config-templates/managed-rockycode.json /etc/rockycode/rockycode.json`.
Remove the program with `sudo apt remove rockycode`; your settings and chats stay in your home folder.

## RockyCode Setup (settings window)

RockyCode Setup (`rockycode-setup`, source in [`packages/rockycode-setup`](../../packages/rockycode-setup)) is a small
Rust desktop window for the same settings, for people who would rather not edit files or use the terminal menu. The MSI
and `install.ps1` add it to the Start menu, and the .deb adds it to the app menu. On first run it opens a wizard:

1. **Model endpoints:** add, check, edit and remove endpoints. It checks `GET <baseURL>/models` and the key header
   exactly like `rockycode setup`, and saves keys through `rockycode setup --key` (the key goes over standard input to
   RockyCode's credential store, never into a file, a command line or a log).
2. **Models:** the default model, which model describes pictures for text-only models, and per-model overrides (name,
   context size, image input).
3. **Network:** your `egress-allow.txt`, with the hosts your endpoints need, plus the admin list and environment
   variables, read only.
4. **Permissions:** quick choices (ask before edits and commands, or allow them), per-tool settings and specific rules.

Afterwards it opens as a settings window with the same pages, plus **General** (user name, shell, default agent,
sharing, snapshots, automatic updates), **Company policy** (shows the admin policy file, and the command to install the
template) and **Advanced** (the raw config file, with its comments kept). It edits the same
config file RockyCode reads and keeps comments and key order. It makes no outside connections of its own: the only
requests it sends are the endpoint checks you start.

Run `rockycode-setup --wizard` to go through the wizard again. Build it with Rust 1.95 or newer:

```bash
cd packages/rockycode-setup
cargo build --release   # add --target x86_64-pc-windows-gnu to cross-build the Windows .exe
```

## VS Code: RockyCode

`rockycode-<version>.vsix` from the release is a chat panel for VS Code, in the style of the Claude Code extension:
streaming answers, `@` file mentions and `/` commands, ask / auto-edit / plan modes, edit and command approvals with
diffs, rewind and fork, a context meter, chats in editor tabs, and agents generated from a task description into
`.rockycode/agents/`. It starts the installed `rockycode` service and connects to it, so it uses
the same endpoints, keys and network guard. Install it with Extensions view > `...` > **Install from VSIX...**; details
in [`sdks/vscode/README.md`](../../sdks/vscode/README.md).

## Build

Requires Bun 1.4.4 and access to the npm registry (or your mirror) for `bun install`.

```bash
bun install
# Single binary for this machine. OPENCODE_CHANNEL=private keeps experimental features off.
OPENCODE_CHANNEL=private OPENCODE_VERSION=2.6.1-private.1 \
  bun run --cwd packages/cli build --single --skip-web-ui
./packages/cli/dist/cli-*/bin/rockycode --version
```

Drop `--single` to build every platform. Drop `--skip-web-ui` to bundle the web UI as well. Distribute the binary through your
own software channel; it never updates itself.

When you merge upstream changes, search the new code for outside hosts and add anything new to this list:

```bash
git diff origin/dev...HEAD --stat
grep -rnE "https://[a-z0-9.-]+\.(ai|com|dev|io|sh|app)" packages/*/src --include=*.ts | grep -v test
```

The Sentry packages are still listed in the root `package.json` catalog, but no code imports them. Remove them when you
next refresh the lockfile.

## RockyCode Desktop (chat app)

RockyCode Desktop (`rockycode-desktop`) is a desktop chat app in the style of the Claude desktop app: pick a project
folder, chat with RockyCode about it, and watch it work. It is upstream's Rust desktop app (`packages/desktop`,
"OpenCode Rune") with these changes:

- **Same config as everything else.** It starts the installed `rockycode` command as its local server
  (`rockycode serve --service`), so endpoints, keys, models, the network guard, web mode and permission rules all come
  from the config that RockyCode Setup and `rockycode setup` write. It never starts upstream's `opencode`. Help >
  **RockyCode Setup...**, the Home page's link and the `/setup` command open the settings window.
- **No outside connections of its own.** Every request the app makes itself goes through the same rule as the CLI's
  network guard: the machine itself, private addresses, internal names (`.local`, `.internal`, `.lan`, ...) and the
  hosts in `ROCKYCODE_EGRESS_ALLOW` and the `egress-allow.txt` files. The updater is off, the built-in browser and
  Office preview engines have no download source, the tips, feedback and documentation links to opencode.ai are gone,
  and the About page no longer asks GitHub for a contributor count.
- **RockyCode's name and look:** the blue rock logo, a blue accent colour, and "RockyCode" in titles and messages. Its
  own settings and window state live in a `rockycode-desktop` folder, apart from any upstream OpenCode app.

What it does: projects (folders) with recent sessions, chats per project with history, streamed answers, file edits
shown as diffs with a review panel, command and edit approvals like the terminal UI, a model picker, image
attachments, a built-in terminal, and themes. The MSI and `install.ps1` add a **RockyCode** Start menu entry; the .deb
adds `rockycode-desktop` and an app menu entry. Each install puts it beside the `rockycode` command, which it finds
there first (then on `PATH`).

Build it on the target OS with the Rust toolchain in `packages/desktop/rust-toolchain.toml`:

```bash
cd packages/desktop
cargo build --profile release-quick -p opencode-desktop --no-default-features
# target/release-quick/opencode-desktop(.exe): ship it as rockycode-desktop(.exe) beside rockycode(.exe)
```

The first build downloads Zig and Ghostty's terminal library (`crates/terminal/build.rs`; set `GHOSTTY_VT_LIB` to a
prebuilt `libghostty-vt` to skip that). The release workflow builds it natively on Windows and Ubuntu (no ARM64 build
yet).

