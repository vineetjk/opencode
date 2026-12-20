//! Talks to the `rockycode` program for what lives in its credential store. API keys go to it on standard input,
//! never on the command line, and are never written to a file or log by this app.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::paths;

/// How a provider gets its key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeySource {
    /// Saved in RockyCode's credential store.
    Stored,
    /// Read from an environment variable listed in the provider's `env`.
    Environment,
}

/// A model as RockyCode itself sees it, after discovery.
#[derive(Clone, Debug)]
pub struct LoadedModel {
    pub provider: String,
    pub id: String,
    pub name: String,
    pub context: Option<u64>,
    pub image: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Listing {
    pub models: Vec<LoadedModel>,
    pub keys: HashMap<String, KeySource>,
}

pub struct Cli {
    program: PathBuf,
}

impl Cli {
    pub fn find() -> Option<Self> {
        paths::cli_program().map(|program| Self { program })
    }

    pub fn program(&self) -> &PathBuf {
        &self.program
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut command = Command::new(&self.program);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW: no console window flashes up from this windowed app.
            command.creation_flags(0x0800_0000);
        }
        command
    }

    /// The models RockyCode can use now, and where each provider's key comes from. No secret is in the answer.
    pub fn list(&self) -> Result<Listing, String> {
        let output = run(self.command(&["setup", "--list"]), None)?;
        let line = output
            .lines()
            .rev()
            .find(|line| line.trim_start().starts_with('{'))
            .unwrap_or("");
        let value: Value = serde_json::from_str(line).map_err(|_| {
            format!(
                "{} setup --list gave an answer this app could not read.",
                paths::CLI
            )
        })?;
        let models = value
            .get("models")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|m| {
                Some(LoadedModel {
                    provider: m.get("providerID")?.as_str()?.to_string(),
                    id: m.get("id")?.as_str()?.to_string(),
                    name: m
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    context: m.get("context").and_then(Value::as_u64),
                    image: m.get("image").and_then(Value::as_bool).unwrap_or(false),
                })
            })
            .collect();
        let keys = value
            .get("keys")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .map(|(id, source)| {
                let source = if source.as_str() == Some("stored") {
                    KeySource::Stored
                } else {
                    KeySource::Environment
                };
                (id.clone(), source)
            })
            .collect();
        Ok(Listing { models, keys })
    }

    /// Saves a provider's key, replacing the one saved before. The provider must already be in the saved config.
    pub fn set_key(&self, id: &str, key: &str) -> Result<(), String> {
        let mut command = self.command(&["setup", "--key", id]);
        command.stdin(Stdio::piped());
        run(command, Some(key)).map(|_| ())
    }

    pub fn remove_key(&self, id: &str) -> Result<(), String> {
        run(self.command(&["setup", "--remove-key", id]), None).map(|_| ())
    }

    /// Asks the running RockyCode service to read the config again.
    pub fn reload(&self) -> Result<(), String> {
        run(self.command(&["reload"]), None).map(|_| ())
    }
}

fn run(mut command: Command, input: Option<&str>) -> Result<String, String> {
    let mut child = command
        .spawn()
        .map_err(|err| format!("Could not start {}: {err}", paths::CLI))?;
    if let Some(input) = input
        && let Some(mut stdin) = child.stdin.take()
    {
        stdin
            .write_all(input.as_bytes())
            .map_err(|err| format!("Could not pass the key: {err}"))?;
        stdin.write_all(b"\n").ok();
        // Dropping stdin closes it, so the program sees the end of the key.
    }
    let status = wait(&mut child, Duration::from_secs(120))?;
    let mut stdout = String::new();
    let mut stderr = String::new();
    if let Some(mut out) = child.stdout.take() {
        out.read_to_string(&mut stdout).ok();
    }
    if let Some(mut err) = child.stderr.take() {
        err.read_to_string(&mut stderr).ok();
    }
    if status {
        Ok(stdout)
    } else {
        let message = stderr
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("it failed")
            .trim();
        Err(format!("{} said: {message}", paths::CLI))
    }
}

fn wait(child: &mut Child, limit: Duration) -> Result<bool, String> {
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait().map_err(|err| err.to_string())? {
            return Ok(status.success());
        }
        if start.elapsed() > limit {
            child.kill().ok();
            return Err(format!(
                "{} did not finish within {} seconds.",
                paths::CLI,
                limit.as_secs()
            ));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}
