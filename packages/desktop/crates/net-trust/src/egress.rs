//! RockyCode's outbound network guard for the desktop app: the same rule the CLI applies
//! (`packages/util/src/egress.ts`). Every connection a ureq agent opens must go to the machine
//! itself, a private network address, an internal-only DNS suffix, or a host listed in
//! `ROCKYCODE_EGRESS_ALLOW` (read as `OPENCODE_EGRESS_ALLOW` too) or in an `egress-allow.txt`
//! (the user's config folder, which RockyCode Setup writes, and the system config folders).
//! Anything else fails before a byte is sent.
//!
//! Hosts are matched by name or IP literal, never by DNS resolution. The files are read again
//! when a connection would be blocked, so a host added while the app runs works without a restart.

use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// DNS names that cannot resolve on the public internet (RFC 6761, RFC 6762, RFC 8375, `.internal`).
const INTERNAL_SUFFIXES: &[&str] = &[".localhost", ".local", ".internal", ".lan", ".home.arpa"];

/// The error a blocked connection fails with.
#[derive(Debug)]
pub struct Blocked(pub String);

impl std::fmt::Display for Blocked {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Blocked outbound connection to {}: this build only reaches private networks. To allow it, add the host in RockyCode Setup (Network), or to {}.",
            self.0,
            user_file().map_or_else(|| "egress-allow.txt".to_owned(), |p| p.display().to_string())
        )
    }
}

impl std::error::Error for Blocked {}

/// Checks `host`; `Err` carries the message to show.
pub fn check(host: &str) -> Result<(), Blocked> {
    if allowed(host) { Ok(()) } else { Err(Blocked(normalize(host))) }
}

/// A ureq middleware that refuses a request to a blocked host before it is sent. The
/// connector checks every connection (each redirect too) again.
pub fn middleware(
    req: ureq::http::Request<ureq::SendBody>,
    next: ureq::middleware::MiddlewareNext,
) -> Result<ureq::http::Response<ureq::Body>, ureq::Error> {
    check(req.uri().host().unwrap_or("")).map_err(|e| ureq::Error::Other(Box::new(e)))?;
    next.handle(req)
}

/// Whether a connection to `host` may be opened.
pub fn allowed(host: &str) -> bool {
    let name = normalize(host);
    if always_allowed(&name) {
        return true;
    }
    if name.parse::<Ipv4Addr>().is_ok() || name.parse::<Ipv6Addr>().is_ok() {
        return false;
    }
    let lists = LISTS.lock();
    let mut lists = match lists {
        Ok(l) => l,
        Err(poisoned) => poisoned.into_inner(),
    };
    if lists.as_ref().is_some_and(|l| l.permits(&name)) {
        return true;
    }
    let next = Lists::load();
    let permits = next.permits(&name);
    *lists = Some(next);
    permits
}

static LISTS: Mutex<Option<Lists>> = Mutex::new(None);

struct Lists {
    patterns: Vec<String>,
}

impl Lists {
    fn load() -> Lists {
        let mut patterns = environment();
        for file in &files() {
            patterns.extend(read_file(file));
        }
        Lists { patterns }
    }

    fn permits(&self, name: &str) -> bool {
        self.patterns.iter().any(|p| matches(name, p))
    }
}

fn always_allowed(name: &str) -> bool {
    if name.is_empty() || name == "localhost" {
        return true;
    }
    if INTERNAL_SUFFIXES.iter().any(|s| name.ends_with(s)) {
        return true;
    }
    if let Ok(v4) = name.parse::<Ipv4Addr>() {
        return private_v4(v4);
    }
    if let Ok(v6) = name.parse::<Ipv6Addr>() {
        return private_v6(v6);
    }
    false
}

fn private_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 10
        || a == 127
        || a == 0
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 169 && b == 254)
        // Carrier-grade NAT space, which VPNs use for private hosts.
        || (a == 100 && (64..=127).contains(&b))
}

fn private_v6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() {
        return true;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return private_v4(v4);
    }
    let head = ip.segments()[0];
    // fc00::/7 unique local, fe80::/10 link-local.
    (head & 0xfe00) == 0xfc00 || (head & 0xffc0) == 0xfe80
}

fn normalize(host: &str) -> String {
    let h = host.trim().to_ascii_lowercase();
    let h = h.strip_prefix('[').and_then(|r| r.strip_suffix(']')).map(str::to_owned).unwrap_or(h);
    h.strip_suffix('.').map(str::to_owned).unwrap_or(h)
}

fn matches(host: &str, pattern: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    if let Some(rest) = pattern.strip_prefix("*.") {
        return host == rest || host.strip_suffix(rest).is_some_and(|head| head.ends_with('.'));
    }
    host == pattern
}

fn patterns(value: &str) -> impl Iterator<Item = String> + '_ {
    value.split(',').map(normalize).filter(|p| !p.is_empty())
}

#[allow(clippy::disallowed_methods)]
fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

fn environment() -> Vec<String> {
    var("ROCKYCODE_EGRESS_ALLOW").or_else(|| var("OPENCODE_EGRESS_ALLOW")).map_or_else(Vec::new, |v| patterns(&v).collect())
}

fn read_file(file: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(file) else { return Vec::new() };
    text.lines().flat_map(|line| patterns(line.split('#').next().unwrap_or("")).collect::<Vec<_>>()).collect()
}

/// The new folder, or the old one while only the old one exists (`Brand.pick`).
fn pick(current: PathBuf, old: PathBuf) -> PathBuf {
    if current.exists() || !old.exists() { current } else { old }
}

fn home() -> Option<PathBuf> {
    var("HOME").or_else(|| var("USERPROFILE")).map(PathBuf::from)
}

/// The user's `egress-allow.txt`, in the folder RockyCode reads its config from.
pub fn user_file() -> Option<PathBuf> {
    let dir = match var("ROCKYCODE_CONFIG_DIR").or_else(|| var("OPENCODE_CONFIG_DIR")) {
        Some(d) => PathBuf::from(d),
        None => {
            let base = var("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| home().map(|h| h.join(".config")))?;
            pick(base.join("rockycode"), base.join("opencode"))
        }
    };
    Some(dir.join("egress-allow.txt"))
}

fn system_dirs() -> [PathBuf; 2] {
    let at = |stem: &str| -> PathBuf {
        if cfg!(target_os = "macos") {
            Path::new("/Library/Application Support").join(stem)
        } else if cfg!(windows) {
            PathBuf::from(var("ProgramData").unwrap_or_else(|| "C:\\ProgramData".to_owned())).join(stem)
        } else {
            Path::new("/etc").join(stem)
        }
    };
    [at("opencode"), at("rockycode")]
}

fn files() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = system_dirs().into_iter().map(|d| d.join("egress-allow.txt")).collect();
    out.extend(user_file());
    out
}
