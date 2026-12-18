# RockyCode Setup

The first-run wizard and settings window for RockyCode, written in Rust with [egui](https://github.com/emilk/egui).
It ships with RockyCode: the Windows MSI and `install.ps1` add it to the Start menu, and the .deb installs
`/usr/bin/rockycode-setup` with an app menu entry. What it does is described in
[`deploy/private/README.md`](../../deploy/private/README.md#rockycode-setup-settings-window).

## Where things are

| File              | What it holds                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `src/paths.rs`    | Every folder, file name and environment variable the app uses, in one place                |
| `src/config.rs`   | Reads and edits the JSONC config file, keeping comments and key order; writes atomically   |
| `src/endpoints.rs`| Model endpoints (`company-<name>` providers): checking `/models` and the key header        |
| `src/egress.rs`   | The network guard's allow lists (`egress-allow.txt`), matching the rules in `packages/util` |
| `src/cli.rs`      | Calls `rockycode setup --key/--remove-key/--list` to store keys and read the model list    |
| `src/app.rs`      | App state: pages, forms, permissions, saving                                               |
| `src/ui.rs`       | The screens                                                                                |

API keys never touch this app's files: they go to `rockycode setup --key <provider>` on standard input, and RockyCode
keeps them in its own credential store.

## Build and test

Rust 1.95 or newer.

```bash
cargo test
cargo build --release
# Windows .exe from Linux (needs the gcc-mingw-w64-x86-64 package)
rustup target add x86_64-pc-windows-gnu
cargo build --release --target x86_64-pc-windows-gnu
```

`--wizard` opens the wizard even when RockyCode is already set up.
