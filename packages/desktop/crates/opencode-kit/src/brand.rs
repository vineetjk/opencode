//! RockyCode, this private build's name, and the folder rule its CLI follows
//! (`packages/util/src/brand.ts`): the app keeps upstream's internal names and reads the folders
//! the `rockycode` command writes.

use std::path::{Path, PathBuf};

/// The product name people see.
pub const NAME: &str = "RockyCode";
/// Stem of the config, data, state and cache folders the `rockycode` command uses.
pub const FOLDER: &str = "rockycode";
/// Upstream's stem, still read while only the old folder exists.
pub const LEGACY: &str = "opencode";

/// `<base>/rockycode`, or `<base>/opencode` while only that one exists (`Brand.pick`).
pub fn folder_in(base: &Path) -> PathBuf {
    let current = base.join(FOLDER);
    let old = base.join(LEGACY);
    if current.exists() || !old.exists() { current } else { old }
}
