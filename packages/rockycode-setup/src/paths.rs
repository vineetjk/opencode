//! Every name and location RockyCode Setup reads or writes, in one place.
//!
//! The names follow the RockyCode rename (`~/.config/rockycode`, `rockycode.jsonc`, `ROCKYCODE_*`). The OpenCode names
//! from before it are still found, picked by the same rules RockyCode itself uses, so this app always edits the file
//! RockyCode reads. The rest of the app only asks this module.

use std::env;
use std::path::{Path, PathBuf};

/// The product name shown in every window, label and message.
pub const PRODUCT: &str = "RockyCode";

/// The command-line program this app configures.
pub const CLI: &str = "rockycode";

/// The folder name under the config, data and system directories.
pub const APP_DIR: &str = "rockycode";

/// The folder name RockyCode used before the rename. An existing one keeps being used until a `rockycode` one exists.
pub const LEGACY_APP_DIR: &str = "opencode";

/// Config file names, in the order RockyCode reads them: the last one that exists wins, and the last is created when
/// none exists.
pub const CONFIG_FILES: &[&str] = &[
    "opencode.json",
    "opencode.jsonc",
    "rockycode.json",
    "rockycode.jsonc",
];

/// The network allowlist file, in the user and system config folders.
pub const ALLOW_FILE: &str = "egress-allow.txt";

/// Environment variables that move the user config folder; the first that is set wins.
pub const ENV_CONFIG_DIR: &[&str] = &["ROCKYCODE_CONFIG_DIR", "OPENCODE_CONFIG_DIR"];

/// Environment variables with extra allowed hosts, comma-separated; the first that is set wins.
pub const ENV_EGRESS_ALLOW: &[&str] = &["ROCKYCODE_EGRESS_ALLOW", "OPENCODE_EGRESS_ALLOW"];

/// Provider IDs this app manages start with this; the company policy only allows these.
pub const PROVIDER_PREFIX: &str = "company-";

/// The package every endpoint uses: any server with an OpenAI-style `/v1` API.
pub const COMPATIBLE_PACKAGE: &str = "@opencode/ai/providers/openai-compatible";

/// The company policy file in the system folder, then its name before the rename.
pub const MANAGED_FILES: &[&str] = &["rockycode.json", "opencode.json"];

/// The policy template the installer ships, then its name before the rename.
pub const POLICY_TEMPLATES: &[&str] = &["managed-rockycode.json", "managed-opencode.json"];

/// The first of `names` that is set and not empty.
pub fn env_first(names: &[&str]) -> Option<String> {
    names
        .iter()
        .filter_map(|name| env::var(name).ok())
        .find(|v| !v.trim().is_empty())
}

/// RockyCode's folder rule: the `rockycode` folder if it exists, else an existing `opencode` one, else `rockycode`.
fn pick(root: &Path) -> PathBuf {
    let new = root.join(APP_DIR);
    let old = root.join(LEGACY_APP_DIR);
    if !new.is_dir() && old.is_dir() {
        old
    } else {
        new
    }
}

/// The user config folder: `$ROCKYCODE_CONFIG_DIR` (or `$OPENCODE_CONFIG_DIR`), else under `$XDG_CONFIG_HOME` or
/// `~/.config` by the folder rule (on every platform, Windows included, as RockyCode does).
pub fn config_dir() -> PathBuf {
    if let Some(dir) = env_first(ENV_CONFIG_DIR) {
        return PathBuf::from(dir);
    }
    pick(&config_root())
}

fn config_root() -> PathBuf {
    if let Some(dir) = env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(dir);
    }
    home().join(".config")
}

fn data_root() -> PathBuf {
    if let Some(dir) = env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(dir);
    }
    home().join(".local").join("share")
}

/// A path as shown on screen: under the home folder it starts with `~` (not on Windows, where that isn't used).
pub fn show(path: &Path) -> String {
    if !cfg!(windows)
        && let Ok(rest) = path.strip_prefix(home())
    {
        return Path::new("~").join(rest).display().to_string();
    }
    path.display().to_string()
}

pub fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

/// RockyCode's data folder (chats, saved credentials, logs).
pub fn data_dir() -> PathBuf {
    pick(&data_root())
}

/// The user's global config file: the one RockyCode reads last, else a new `rockycode.jsonc`.
pub fn config_file() -> PathBuf {
    let dir = config_dir();
    CONFIG_FILES
        .iter()
        .rev()
        .map(|name| dir.join(name))
        .find(|path| path.is_file())
        .unwrap_or_else(|| dir.join(CONFIG_FILES[CONFIG_FILES.len() - 1]))
}

/// The user's network allowlist, which this app edits.
pub fn user_allow_file() -> PathBuf {
    config_dir().join(ALLOW_FILE)
}

/// The machine-wide folder an administrator controls, beside the company policy.
pub fn system_dir() -> PathBuf {
    system_dirs()[0].clone()
}

/// The system folder and its name before the rename; RockyCode reads both.
pub fn system_dirs() -> Vec<PathBuf> {
    let base = if cfg!(windows) {
        env::var_os("ProgramData")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"))
    } else if cfg!(target_os = "macos") {
        PathBuf::from("/Library/Application Support")
    } else {
        PathBuf::from("/etc")
    };
    vec![base.join(APP_DIR), base.join(LEGACY_APP_DIR)]
}

/// The administrator's allowlists, shown read-only.
pub fn system_allow_files() -> Vec<PathBuf> {
    system_dirs()
        .into_iter()
        .map(|dir| dir.join(ALLOW_FILE))
        .collect()
}

/// The company policy file (managed config), shown read-only: the installed one, else where it belongs.
pub fn managed_config_file() -> PathBuf {
    system_dirs()
        .into_iter()
        .zip(MANAGED_FILES)
        .map(|(dir, name)| dir.join(name))
        .find(|path| path.is_file())
        .unwrap_or_else(|| system_dir().join(MANAGED_FILES[0]))
}

/// Where the installer put the policy template, if it did.
pub fn policy_template() -> Option<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(exe) = env::current_exe()
        && let Some(dir) = exe.parent()
    {
        dirs.push(dir.join("config-templates"));
        dirs.push(dir.to_path_buf());
    }
    dirs.push(PathBuf::from("/usr/share/rockycode/config-templates"));
    dirs.iter()
        .flat_map(|dir| POLICY_TEMPLATES.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
}

/// The `rockycode` program: beside this app first (the Windows installer and the .deb put them together), then on
/// `PATH`.
pub fn cli_program() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        format!("{CLI}.exe")
    } else {
        CLI.to_string()
    };
    if let Ok(exe) = env::current_exe()
        && let Some(dir) = exe.parent()
    {
        let beside = dir.join(&name);
        if beside.is_file() {
            return Some(beside);
        }
    }
    let path = env::var_os("PATH")?;
    env::split_paths(&path)
        .map(|dir| dir.join(&name))
        .find(|candidate| candidate.is_file())
}
