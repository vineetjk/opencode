//! RockyCode: opens RockyCode Setup, the settings window the installers put beside this app
//! (`rockycode-setup`), where endpoints, models, the network allowlist, web mode and permission
//! rules are kept. The app and the `rockycode` command read that same config, so there is no
//! second settings store here.

use crate::App;

#[cfg(not(target_arch = "wasm32"))]
fn setup_binary() -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "rockycode-setup.exe" } else { "rockycode-setup" };
    let beside = std::env::current_exe().ok()?.parent()?.join(name);
    if beside.is_file() {
        return Some(beside);
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|dir| dir.join(name)).find(|p| p.is_file())
}

impl App {
    /// Help › RockyCode Setup…: starts the settings window on its own, or says where to find it.
    pub(crate) fn open_rockycode_setup(&mut self) {
        #[cfg(not(target_arch = "wasm32"))]
        {
            let started = setup_binary().map(|bin| {
                std::process::Command::new(bin)
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .spawn()
            });
            match started {
                Some(Ok(_)) => {}
                Some(Err(err)) => crate::status_toast::fail(
                    self,
                    opencode_i18n::t!("rune.rockycodeSetup.failed.title"),
                    err.to_string(),
                ),
                None => crate::status_toast::fail(
                    self,
                    opencode_i18n::t!("rune.rockycodeSetup.failed.title"),
                    opencode_i18n::t!("rune.rockycodeSetup.missing"),
                ),
            }
        }
    }
}
