<p align="center"><img src="sdks/vscode/images/logo.svg" width="96" alt="RockyCode logo"></p>

<h1 align="center">RockyCode</h1>

<p align="center">An AI coding agent for your terminal and VS Code that runs on your company's own models.<br>No telemetry, no self-update, and nothing leaves your network.</p>

---

RockyCode is a private build of [OpenCode](https://github.com/anomalyco/opencode), the open source AI coding agent. It
keeps everything OpenCode can do (reading your project, editing files, running commands, agents, MCP servers, skills)
and changes the parts that matter inside a company:

- **Your models, not someone else's.** Point it at any OpenAI-compatible endpoint (vLLM, llama.cpp, LiteLLM, an
  internal gateway) and it finds the models by itself. A text-only LLM can still read screenshots: a vision model
  describes them for it.
- **No data leaves the company.** Telemetry and crash reporting are removed, it never checks for updates, and a network
  guard inside the program refuses connections to public hosts.
- **Installs the way your machines do.** A per-user MSI for Windows, a `.deb` for Ubuntu, and a VS Code extension that
  works like the Claude Code extension.

The command is `rockycode` (`rockycode.exe` on Windows).

![RockyCode in the terminal, explaining a Modbus driver on a company model](docs/public/screenshots/tui/session.png)

📖 **Docs:** the full guide is in [`docs/`](docs/), a VitePress site. Run it with `cd docs && npm install && npm run dev`.

## Install

Download the files from this repository's **Releases** page.

**Windows**

- `rockycode-<version>-windows-x64.msi`: double-click to install for your user. No administrator rights needed. It
  adds `rockycode` to your `PATH` and replaces older versions, including ones named OpenCode.
- `rockycode-<version>-windows-x64-baseline.msi` is for older CPUs without AVX2, and
  `rockycode-<version>-windows-arm64.zip` is for ARM laptops.

**Ubuntu and Debian**

```bash
sudo apt install ./rockycode_<version>_amd64.deb
```

For other Linux distributions, `rockycode-<version>-linux-x64.tar.gz` is the program on its own.

The installer includes **RockyCode Setup**, a desktop app for your endpoints, keys and settings. Or, in a new
terminal:

```bash
rockycode setup     # add your model endpoints (once)
cd your-project
rockycode           # start coding
```

## Connect your models

Use the RockyCode Setup app, or run `rockycode setup` for the same steps in the terminal:

<table>
  <tr>
    <td><img src="docs/public/screenshots/setup/wizard-2-add-endpoint.png" alt="RockyCode Setup adding a model endpoint"></td>
    <td><img src="docs/public/screenshots/tui/setup.png" alt="rockycode setup adding a vision endpoint"></td>
  </tr>
  <tr>
    <td align="center">RockyCode Setup</td>
    <td align="center"><code>rockycode setup</code> in a terminal</td>
  </tr>
</table>

The app also sets the default model, allowed hosts and permissions, and opens again later as a settings window. See
[Set up](docs/guide/setup.md).

- **Add a model endpoint:** a name (`LLM`, `Vision`, ...), the base URL (`http://10.0.0.21:8000/v1`) and the API key.
  It checks the endpoint, saves it as the provider `company-<name>` in `rockycode.json`, keeps the key in the credential store rather than
  in a file, and lists the models it found.
- If your gateway doesn't take `Authorization: Bearer`, setup tries `api-key`, `x-api-key` and `apikey` and keeps the
  one that works.
- If the server has a company DNS name rather than a private IP address, setup asks before allowing it.
- **Choose the default model**, **Show available models**, **Edit** and **Remove** are in the same menu.

Models are read from each endpoint's `/models` list and refreshed every five minutes, with their context size and
whether they read images. You never type model names, but you can override any of it in `rockycode.json`.

**Screenshots with a text-only model.** Add a vision model (VLM) as a second endpoint. When your chat model can't read
images, RockyCode has the vision model describe each image and passes the description on. Turn it off or pick the
model with `experimental.image_describe` in your config.

## Using it

Run `rockycode` in a project. Type what you want, `@` to add a file, `/` for commands, **Shift+Tab** to switch
between the Build and Plan agents, and **Ctrl+P** for everything else.

| Pick a model from your endpoints                           | Every command in one place                                  |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| ![Model list](docs/public/screenshots/tui/models.png)       | ![Command palette](docs/public/screenshots/tui/commands.png) |

The docs cover [the terminal](docs/guide/terminal.md), [your models](docs/guide/models.md) and
[images with a text-only model](docs/guide/images.md). The administrator's guide, with config examples, is in
[deploy/private/README.md](deploy/private/README.md).

## VS Code extension

![RockyCode in VS Code](sdks/vscode/images/screenshots/overview.png)

`rockycode-<version>.vsix` from the same release is a chat panel for VS Code: streaming answers, `@` file mentions,
`/` commands, ask / auto-edit / plan modes, approvals with diffs, rewind and fork, chat history, and agents you create
from a one-line description.

Install the program first. Then in VS Code open the Extensions view, the `...` menu, **Install from VSIX...** and pick
the file. Click the RockyCode icon in the activity bar, or press `Ctrl+Esc`. The extension uses the installed
`rockycode` service, so it shares the same endpoints, keys and network guard. More in
[sdks/vscode/README.md](sdks/vscode/README.md).

## Privacy

| What                          | OpenCode                                           | RockyCode                                                 |
| ----------------------------- | -------------------------------------------------- | --------------------------------------------------------- |
| Telemetry and crash reports   | OTLP export and Sentry when configured             | Removed. Logs stay in the local log file.                 |
| Updates                       | Checks opencode.ai and updates itself              | Never. You roll out new versions yourself.                |
| Model catalog                 | Downloaded from models.opencode.ai                 | The copy built into the program, or your own mirror.      |
| OpenCode Zen / Go / free tier | Built in, works signed out                         | Not included.                                             |
| Web search                    | Works without a key, so searches leave the network | Off. Opt-in web mode searches through your own SearXNG.   |
| Outbound connections          | Anywhere                                           | Only this machine, private addresses and hosts you allow. |

The network guard covers the RockyCode program itself. Commands the agent runs in the shell (`git push`,
`npm install`, ...), language servers and MCP servers have their own network access, so for a hard guarantee also limit
outbound traffic at your firewall or proxy.

**Web mode** lets agents search the web and read sites you approve, when an answer needs current information. It is
off by default. Turn it on with `"web": { "enabled": true, "searxng": "http://<your-searxng>:8080" }` in your config,
and list the sites agents may read in `web-allow.txt` beside `egress-allow.txt`. Searches go only to a SearXNG instance
you host, never to a search API or an outside AI service. See [Web mode](docs/guide/web-mode.md).

To enforce settings for everyone on a machine (only `company-*` providers, no web fetch, no plugins or MCP servers
unless approved), copy `deploy/private/managed-rockycode.json` into the system config folder (`/etc/rockycode`,
`C:\ProgramData\rockycode`). The [policy page](docs/admin/policy.md) explains it.

Your settings live in `~/.config/rockycode` (`rockycode.json`), projects use `rockycode.json` and `.rockycode/`, and
environment variables start with `ROCKYCODE_`. RockyCode still reads the old OpenCode names (`~/.config/opencode`,
`opencode.json`, `.opencode/`, `OPENCODE_*`), so existing setups keep working. See
[Configuration](docs/reference/config.md).

## Docs site

`docs/` is a [VitePress](https://vitepress.dev) site with the user and administrator guides. It builds on its own:

```bash
cd docs
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in docs/.vitepress/dist
```

## Build from source

You need Bun 1.4.4.

```bash
bun install
OPENCODE_CHANNEL=private OPENCODE_VERSION=2.6.1-private.1 \
  bun run --cwd packages/cli build --single --skip-web-ui
./packages/cli/dist/cli-*/bin/rockycode --version
```

## Releases

`.github/workflows/private-release.yml` builds the Windows MSI, exe and zip, the Ubuntu `.deb` and tarball, and the
VS Code extension, and publishes them as a GitHub Release. Start it by pushing a tag:

```bash
git tag v2.6.1-private.1
git push origin v2.6.1-private.1
```

OpenCode's own CI and release workflows are kept, unused, in `.github/workflows-upstream/`.

## Keeping up with OpenCode

RockyCode follows OpenCode's `dev` branch. Upstream changes are merged in, and the RockyCode changes (the network guard,
the removed telemetry and services, model setup, the rename and the packaging) are carried on top. After each merge,
search the new code for outside hosts as the guide describes.

## Credits and license

RockyCode is built on [OpenCode](https://github.com/anomalyco/opencode) by the OpenCode team and its contributors, and
almost all of the code here is theirs. It is released under the same [MIT license](LICENSE). RockyCode is not
affiliated with or endorsed by the OpenCode project; for the original, visit [opencode.ai](https://opencode.ai).
