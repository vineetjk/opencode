# Installation

Download the files from the repository's **Releases** page. Each release has the program for Windows and Linux, and
the VS Code extension.

## Windows

| File                                           | When to use it                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| `rockycode-<version>-windows-x64.msi`          | Most computers. Double-click to install.                         |
| `rockycode-<version>-windows-x64-baseline.msi` | Older CPUs without AVX2.                                         |
| `rockycode-<version>-windows-arm64.zip`        | ARM laptops.                                                     |
| `rockycode-<version>-windows-x64.zip`          | The program, config templates and `install.ps1`, without an MSI. |

The MSI installs for your user only, so it needs no administrator rights. It puts RockyCode in
`%LOCALAPPDATA%\Programs\rockycode`, adds it to your `PATH`, replaces older versions (including ones named OpenCode),
and shows up in **Installed apps** for removal.

::: tip SmartScreen
The installer isn't code-signed unless your company signs it, so Windows may ask for confirmation. Choose
**More info** > **Run anyway**.
:::

Without the MSI, unzip `rockycode-<version>-windows-x64.zip` and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

## Ubuntu and Debian

```bash
sudo apt install ./rockycode_<version>_amd64.deb
```

This installs `/usr/bin/rockycode` and the config templates in `/usr/share/rockycode/config-templates`. In the file
name the version's first `-` becomes `+` (`2.6.1+private.1`), because Debian versions require it.

For other distributions, `rockycode-<version>-linux-x64.tar.gz` holds the program on its own.

To remove it, run `sudo apt remove rockycode`. Your settings and chats stay in your home folder.

## Check it

Open a new terminal and run:

```bash
rockycode --version
```

Then [set it up](/guide/setup) with your model endpoints.

## VS Code

Install the program first, then the extension. See [VS Code extension](/guide/vscode).
