# Building and releasing

## Build from source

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
