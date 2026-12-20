//! The network guard's rules, the same as `packages/util/src/egress.ts`: private addresses, internal DNS names and
//! allowlisted hosts are reachable, nothing else. This app follows them too, so checking an endpoint never reaches a
//! host RockyCode itself would refuse.

use std::fs;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::Path;

use crate::paths;

const INTERNAL_SUFFIXES: &[&str] = &[".localhost", ".local", ".internal", ".lan", ".home.arpa"];

pub fn normalize(host: &str) -> String {
    let lower = host.trim().to_lowercase();
    let unbracketed = lower
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(&lower);
    unbracketed.trim_end_matches('.').to_string()
}

/// Patterns from text: comma-separated or one per line, `#` starts a comment.
pub fn parse(text: &str) -> Vec<String> {
    text.lines()
        .map(|line| line.split('#').next().unwrap_or(""))
        .flat_map(|line| line.split(','))
        .map(normalize)
        .filter(|item| !item.is_empty())
        .collect()
}

pub fn read_file(path: &Path) -> Vec<String> {
    fs::read_to_string(path)
        .map(|text| parse(&text))
        .unwrap_or_default()
}

pub fn env_patterns() -> Vec<String> {
    paths::env_first(paths::ENV_EGRESS_ALLOW)
        .map(|value| parse(&value))
        .unwrap_or_default()
}

/// The administrator's patterns, from every system folder RockyCode reads.
pub fn system_patterns() -> Vec<String> {
    paths::system_allow_files()
        .iter()
        .flat_map(|path| read_file(path))
        .collect()
}

/// Every pattern RockyCode allows right now, besides private addresses.
pub fn all_patterns(user: &[String]) -> Vec<String> {
    let mut all = env_patterns();
    all.extend(system_patterns());
    all.extend(user.iter().map(|p| normalize(p)));
    all
}

/// Whether a pattern is something the guard can use: a host name, `*.domain` or `*`. IP addresses are left out, because
/// the guard never checks them against the list: private ones are always allowed and public ones always blocked.
pub fn valid_pattern(pattern: &str) -> bool {
    let p = normalize(pattern);
    if p.is_empty() || p.contains('/') || p.contains(' ') || p.contains(':') || is_ip(&p) {
        return false;
    }
    if p == "*" {
        return true;
    }
    let name = p.strip_prefix("*.").unwrap_or(&p);
    !name.is_empty() && !name.contains('*')
}

pub fn allowed(host: &str, allow: &[String]) -> bool {
    let name = normalize(host);
    if name.is_empty() || name == "localhost" {
        return true;
    }
    if INTERNAL_SUFFIXES
        .iter()
        .any(|suffix| name.ends_with(suffix))
    {
        return true;
    }
    match name.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => private_v4(v4),
        Ok(IpAddr::V6(v6)) => private_v6(v6),
        Err(_) => allow.iter().any(|pattern| matches(&name, pattern)),
    }
}

/// Whether a host is written as an IP address rather than a name.
pub fn is_ip(host: &str) -> bool {
    normalize(host).parse::<IpAddr>().is_ok()
}

fn matches(host: &str, pattern: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    if let Some(domain) = pattern.strip_prefix("*.") {
        return host == domain || host.ends_with(&format!(".{domain}"));
    }
    host == pattern
}

fn private_v4(address: Ipv4Addr) -> bool {
    let [a, b, ..] = address.octets();
    a == 10
        || a == 127
        || a == 0
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 169 && b == 254)
        || (a == 100 && (64..=127).contains(&b))
}

fn private_v6(address: Ipv6Addr) -> bool {
    if address.is_loopback() || address.is_unspecified() {
        return true;
    }
    if let Some(v4) = address.to_ipv4_mapped() {
        return private_v4(v4);
    }
    let head = address.segments()[0];
    (head & 0xfe00) == 0xfc00 || (head & 0xffc0) == 0xfe80
}

/// Writes the user's allowlist, keeping a short header so people who open the file know what it is.
pub fn write_user_file(patterns: &[String]) -> std::io::Result<()> {
    let path = paths::user_allow_file();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut text = String::from(
        "# Hosts RockyCode may connect to besides private addresses. One per line; *.example.com covers subdomains.\n",
    );
    for pattern in patterns {
        text.push_str(&normalize(pattern));
        text.push('\n');
    }
    fs::write(path, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses_are_allowed() {
        for host in [
            "10.0.0.21",
            "127.0.0.1",
            "172.16.4.1",
            "192.168.1.9",
            "100.64.0.1",
            "::1",
            "fd00::1",
            "llm.lan",
        ] {
            assert!(allowed(host, &[]), "{host}");
        }
    }

    #[test]
    fn public_hosts_need_the_list() {
        assert!(!allowed("api.openai.com", &[]));
        assert!(!allowed("8.8.8.8", &[]));
        let list = vec![
            "*.ai.example.corp".to_string(),
            "llm.example.corp".to_string(),
        ];
        assert!(allowed("llm.example.corp", &list));
        assert!(allowed("gpu1.ai.example.corp", &list));
        assert!(allowed("ai.example.corp", &list));
        assert!(!allowed("badai.example.corp", &list));
    }

    #[test]
    fn parses_comments_and_commas() {
        assert_eq!(
            parse("a.com, B.com # x\n# whole line\n\n c.com."),
            vec!["a.com", "b.com", "c.com"]
        );
    }

    #[test]
    fn validates_patterns() {
        assert!(valid_pattern("llm.example.corp"));
        assert!(valid_pattern("*.example.corp"));
        assert!(!valid_pattern("http://x.com/v1"));
        assert!(!valid_pattern("a*b.com"));
    }
}
