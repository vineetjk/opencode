//! RockyCode Setup: a first-run wizard and settings window for RockyCode.
//!
//! It edits the same settings file and network allowlist RockyCode reads, and hands API keys to RockyCode's own
//! credential store through the `rockycode` program. It connects to nothing but the model servers the user enters,
//! and only when they press Check.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod app;
mod cli;
mod config;
mod egress;
mod endpoints;
mod paths;
mod shots;
mod ui;

use eframe::egui;
use std::path::PathBuf;

const ICON: &[u8] = include_bytes!("../assets/icon-256.png");

const HELP: &str = "RockyCode Setup

Usage: rockycode-setup [--wizard]

  --wizard    Start with the setup wizard even when RockyCode is already set up
  --help      Show this help
";

struct Window {
    app: app::App,
    shots: Option<shots::Shots>,
}

impl eframe::App for Window {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        if let Some(shots) = self.shots.as_mut() {
            shots.step(&mut self.app, ui.ctx());
        }
        ui::draw(&mut self.app, ui);
    }
}

fn main() {
    let mut wizard = false;
    let mut screenshots: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--wizard" => wizard = true,
            // Writes a picture of every page with sample settings, for the docs. Not shown in --help.
            "--screenshots" => screenshots = args.next().map(PathBuf::from),
            "--help" | "-h" => {
                print!("{HELP}");
                return;
            }
            other => {
                eprintln!("Unknown option {other}\n\n{HELP}");
                std::process::exit(2);
            }
        }
    }

    let demo = screenshots.is_some();
    if demo {
        // Sample settings go to a throwaway folder, never the user's own.
        let dir = std::env::temp_dir().join(format!("rockycode-setup-demo-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        std::fs::create_dir_all(&dir).expect("create demo folder");
        // SAFETY: set before any other thread starts.
        unsafe {
            std::env::set_var("HOME", &dir);
            for name in ["XDG_CONFIG_HOME", "XDG_DATA_HOME"]
                .iter()
                .chain(paths::ENV_CONFIG_DIR)
                .chain(paths::ENV_EGRESS_ALLOW)
            {
                std::env::remove_var(name);
            }
        }
    }

    let mut viewport = egui::ViewportBuilder::default()
        .with_title(format!("{} Setup", paths::PRODUCT))
        .with_app_id("rockycode-setup")
        .with_inner_size([1120.0, 760.0])
        .with_min_inner_size([860.0, 560.0]);
    if let Ok(icon) = eframe::icon_data::from_png_bytes(ICON) {
        viewport = viewport.with_icon(icon);
    }
    if demo {
        viewport = viewport.with_resizable(false);
    }

    let start = |renderer: eframe::Renderer| {
        let options = eframe::NativeOptions {
            viewport: viewport.clone(),
            renderer,
            ..Default::default()
        };
        let shots_dir = screenshots.clone();
        eframe::run_native(
            &format!("{} Setup", paths::PRODUCT),
            options,
            Box::new(move |cc| {
                ui::apply_theme(&cc.egui_ctx);
                let app = app::App::new(cc.egui_ctx.clone(), wizard || demo, demo);
                let shots = shots_dir.map(shots::Shots::new);
                Ok(Box::new(Window { app, shots }))
            }),
        )
    };

    // Older graphics drivers and remote desktops often lack what wgpu needs; OpenGL works almost everywhere.
    if let Err(error) = start(eframe::Renderer::Wgpu) {
        eprintln!("Starting with wgpu failed ({error}); trying OpenGL.");
        if let Err(error) = start(eframe::Renderer::Glow) {
            eprintln!("{} Setup could not open a window: {error}", paths::PRODUCT);
            std::process::exit(1);
        }
    }
}
