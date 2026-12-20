//! `--screenshots <dir>`: walks through every page with sample settings and saves a PNG of each, for the docs.

use eframe::egui;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::app::{App, EndpointForm, Mode, Page, ProbeState, SaveState};
use crate::endpoints::{Probe, RemoteModel};

type Setup = fn(&mut App);

const STEPS: &[(&str, Setup)] = &[
    ("wizard-1-welcome", |app| {
        app.mode = Mode::Wizard;
        app.page = Page::Welcome;
    }),
    ("wizard-2-add-endpoint", |app| {
        app.page = Page::Endpoints;
        app.form = Some(EndpointForm {
            name: "LLM".into(),
            url: "http://10.0.0.21:8000/v1".into(),
            key: "sk-local-demo-key".into(),
            ..Default::default()
        });
        app.probes.insert(
            "form:".into(),
            ProbeState::Done(Probe {
                models: vec![
                    RemoteModel {
                        id: "Qwen3.5-122B-A10B".into(),
                        context: Some(131072),
                        vision: false,
                    },
                    RemoteModel {
                        id: "Qwen3-Coder-30B-A3B".into(),
                        context: Some(65536),
                        vision: false,
                    },
                ],
                header: None,
            }),
        );
    }),
    ("wizard-3-endpoints", |app| {
        app.form = None;
        app.probes.clear();
        app.fill_demo();
        app.page = Page::Endpoints;
    }),
    ("wizard-4-models", |app| app.page = Page::Models),
    ("wizard-5-network", |app| app.page = Page::Network),
    ("wizard-6-permissions", |app| app.page = Page::Permissions),
    ("wizard-7-review", |app| app.page = Page::Finish),
    ("wizard-8-done", |app| {
        app.save = SaveState::Done(Vec::new())
    }),
    ("settings-1-endpoints", |app| {
        app.save = SaveState::Idle;
        app.mode = Mode::Settings;
        app.page = Page::Endpoints;
    }),
    ("settings-2-models", |app| app.page = Page::Models),
    ("settings-3-network", |app| app.page = Page::Network),
    ("settings-4-permissions", |app| app.page = Page::Permissions),
    ("settings-5-general", |app| app.page = Page::General),
    ("settings-6-policy", |app| app.page = Page::Policy),
    ("settings-7-advanced", |app| {
        app.sync_raw();
        app.page = Page::Advanced;
    }),
];

/// Frames to draw after a change before the picture is taken, so layout and fonts settle.
const SETTLE: u32 = 6;

pub struct Shots {
    dir: PathBuf,
    index: usize,
    frames: u32,
    waiting: Arc<Mutex<bool>>,
}

impl Shots {
    pub fn new(dir: PathBuf) -> Self {
        std::fs::create_dir_all(&dir).expect("create screenshot folder");
        Self {
            dir,
            index: 0,
            frames: 0,
            waiting: Arc::new(Mutex::new(false)),
        }
    }

    pub fn step(&mut self, app: &mut App, ctx: &egui::Context) {
        ctx.request_repaint();
        if *self.waiting.lock().unwrap() {
            return;
        }
        let Some((name, setup)) = STEPS.get(self.index) else {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            return;
        };
        if self.frames == 0 {
            setup(app);
        }
        self.frames += 1;
        if self.frames < SETTLE {
            return;
        }
        let path = self.dir.join(format!("{name}.png"));
        let waiting = self.waiting.clone();
        *waiting.lock().unwrap() = true;
        let repaint = ctx.clone();
        ctx.request_screenshot(move |image| {
            let [w, h] = image.resolution();
            let bytes: Vec<u8> = image.pixels().iter().flat_map(|p| p.to_array()).collect();
            match image::RgbaImage::from_raw(w as u32, h as u32, bytes) {
                Some(picture) => {
                    if let Err(error) = picture.save(&path) {
                        eprintln!("Could not save {}: {error}", path.display());
                    } else {
                        println!("{}", path.display());
                    }
                }
                None => eprintln!("Bad screenshot for {}", path.display()),
            }
            *waiting.lock().unwrap() = false;
            repaint.request_repaint();
        });
        self.index += 1;
        self.frames = 0;
    }
}
