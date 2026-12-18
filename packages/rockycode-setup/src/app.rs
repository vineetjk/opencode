//! The app's state, and the work it does off the UI thread: checking endpoints, asking RockyCode for its models
//! and saving.

use eframe::egui;
use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender, channel};

use serde_json::{Value, json};

use crate::cli::{Cli, KeySource, Listing, LoadedModel};
use crate::config::{ConfigDoc, write_atomic};
use crate::egress;
use crate::endpoints::{self, Endpoint, Probe};
use crate::paths;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Page {
    Welcome,
    Endpoints,
    Models,
    Network,
    Permissions,
    General,
    Policy,
    Advanced,
    Finish,
}

impl Page {
    pub fn title(self) -> &'static str {
        match self {
            Page::Welcome => "Welcome",
            Page::Endpoints => "Model endpoints",
            Page::Models => "Models",
            Page::Network => "Network",
            Page::Permissions => "Permissions",
            Page::General => "General",
            Page::Policy => "Company policy",
            Page::Advanced => "Advanced",
            Page::Finish => "Finish",
        }
    }
}

pub const WIZARD: &[Page] = &[
    Page::Welcome,
    Page::Endpoints,
    Page::Models,
    Page::Network,
    Page::Permissions,
    Page::Finish,
];
pub const SETTINGS: &[Page] = &[
    Page::Endpoints,
    Page::Models,
    Page::Network,
    Page::Permissions,
    Page::General,
    Page::Policy,
    Page::Advanced,
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Wizard,
    Settings,
}

/// A key change waiting for Save. The key itself lives only in memory until RockyCode has it.
#[derive(Clone)]
pub enum KeyEdit {
    Set(String),
    Remove,
}

pub enum ProbeState {
    Running,
    Done(Probe),
    Failed(String),
}

/// The add or edit form for one endpoint.
#[derive(Default)]
pub struct EndpointForm {
    /// The endpoint being edited; `None` adds a new one.
    pub editing: Option<String>,
    pub name: String,
    pub url: String,
    pub key: String,
    pub show_key: bool,
    pub header: Option<String>,
    pub error: Option<String>,
    /// The details the last check ran with, so a changed field asks for a new check.
    pub checked: Option<(String, String)>,
}

impl EndpointForm {
    pub fn probe_id(&self) -> String {
        format!("form:{}", self.editing.as_deref().unwrap_or(""))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    pub action: String,
    pub resource: String,
    pub effect: String,
}

/// The actions the Permissions page offers a simple choice for, with what they cover.
pub const ACTIONS: &[(&str, &str)] = &[
    ("read", "Read files"),
    ("edit", "Edit and create files"),
    ("shell", "Run shell commands"),
    ("webfetch", "Fetch web pages"),
    ("subagent", "Start subagents"),
    ("skill", "Load skills"),
];

pub enum SaveState {
    Idle,
    Running(String),
    Done(Vec<String>),
}

pub enum Msg {
    Probe(String, Result<Probe, String>),
    Listing(Result<Listing, String>),
    Saved {
        config_text: Option<String>,
        allow: Option<Vec<String>>,
        errors: Vec<String>,
        listing: Option<Listing>,
    },
}

pub struct App {
    pub mode: Mode,
    pub page: Page,
    pub doc: ConfigDoc,
    pub allow: Vec<String>,
    pub allow_saved: Vec<String>,
    pub allow_input: String,
    pub allow_error: Option<String>,
    pub keys: HashMap<String, KeyEdit>,
    pub listing: Option<Listing>,
    pub listing_error: Option<String>,
    pub listing_running: bool,
    pub probes: HashMap<String, ProbeState>,
    pub form: Option<EndpointForm>,
    pub confirm_remove: Option<String>,
    pub rules: Vec<Rule>,
    pub raw: String,
    pub raw_error: Option<String>,
    pub save: SaveState,
    pub cli: Option<Cli>,
    pub demo: bool,
    pub ctx: egui::Context,
    tx: Sender<Msg>,
    rx: Receiver<Msg>,
}

impl App {
    pub fn new(ctx: egui::Context, force_wizard: bool, demo: bool) -> Self {
        let doc = ConfigDoc::load(paths::config_file());
        let allow = egress::read_file(&paths::user_allow_file());
        let (tx, rx) = channel();
        let first_run = endpoints::list(&doc).is_empty();
        let mode = if force_wizard || first_run {
            Mode::Wizard
        } else {
            Mode::Settings
        };
        let mut app = Self {
            mode,
            page: if mode == Mode::Wizard {
                Page::Welcome
            } else {
                Page::Endpoints
            },
            raw: doc.text(),
            raw_error: None,
            rules: Vec::new(),
            doc,
            allow_saved: allow.clone(),
            allow,
            allow_input: String::new(),
            allow_error: None,
            keys: HashMap::new(),
            listing: None,
            listing_error: None,
            listing_running: false,
            probes: HashMap::new(),
            form: None,
            confirm_remove: None,
            save: SaveState::Idle,
            cli: if demo { None } else { Cli::find() },
            demo,
            ctx,
            tx,
            rx,
        };
        app.rules = app.read_rules();
        if !demo {
            app.refresh_listing();
        }
        app
    }

    pub fn endpoints(&self) -> Vec<Endpoint> {
        endpoints::list(&self.doc)
    }

    pub fn dirty(&self) -> bool {
        self.doc.dirty() || self.allow != self.allow_saved || !self.keys.is_empty()
    }

    pub fn busy(&self) -> bool {
        matches!(self.save, SaveState::Running(_))
    }

    /// Takes in what the background work sent back.
    pub fn poll(&mut self) {
        while let Ok(msg) = self.rx.try_recv() {
            match msg {
                Msg::Probe(id, result) => {
                    let state = match result {
                        Ok(probe) => ProbeState::Done(probe),
                        Err(error) => ProbeState::Failed(error),
                    };
                    self.probes.insert(id, state);
                }
                Msg::Listing(result) => {
                    self.listing_running = false;
                    match result {
                        Ok(listing) => {
                            self.listing = Some(listing);
                            self.listing_error = None;
                        }
                        Err(error) => self.listing_error = Some(error),
                    }
                }
                Msg::Saved {
                    config_text,
                    allow,
                    errors,
                    listing,
                } => {
                    if let Some(text) = config_text {
                        self.doc = ConfigDoc::from_text(self.doc.path.clone(), text);
                        self.raw = self.doc.text();
                    }
                    if let Some(allow) = allow {
                        self.allow_saved = allow;
                    }
                    if let Some(listing) = listing {
                        self.listing = Some(listing);
                        self.listing_error = None;
                    }
                    self.save = SaveState::Done(errors);
                }
            }
        }
    }

    // ---- RockyCode's own view ----

    pub fn refresh_listing(&mut self) {
        let Some(cli) = Cli::find() else {
            self.listing_error = Some(format!(
                "The {} program was not found, so saved keys can't be shown.",
                paths::CLI
            ));
            return;
        };
        if self.listing_running {
            return;
        }
        self.listing_running = true;
        let tx = self.tx.clone();
        let ctx = self.ctx.clone();
        std::thread::spawn(move || {
            tx.send(Msg::Listing(cli.list())).ok();
            ctx.request_repaint();
        });
    }

    pub fn key_source(&self, id: &str) -> Option<KeySource> {
        self.listing.as_ref().and_then(|l| l.keys.get(id).copied())
    }

    /// Every model that can be picked as a default: what RockyCode found, plus what checks in this window found.
    pub fn model_choices(&self) -> Vec<LoadedModel> {
        let endpoints = self.endpoints();
        let mut seen = BTreeSet::new();
        let mut out = Vec::new();
        if let Some(listing) = &self.listing {
            for model in &listing.models {
                if endpoints.iter().any(|e| e.id == model.provider)
                    && seen.insert(format!("{}/{}", model.provider, model.id))
                {
                    out.push(model.clone());
                }
            }
        }
        for endpoint in &endpoints {
            if let Some(ProbeState::Done(probe)) = self.probes.get(&endpoint.id) {
                for model in &probe.models {
                    if seen.insert(format!("{}/{}", endpoint.id, model.id)) {
                        out.push(LoadedModel {
                            provider: endpoint.id.clone(),
                            id: model.id.clone(),
                            name: model.id.clone(),
                            context: model.context,
                            image: model.vision || endpoints::looks_like_vision(&endpoint.id),
                        });
                    }
                }
            }
        }
        out.sort_by(|a, b| (&a.provider, &a.id).cmp(&(&b.provider, &b.id)));
        out
    }

    // ---- Endpoints ----

    pub fn start_add(&mut self) {
        self.form = Some(EndpointForm::default());
    }

    pub fn start_edit(&mut self, endpoint: &Endpoint) {
        self.form = Some(EndpointForm {
            editing: Some(endpoint.id.clone()),
            name: endpoint.name.clone(),
            url: endpoint.base_url.clone(),
            header: endpoint.header.clone(),
            ..Default::default()
        });
    }

    /// The host of a URL when the network guard would block it, so the form can offer to allow it.
    pub fn blocked_host(&self, url: &str) -> Option<String> {
        let host = endpoints::host_of(url)?;
        let allow = egress::all_patterns(&self.allow);
        if egress::allowed(&host, &allow) {
            None
        } else {
            Some(host)
        }
    }

    pub fn allow_host(&mut self, host: &str) {
        let host = egress::normalize(host);
        if !self.allow.contains(&host) {
            self.allow.push(host);
        }
    }

    /// Checks the form's endpoint: its URL, and the key if one was typed.
    pub fn check_form(&mut self) {
        let Some(form) = self.form.as_mut() else {
            return;
        };
        form.error = None;
        let Some(url) = endpoints::normalize_url(&form.url) else {
            form.error =
                Some("Enter an http:// or https:// URL, such as http://10.0.0.21:8000/v1".into());
            return;
        };
        form.url = url.clone();
        form.checked = Some((url.clone(), form.key.clone()));
        let key = if form.key.trim().is_empty() {
            None
        } else {
            Some(form.key.trim().to_string())
        };
        let header = form.header.clone();
        let id = form.probe_id();
        if self.blocked_host(&url).is_some() {
            return;
        }
        self.run_probe(id, url, key, header);
    }

    /// Checks a saved endpoint without a key; enough for servers that need none.
    pub fn check_saved(&mut self, endpoint: &Endpoint) {
        if self.blocked_host(&endpoint.base_url).is_some() {
            self.probes.insert(
                endpoint.id.clone(),
                ProbeState::Failed(
                    "Its host is blocked by the network allowlist; allow it on the Network page."
                        .into(),
                ),
            );
            return;
        }
        let key = match self.keys.get(&endpoint.id) {
            Some(KeyEdit::Set(key)) => Some(key.clone()),
            _ => None,
        };
        self.run_probe(
            endpoint.id.clone(),
            endpoint.base_url.clone(),
            key,
            endpoint.header.clone(),
        );
    }

    fn run_probe(&mut self, id: String, url: String, key: Option<String>, header: Option<String>) {
        if self.demo {
            return;
        }
        self.probes.insert(id.clone(), ProbeState::Running);
        let tx = self.tx.clone();
        let ctx = self.ctx.clone();
        std::thread::spawn(move || {
            let result = endpoints::probe(&url, key.as_deref(), header.as_deref());
            tx.send(Msg::Probe(id, result)).ok();
            ctx.request_repaint();
        });
    }

    /// Puts the form's endpoint into the config (still unsaved) and keeps its key for Save.
    pub fn commit_form(&mut self) {
        let Some(mut form) = self.form.take() else {
            return;
        };
        let name = form.name.trim().to_string();
        let existing = self.endpoints();
        let id = form
            .editing
            .clone()
            .unwrap_or_else(|| endpoints::provider_id(&name));
        let problem = if endpoints::slug(&name).is_empty() {
            Some("Give the endpoint a name with letters or numbers.".to_string())
        } else if form.editing.is_none() && existing.iter().any(|e| e.id == id) {
            Some(format!("There is already an endpoint called {name}."))
        } else {
            match endpoints::normalize_url(&form.url) {
                None => Some(
                    "Enter an http:// or https:// URL, such as http://10.0.0.21:8000/v1".into(),
                ),
                Some(url) => {
                    form.url = url;
                    None
                }
            }
        };
        if let Some(problem) = problem {
            form.error = Some(problem);
            self.form = Some(form);
            return;
        }
        let probe_id = form.probe_id();
        let header = match self.probes.get(&probe_id) {
            Some(ProbeState::Done(probe)) if !form.key.trim().is_empty() => probe.header.clone(),
            _ => form.header.clone(),
        };
        let endpoint = Endpoint {
            id: id.clone(),
            name,
            base_url: form.url.clone(),
            header,
        };
        endpoints::save(&mut self.doc, &endpoint);
        if !form.key.trim().is_empty() {
            self.keys
                .insert(id.clone(), KeyEdit::Set(form.key.trim().to_string()));
        }
        if let Some(state) = self.probes.remove(&probe_id) {
            self.probes.insert(id.clone(), state);
        }
        // Wipe the typed key from the form's memory; the pending edit holds it until Save.
        form.key.clear();
        self.default_model_if_missing();
        self.sync_raw();
    }

    pub fn remove_endpoint(&mut self, id: &str) {
        endpoints::remove(&mut self.doc, id);
        self.probes.remove(id);
        if self.key_source(id) == Some(KeySource::Stored) {
            self.keys.insert(id.to_string(), KeyEdit::Remove);
        } else {
            self.keys.remove(id);
        }
        self.sync_raw();
    }

    /// After the first endpoint is added, picks its first model so a new session has one.
    fn default_model_if_missing(&mut self) {
        let endpoints = self.endpoints();
        let current = self.doc.get_str(&["model"]);
        if current.as_ref().is_some_and(|m| {
            endpoints
                .iter()
                .any(|e| m.starts_with(&format!("{}/", e.id)))
        }) {
            return;
        }
        if let Some(model) = self
            .model_choices()
            .into_iter()
            .find(|m| !m.image)
            .or_else(|| self.model_choices().into_iter().next())
        {
            self.doc.set(
                &["model"],
                json!(format!("{}/{}", model.provider, model.id)),
            );
        }
    }

    // ---- Permissions ----

    pub fn read_rules(&self) -> Vec<Rule> {
        self.doc
            .get(&["permissions"])
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default()
            .iter()
            .filter_map(|r| {
                Some(Rule {
                    action: r.get("action")?.as_str()?.to_string(),
                    resource: r.get("resource")?.as_str()?.to_string(),
                    effect: r.get("effect")?.as_str()?.to_string(),
                })
            })
            .collect()
    }

    /// The effect a simple choice shows: the last `*` rule for the action, since the last match wins.
    pub fn simple_effect(&self, action: &str) -> Option<String> {
        self.rules
            .iter()
            .rev()
            .find(|r| r.action == action && r.resource == "*")
            .map(|r| r.effect.clone())
    }

    /// Sets the broad rule for an action. Broad rules go first, so the specific rules after them still win.
    pub fn set_simple(&mut self, action: &str, effect: Option<&str>) {
        self.rules
            .retain(|r| !(r.action == action && r.resource == "*"));
        if let Some(effect) = effect {
            let rule = Rule {
                action: action.into(),
                resource: "*".into(),
                effect: effect.into(),
            };
            let at = self.rules.iter().take_while(|r| r.resource == "*").count();
            self.rules.insert(at, rule);
        }
        self.write_rules();
    }

    pub fn write_rules(&mut self) {
        let rules: Vec<Value> = self
            .rules
            .iter()
            .filter(|r| !r.action.trim().is_empty() && !r.resource.trim().is_empty())
            .map(|r| json!({"action": r.action.trim(), "resource": r.resource.trim(), "effect": r.effect}))
            .collect();
        if rules.is_empty() {
            self.doc.remove(&["permissions"]);
        } else {
            self.doc.set(&["permissions"], Value::Array(rules));
        }
        self.sync_raw();
    }

    // ---- Saving ----

    /// Keeps the raw editor in step with edits made on the other pages.
    pub fn sync_raw(&mut self) {
        self.raw = self.doc.text();
        self.raw_error = None;
    }

    pub fn discard(&mut self) {
        self.doc.reload();
        self.allow = self.allow_saved.clone();
        self.keys.clear();
        self.rules = self.read_rules();
        self.sync_raw();
        self.save = SaveState::Idle;
    }

    /// Saves everything: key removals first (RockyCode finds a key through its endpoint), then the files, then new
    /// keys (RockyCode needs the endpoint in the saved config to take its key), then a fresh model list.
    pub fn save_all(&mut self) {
        if self.busy() {
            return;
        }
        if let Some(error) = &self.doc.error {
            self.save = SaveState::Done(vec![format!(
                "The config file can't be saved until it's fixed: {error}"
            )]);
            return;
        }
        let config_text = self.doc.dirty().then(|| self.doc.text());
        let path: PathBuf = self.doc.path.clone();
        let allow = (self.allow != self.allow_saved).then(|| self.allow.clone());
        let keys: Vec<(String, KeyEdit)> = self.keys.drain().collect();
        let cli = Cli::find();
        let demo = self.demo;
        let tx = self.tx.clone();
        let ctx = self.ctx.clone();
        self.save = SaveState::Running("Saving...".into());
        std::thread::spawn(move || {
            let mut errors = Vec::new();
            let needs_cli = !keys.is_empty();
            if needs_cli && cli.is_none() && !demo {
                errors.push(format!(
                    "API keys were not saved: the {} program was not found. Install RockyCode, then save the keys again.",
                    paths::CLI
                ));
            }
            if let Some(cli) = cli.as_ref().filter(|_| !demo) {
                for (id, edit) in &keys {
                    if matches!(edit, KeyEdit::Remove)
                        && let Err(error) = cli.remove_key(id)
                    {
                        errors.push(format!("Removing the key of {id}: {error}"));
                    }
                }
            }
            let mut wrote_config = None;
            if let Some(text) = &config_text {
                match write_atomic(&path, text) {
                    Ok(()) => wrote_config = Some(text.clone()),
                    Err(error) => {
                        errors.push(format!("Could not write {}: {error}", path.display()))
                    }
                }
            }
            let mut wrote_allow = None;
            if let Some(allow) = &allow {
                match egress::write_user_file(allow) {
                    Ok(()) => wrote_allow = Some(allow.clone()),
                    Err(error) => errors.push(format!("Could not write the allowlist: {error}")),
                }
            }
            let mut listing = None;
            if let Some(cli) = cli.as_ref().filter(|_| !demo) {
                for (id, edit) in &keys {
                    if let KeyEdit::Set(key) = edit
                        && let Err(error) = cli.set_key(id, key)
                    {
                        errors.push(format!("Saving the key of {id}: {error}"));
                    }
                }
                if keys.is_empty() && (wrote_config.is_some() || wrote_allow.is_some()) {
                    // A running RockyCode reads the new settings now rather than on its next start.
                    cli.reload().ok();
                }
                listing = cli.list().ok();
            }
            tx.send(Msg::Saved {
                config_text: wrote_config,
                allow: wrote_allow,
                errors,
                listing,
            })
            .ok();
            ctx.request_repaint();
        });
    }

    // ---- Demo data, for screenshots ----

    pub fn fill_demo(&mut self) {
        let llm = Endpoint {
            id: "company-llm".into(),
            name: "LLM".into(),
            base_url: "http://10.0.0.21:8000/v1".into(),
            header: None,
        };
        let vlm = Endpoint {
            id: "company-vlm".into(),
            name: "Vision".into(),
            base_url: "https://vlm.ai.example.corp/v1".into(),
            header: Some("api-key".into()),
        };
        endpoints::save(&mut self.doc, &llm);
        endpoints::save(&mut self.doc, &vlm);
        self.doc
            .set(&["model"], json!("company-llm/Qwen3.5-122B-A10B"));
        self.doc.set(&["username"], json!("vineet"));
        self.doc.set(&["update"], json!("disable"));
        self.doc.set(&["share"], json!("disabled"));
        self.allow = vec!["*.ai.example.corp".into()];
        self.allow_saved = self.allow.clone();
        self.rules = vec![
            Rule {
                action: "edit".into(),
                resource: "*".into(),
                effect: "ask".into(),
            },
            Rule {
                action: "shell".into(),
                resource: "*".into(),
                effect: "ask".into(),
            },
            Rule {
                action: "shell".into(),
                resource: "git status *".into(),
                effect: "allow".into(),
            },
            Rule {
                action: "shell".into(),
                resource: "git push *".into(),
                effect: "deny".into(),
            },
        ];
        self.write_rules();
        let model = |provider: &str, id: &str, context: u64, image: bool| LoadedModel {
            provider: provider.into(),
            id: id.into(),
            name: id.into(),
            context: Some(context),
            image,
        };
        self.listing = Some(Listing {
            models: vec![
                model("company-llm", "Qwen3.5-122B-A10B", 131072, false),
                model("company-llm", "Qwen3-Coder-30B-A3B", 65536, false),
                model("company-vlm", "Qwen2.5-VL-72B-Instruct", 32768, true),
            ],
            keys: HashMap::from([
                ("company-llm".to_string(), KeySource::Stored),
                ("company-vlm".to_string(), KeySource::Stored),
            ]),
        });
        self.probes.insert(
            "company-llm".into(),
            ProbeState::Done(Probe {
                models: vec![
                    endpoints::RemoteModel {
                        id: "Qwen3.5-122B-A10B".into(),
                        context: Some(131072),
                        vision: false,
                    },
                    endpoints::RemoteModel {
                        id: "Qwen3-Coder-30B-A3B".into(),
                        context: Some(65536),
                        vision: false,
                    },
                ],
                header: None,
            }),
        );
        self.doc.save().ok();
        self.sync_raw();
    }
}
