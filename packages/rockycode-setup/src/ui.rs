//! Everything drawn on screen: the look, the wizard and settings frames, and each page.

use eframe::egui;
use egui::{Align, Color32, CornerRadius, Layout, Margin, RichText, Stroke, Ui, vec2};
use serde_json::{Value, json};

use crate::app::{
    ACTIONS, App, KeyEdit, Mode, Page, ProbeState, Rule, SETTINGS, SaveState, WIZARD,
};
use crate::cli::KeySource;
use crate::egress;
use crate::endpoints::{self, Endpoint};
use crate::paths;

pub const BG: Color32 = Color32::from_rgb(0x14, 0x16, 0x1b);
pub const PANEL: Color32 = Color32::from_rgb(0x1a, 0x1d, 0x24);
pub const CARD: Color32 = Color32::from_rgb(0x21, 0x25, 0x2e);
pub const FIELD: Color32 = Color32::from_rgb(0x16, 0x19, 0x1f);
pub const BORDER: Color32 = Color32::from_rgb(0x2d, 0x32, 0x3e);
pub const TEXT: Color32 = Color32::from_rgb(0xe7, 0xe9, 0xef);
pub const MUTED: Color32 = Color32::from_rgb(0x98, 0x9f, 0xb0);
// RockyCode's blue, the same as the VS Code extension and the logo: a cyan to blue to indigo gradient.
pub const GRADIENT: [Color32; 3] = [
    Color32::from_rgb(0x22, 0xc1, 0xee),
    Color32::from_rgb(0x3b, 0x82, 0xf6),
    Color32::from_rgb(0x4f, 0x46, 0xe5),
];
/// Solid fills in the accent (badges, the current wizard step).
pub const ACCENT: Color32 = Color32::from_rgb(0x3b, 0x82, 0xf6);
/// Accent text on the dark background: lighter, so it stays readable.
pub const ACCENT_TEXT: Color32 = Color32::from_rgb(0x60, 0xa5, 0xfa);
pub const ACCENT_DARK: Color32 = Color32::from_rgb(0x1b, 0x2a, 0x4a);
/// Text on an accent fill.
pub const ON_ACCENT: Color32 = Color32::WHITE;
const ICON: &[u8] = include_bytes!("../assets/icon-256.png");
pub const GOOD: Color32 = Color32::from_rgb(0x4c, 0xc3, 0x8a);
pub const WARN: Color32 = Color32::from_rgb(0xe5, 0xb4, 0x43);
pub const BAD: Color32 = Color32::from_rgb(0xef, 0x64, 0x61);

pub fn apply_theme(ctx: &egui::Context) {
    ctx.set_theme(egui::Theme::Dark);
    ctx.global_style_mut(|style| {
        style.spacing.item_spacing = vec2(10.0, 10.0);
        style.spacing.button_padding = vec2(14.0, 7.0);
        style.spacing.interact_size.y = 32.0;
        style
            .text_styles
            .insert(egui::TextStyle::Body, egui::FontId::proportional(14.5));
        style
            .text_styles
            .insert(egui::TextStyle::Button, egui::FontId::proportional(14.5));
        style
            .text_styles
            .insert(egui::TextStyle::Monospace, egui::FontId::monospace(13.5));
        style
            .text_styles
            .insert(egui::TextStyle::Heading, egui::FontId::proportional(24.0));
        style
            .text_styles
            .insert(egui::TextStyle::Small, egui::FontId::proportional(12.5));
        let v = &mut style.visuals;
        v.dark_mode = true;
        v.panel_fill = BG;
        v.window_fill = PANEL;
        v.extreme_bg_color = FIELD;
        v.faint_bg_color = CARD;
        v.override_text_color = Some(TEXT);
        v.hyperlink_color = ACCENT_TEXT;
        v.selection.bg_fill = ACCENT_DARK;
        v.selection.stroke = Stroke::new(1.0, ACCENT);
        v.window_corner_radius = CornerRadius::same(10);
        v.window_stroke = Stroke::new(1.0, BORDER);
        for (w, fill) in [
            (&mut v.widgets.noninteractive, CARD),
            (&mut v.widgets.inactive, Color32::from_rgb(0x2a, 0x2f, 0x3a)),
            (&mut v.widgets.hovered, Color32::from_rgb(0x33, 0x39, 0x46)),
            (&mut v.widgets.active, Color32::from_rgb(0x3b, 0x42, 0x51)),
            (&mut v.widgets.open, Color32::from_rgb(0x2a, 0x2f, 0x3a)),
        ] {
            w.corner_radius = CornerRadius::same(7);
            w.bg_fill = fill;
            w.weak_bg_fill = fill;
        }
        v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, BORDER);
        v.widgets.inactive.bg_stroke = Stroke::new(1.0, BORDER);
        v.widgets.hovered.bg_stroke = Stroke::new(1.0, Color32::from_rgb(0x4a, 0x52, 0x63));
        v.widgets.active.bg_stroke = Stroke::new(1.0, ACCENT);
    });
}

// ---- small building blocks ----

fn card<R>(ui: &mut Ui, add: impl FnOnce(&mut Ui) -> R) -> R {
    egui::Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(10))
        .inner_margin(Margin::same(16))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            add(ui)
        })
        .inner
}

/// The main button: white text on the brand gradient, or a flat slate blue while it can't be pressed.
fn primary(ui: &mut Ui, text: &str, enabled: bool) -> egui::Response {
    let behind = ui.painter().add(egui::Shape::Noop);
    let button = egui::Button::new(
        RichText::new(text)
            .color(if enabled { ON_ACCENT } else { MUTED })
            .strong(),
    )
    .fill(Color32::TRANSPARENT)
    .stroke(Stroke::NONE);
    let response = ui.add_enabled(enabled, button);
    let radius = ui.style().visuals.widgets.inactive.corner_radius;
    let shape = if enabled {
        let fill = gradient_rect(ui.ctx(), response.rect, radius);
        if response.hovered() {
            // A light veil over the gradient while the pointer is on it.
            let veil = Color32::from_white_alpha(28);
            egui::Shape::Vec(vec![
                fill,
                egui::Shape::rect_filled(response.rect, radius, veil),
            ])
        } else {
            fill
        }
    } else {
        egui::Shape::rect_filled(response.rect, radius, Color32::from_rgb(0x2b, 0x35, 0x4a))
    };
    ui.painter().set(behind, shape);
    response
}

/// A rounded rectangle filled left to right with the brand gradient.
fn gradient_rect(ctx: &egui::Context, rect: egui::Rect, radius: CornerRadius) -> egui::Shape {
    let whole = egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0));
    egui::epaint::RectShape::filled(rect, radius, Color32::WHITE)
        .with_texture(gradient_texture(ctx).id(), whole)
        .into()
}

fn gradient_texture(ctx: &egui::Context) -> egui::TextureHandle {
    cached_texture(ctx, "rockycode-gradient", || {
        let width = 256;
        let pixels = (0..width)
            .map(|x| {
                let t = x as f32 / (width - 1) as f32;
                let (a, b, t) = if t < 0.5 {
                    (GRADIENT[0], GRADIENT[1], t * 2.0)
                } else {
                    (GRADIENT[1], GRADIENT[2], (t - 0.5) * 2.0)
                };
                a.lerp_to_gamma(b, t)
            })
            .collect();
        egui::ColorImage::new([width, 1], pixels)
    })
}

fn icon_texture(ctx: &egui::Context) -> egui::TextureHandle {
    cached_texture(ctx, "rockycode-icon", || {
        let image = image::load_from_memory(ICON)
            .map(|image| image.to_rgba8())
            .unwrap_or_default();
        let size = [image.width() as usize, image.height() as usize];
        egui::ColorImage::from_rgba_unmultiplied(size, image.as_raw())
    })
}

fn cached_texture(
    ctx: &egui::Context,
    name: &str,
    make: impl FnOnce() -> egui::ColorImage,
) -> egui::TextureHandle {
    let id = egui::Id::unique(name);
    if let Some(texture) = ctx.data(|data| data.get_temp::<egui::TextureHandle>(id)) {
        return texture;
    }
    let texture = ctx.load_texture(name, make(), egui::TextureOptions::LINEAR);
    ctx.data_mut(|data| data.insert_temp(id, texture.clone()));
    texture
}

fn button(ui: &mut Ui, text: &str) -> egui::Response {
    ui.button(text)
}

fn danger(ui: &mut Ui, text: &str) -> egui::Response {
    ui.add(egui::Button::new(RichText::new(text).color(BAD)))
}

fn heading(ui: &mut Ui, title: &str, subtitle: &str) {
    ui.label(RichText::new(title).heading().strong());
    if !subtitle.is_empty() {
        ui.add_space(-4.0);
        ui.label(RichText::new(subtitle).color(MUTED));
    }
    ui.add_space(8.0);
}

fn badge(ui: &mut Ui, text: &str, color: Color32) {
    egui::Frame::new()
        .fill(color.gamma_multiply(0.16))
        .corner_radius(CornerRadius::same(20))
        .inner_margin(Margin::symmetric(9, 3))
        .show(ui, |ui| {
            ui.label(RichText::new(text).size(12.0).color(color));
        });
}

fn dot(ui: &mut Ui, color: Color32) {
    let (rect, _) = ui.allocate_exact_size(vec2(10.0, 10.0), egui::Sense::hover());
    ui.painter().circle_filled(rect.center(), 4.0, color);
}

fn check_mark(painter: &egui::Painter, rect: egui::Rect, color: Color32) {
    let p = |x: f32, y: f32| rect.min + vec2(rect.width() * x, rect.height() * y);
    painter.line(
        vec![p(0.28, 0.52), p(0.44, 0.67), p(0.72, 0.36)],
        Stroke::new(2.2, color),
    );
}

fn muted(ui: &mut Ui, text: impl Into<String>) {
    ui.label(RichText::new(text.into()).color(MUTED));
}

fn note(ui: &mut Ui, color: Color32, text: impl Into<String>) {
    egui::Frame::new()
        .fill(color.gamma_multiply(0.10))
        .stroke(Stroke::new(1.0, color.gamma_multiply(0.45)))
        .corner_radius(CornerRadius::same(8))
        .inner_margin(Margin::symmetric(12, 9))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(RichText::new(text.into()).color(TEXT));
        });
}

fn field_label(ui: &mut Ui, text: &str) {
    ui.label(RichText::new(text).size(13.0).color(MUTED));
}

fn text_field(ui: &mut Ui, value: &mut String, hint: &str) -> egui::Response {
    ui.add(
        egui::TextEdit::singleline(value)
            .hint_text(hint)
            .desired_width(f32::INFINITY)
            .margin(Margin::symmetric(8, 6)),
    )
}

fn mono(path: impl AsRef<std::path::Path>) -> RichText {
    RichText::new(paths::show(path.as_ref()))
        .monospace()
        .color(TEXT)
}

/// The RockyCode logo, the same picture as the app icon and the VS Code extension.
fn logo(ui: &mut Ui, size: f32) {
    let texture = icon_texture(ui.ctx());
    ui.add(egui::Image::new((texture.id(), vec2(size, size))));
}

// ---- the window ----

pub fn draw(app: &mut App, ui: &mut Ui) {
    app.poll();
    egui::Panel::top("header")
        .frame(
            egui::Frame::new()
                .fill(PANEL)
                .inner_margin(Margin::symmetric(20, 12)),
        )
        .show(ui, |ui| {
            // A thin strip of the brand gradient along the top of the window, as in the VS Code panel.
            let top = ui.max_rect().expand2(vec2(20.0, 12.0));
            let strip = egui::Rect::from_min_size(top.min, vec2(top.width(), 3.0));
            let shape = gradient_rect(ui.ctx(), strip, CornerRadius::ZERO);
            ui.painter().add(shape);
            header(app, ui)
        });
    egui::Panel::bottom("footer")
        .frame(
            egui::Frame::new()
                .fill(PANEL)
                .inner_margin(Margin::symmetric(20, 12)),
        )
        .show(ui, |ui| footer(app, ui));
    egui::Panel::left("nav")
        .resizable(false)
        .exact_size(230.0)
        .frame(
            egui::Frame::new()
                .fill(PANEL)
                .inner_margin(Margin::symmetric(14, 18)),
        )
        .show(ui, |ui| nav(app, ui));
    egui::CentralPanel::default_margins()
        .frame(
            egui::Frame::new()
                .fill(BG)
                .inner_margin(Margin::symmetric(28, 22)),
        )
        .show(ui, |ui| {
            egui::ScrollArea::vertical()
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    // Room on the right for the scroll bar, so cards never run under it.
                    egui::Frame::new()
                        .inner_margin(Margin {
                            right: 16,
                            ..Default::default()
                        })
                        .show(ui, |ui| {
                            ui.set_max_width(ui.available_width().min(880.0));
                            page(app, ui);
                            ui.add_space(12.0);
                        });
                });
        });
    if app.confirm_remove.is_some() {
        confirm_remove(app, ui);
    }
}

fn header(app: &mut App, ui: &mut Ui) {
    ui.horizontal(|ui| {
        logo(ui, 34.0);
        ui.vertical(|ui| {
            ui.spacing_mut().item_spacing.y = 0.0;
            ui.label(
                RichText::new(format!("{} Setup", paths::PRODUCT))
                    .size(18.0)
                    .strong(),
            );
            let subtitle = match app.mode {
                Mode::Wizard => "First-time setup",
                Mode::Settings => "Settings",
            };
            ui.label(RichText::new(subtitle).size(12.5).color(MUTED));
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| match app.mode {
            Mode::Settings => {
                if ui.button("Run setup wizard").clicked() {
                    app.mode = Mode::Wizard;
                    app.page = Page::Welcome;
                }
            }
            Mode::Wizard => {
                if !app.endpoints().is_empty() && ui.button("Skip to settings").clicked() {
                    app.mode = Mode::Settings;
                    app.page = Page::Endpoints;
                }
            }
        });
    });
}

fn nav(app: &mut App, ui: &mut Ui) {
    match app.mode {
        Mode::Wizard => {
            let current = WIZARD.iter().position(|p| *p == app.page).unwrap_or(0);
            for (index, page) in WIZARD.iter().enumerate() {
                let (circle, text) = if index < current {
                    (GOOD, TEXT)
                } else if index == current {
                    (ACCENT, TEXT)
                } else {
                    (BORDER, MUTED)
                };
                ui.horizontal(|ui| {
                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), egui::Sense::hover());
                    ui.painter().circle_filled(rect.center(), 12.0, circle);
                    if index < current {
                        check_mark(ui.painter(), rect, Color32::from_rgb(0x0c, 0x24, 0x18));
                    } else {
                        ui.painter().text(
                            rect.center(),
                            egui::Align2::CENTER_CENTER,
                            (index + 1).to_string(),
                            egui::FontId::proportional(12.5),
                            if index == current { ON_ACCENT } else { MUTED },
                        );
                    }
                    let label = RichText::new(page.title()).color(text);
                    ui.label(if index == current {
                        label.strong()
                    } else {
                        label
                    });
                });
                ui.add_space(4.0);
            }
        }
        Mode::Settings => {
            for page in SETTINGS {
                let selected = app.page == *page;
                let text = RichText::new(page.title()).color(if selected { TEXT } else { MUTED });
                let item = egui::Button::new(if selected { text.strong() } else { text })
                    .fill(if selected { CARD } else { Color32::TRANSPARENT })
                    .stroke(if selected {
                        Stroke::new(1.0, BORDER)
                    } else {
                        Stroke::NONE
                    })
                    .min_size(vec2(ui.available_width(), 34.0));
                if ui.add(item).clicked() {
                    app.page = *page;
                    if *page == Page::Advanced {
                        app.sync_raw();
                    }
                }
            }
        }
    }
    ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
        ui.label(
            RichText::new(format!("Version {}", env!("CARGO_PKG_VERSION")))
                .size(12.0)
                .color(MUTED),
        );
        match app.cli.as_ref() {
            Some(_) => ui.label(
                RichText::new(format!("{} found", paths::CLI))
                    .size(12.0)
                    .color(MUTED),
            ),
            None if app.demo => ui.label(RichText::new("Preview data").size(12.0).color(MUTED)),
            None => ui.label(
                RichText::new(format!("{} not found", paths::CLI))
                    .size(12.0)
                    .color(WARN),
            ),
        };
    });
}

fn footer(app: &mut App, ui: &mut Ui) {
    ui.horizontal(|ui| {
        match &app.save {
            SaveState::Running(text) => {
                ui.spinner();
                muted(ui, text.clone());
            }
            SaveState::Done(errors) if errors.is_empty() => {
                dot(ui, GOOD);
                ui.label(RichText::new("Saved").color(GOOD));
            }
            SaveState::Done(errors) => {
                dot(ui, BAD);
                ui.label(RichText::new(errors.join(" ")).color(BAD));
            }
            SaveState::Idle if app.dirty() => {
                dot(ui, WARN);
                ui.label(RichText::new("Unsaved changes").color(WARN));
            }
            SaveState::Idle => {
                muted(ui, format!("Settings file: {}", paths::show(&app.doc.path)));
            }
        }
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| match app.mode {
            Mode::Wizard => {
                let index = WIZARD.iter().position(|p| *p == app.page).unwrap_or(0);
                let last = index + 1 == WIZARD.len();
                if last {
                    let done =
                        matches!(&app.save, SaveState::Done(e) if e.is_empty()) && !app.dirty();
                    if done {
                        if primary(ui, "Open settings", true).clicked() {
                            app.mode = Mode::Settings;
                            app.page = Page::Endpoints;
                            app.save = SaveState::Idle;
                        }
                    } else if primary(ui, "Save and finish", !app.busy()).clicked() {
                        app.save_all();
                    }
                } else {
                    let can = app.page != Page::Endpoints || app.form.is_none();
                    if primary(ui, if index == 0 { "Get started" } else { "Next" }, can).clicked() {
                        app.page = WIZARD[index + 1];
                    }
                }
                if index > 0
                    && ui
                        .add_enabled(!app.busy(), egui::Button::new("Back"))
                        .clicked()
                {
                    app.page = WIZARD[index - 1];
                }
            }
            Mode::Settings => {
                let dirty = app.dirty();
                if primary(ui, "Save", dirty && !app.busy()).clicked() {
                    app.save_all();
                }
                if ui
                    .add_enabled(dirty && !app.busy(), egui::Button::new("Discard changes"))
                    .clicked()
                {
                    app.discard();
                }
            }
        });
    });
}

fn page(app: &mut App, ui: &mut Ui) {
    if let Some(error) = app.doc.error.clone()
        && app.page != Page::Advanced
    {
        note(
            ui,
            BAD,
            format!(
                "Your settings file can't be read, so nothing is changed until it's fixed. {error} Open Advanced to fix the text."
            ),
        );
        ui.add_space(8.0);
    }
    match app.page {
        Page::Welcome => welcome(app, ui),
        Page::Endpoints => endpoints_page(app, ui),
        Page::Models => models_page(app, ui),
        Page::Network => network_page(app, ui),
        Page::Permissions => permissions_page(app, ui),
        Page::General => general_page(app, ui),
        Page::Policy => policy_page(app, ui),
        Page::Advanced => advanced_page(app, ui),
        Page::Finish => finish_page(app, ui),
    }
}

// ---- pages ----

fn welcome(app: &mut App, ui: &mut Ui) {
    ui.add_space(10.0);
    logo(ui, 64.0);
    ui.add_space(6.0);
    heading(
        ui,
        &format!("Set up {}", paths::PRODUCT),
        "Connect your company's models and choose how the assistant works. It takes about two minutes.",
    );
    card(ui, |ui| {
        for (title, text) in [
            (
                "1  Model endpoints",
                "The servers that run your models, such as vLLM, with their API keys.",
            ),
            (
                "2  Models",
                "The model new chats use, and which model reads screenshots.",
            ),
            (
                "3  Network",
                "Company hosts RockyCode may reach. Everything else stays blocked.",
            ),
            (
                "4  Permissions",
                "What the assistant may do without asking you first.",
            ),
        ] {
            ui.horizontal(|ui| {
                ui.label(RichText::new(title).strong());
                ui.add_space(6.0);
                muted(ui, text);
            });
        }
    });
    ui.add_space(6.0);
    card(ui, |ui| {
        ui.label(RichText::new("Where settings are kept").strong());
        egui::Grid::new("where")
            .num_columns(2)
            .spacing([18.0, 6.0])
            .show(ui, |ui| {
                muted(ui, "Settings");
                ui.label(mono(&app.doc.path));
                ui.end_row();
                muted(ui, "Network allowlist");
                ui.label(mono(paths::user_allow_file()));
                ui.end_row();
                muted(ui, "API keys");
                ui.label(format!(
                    "{}'s credential store, never in a settings file",
                    paths::PRODUCT
                ));
                ui.end_row();
            });
    });
    ui.add_space(6.0);
    muted(
        ui,
        "This app connects only to the model servers you enter, under the same network rules as RockyCode.",
    );
}

fn key_badge(app: &App, ui: &mut Ui, id: &str) {
    match (app.keys.get(id), app.key_source(id)) {
        (Some(KeyEdit::Set(_)), _) => badge(ui, "New key, saved on Save", ACCENT_TEXT),
        (Some(KeyEdit::Remove), _) => badge(ui, "Key removed on Save", WARN),
        (None, Some(KeySource::Stored)) => badge(ui, "Key saved", GOOD),
        (None, Some(KeySource::Environment)) => badge(ui, "Key from environment", GOOD),
        (None, None) if app.listing.is_some() => badge(ui, "No key", MUTED),
        (None, None) => {}
    }
}

fn endpoints_page(app: &mut App, ui: &mut Ui) {
    heading(
        ui,
        "Model endpoints",
        "Any server with an OpenAI-compatible API: vLLM, SGLang, TGI, LM Studio, LiteLLM, Ollama or a company gateway.",
    );
    if app.form.is_some() {
        endpoint_form(app, ui);
        ui.add_space(10.0);
    }
    let list = app.endpoints();
    if list.is_empty() && app.form.is_none() {
        card(ui, |ui| {
            ui.label(RichText::new("No endpoints yet").strong());
            muted(
                ui,
                "Add the server that runs your chat model. Add a vision model too, so screenshots work.",
            );
        });
        ui.add_space(6.0);
    }
    let models = app.model_choices();
    let mut edit = None;
    let mut check = None;
    for endpoint in &list {
        card(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(RichText::new(&endpoint.name).size(16.0).strong());
                badge(ui, &endpoint.id, MUTED);
                key_badge(app, ui, &endpoint.id);
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if danger(ui, "Remove").clicked() {
                        app.confirm_remove = Some(endpoint.id.clone());
                    }
                    if button(ui, "Edit").clicked() {
                        edit = Some(endpoint.clone());
                    }
                    if button(ui, "Check").clicked() {
                        check = Some(endpoint.clone());
                    }
                });
            });
            ui.label(mono(&endpoint.base_url));
            if let Some(header) = &endpoint.header {
                muted(ui, format!("Key sent in the {header} header"));
            }
            let own: Vec<_> = models
                .iter()
                .filter(|m| m.provider == endpoint.id)
                .collect();
            match app.probes.get(&endpoint.id) {
                Some(ProbeState::Running) => {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        muted(ui, "Checking...");
                    });
                }
                Some(ProbeState::Failed(error)) => {
                    ui.label(RichText::new(error.to_string()).color(BAD));
                }
                _ => {}
            }
            if let Some(host) = app.blocked_host(&endpoint.base_url) {
                ui.label(
                    RichText::new(format!(
                        "{host} is not on the network allowlist, so RockyCode can't reach it."
                    ))
                    .color(WARN),
                );
            }
            if own.is_empty() {
                muted(
                    ui,
                    "No models listed yet. Check the endpoint, or save to let RockyCode find them.",
                );
            } else {
                ui.horizontal_wrapped(|ui| {
                    for model in own {
                        let label = if model.image {
                            format!("{}  · reads images", model.id)
                        } else {
                            model.id.clone()
                        };
                        badge(ui, &label, if model.image { ACCENT_TEXT } else { TEXT });
                    }
                });
            }
        });
        ui.add_space(4.0);
    }
    if let Some(endpoint) = edit {
        app.start_edit(&endpoint);
    }
    if let Some(endpoint) = check {
        app.check_saved(&endpoint);
    }
    if app.form.is_none() {
        ui.add_space(4.0);
        if primary(ui, "+  Add an endpoint", true).clicked() {
            app.start_add();
        }
    }
}

fn endpoint_form(app: &mut App, ui: &mut Ui) {
    let probe_id = app.form.as_ref().map(|f| f.probe_id()).unwrap_or_default();
    let blocked = app
        .form
        .as_ref()
        .and_then(|f| endpoints::normalize_url(&f.url))
        .and_then(|url| app.blocked_host(&url));
    let mut do_check = false;
    let mut do_commit = false;
    let mut do_cancel = false;
    let mut allow = None;
    let editing;
    {
        let form = app.form.as_mut().expect("form is open");
        editing = form.editing.clone();
        egui::Frame::new()
            .fill(CARD)
            .stroke(Stroke::new(1.0, ACCENT.gamma_multiply(0.6)))
            .corner_radius(CornerRadius::same(10))
            .inner_margin(Margin::same(18))
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(
                    RichText::new(if editing.is_some() { format!("Edit {}", form.name) } else { "Add an endpoint".into() })
                        .size(16.0)
                        .strong(),
                );
                ui.add_space(4.0);
                field_label(ui, "Name");
                ui.add_enabled_ui(editing.is_none(), |ui| {
                    text_field(ui, &mut form.name, "e.g. LLM, Vision, Coder");
                });
                if editing.is_none() && !endpoints::slug(&form.name).is_empty() {
                    muted(ui, format!("Saved as provider {}", endpoints::provider_id(&form.name)));
                }
                field_label(ui, "Base URL of the OpenAI-compatible API");
                text_field(ui, &mut form.url, "e.g. http://10.0.0.21:8000/v1");
                field_label(
                    ui,
                    if editing.is_some() { "API key (leave empty to keep the saved one)" } else { "API key (leave empty if the server needs none)" },
                );
                ui.horizontal(|ui| {
                    let width = ui.available_width() - 70.0;
                    ui.add(
                        egui::TextEdit::singleline(&mut form.key)
                            .password(!form.show_key)
                            .hint_text("sk-...")
                            .desired_width(width)
                            .margin(Margin::symmetric(8, 6)),
                    );
                    if ui.button(if form.show_key { "Hide" } else { "Show" }).clicked() {
                        form.show_key = !form.show_key;
                    }
                });
                if let Some(host) = &blocked {
                    if egress::is_ip(host) {
                        note(
                            ui,
                            BAD,
                            format!("{host} is a public IP address, which RockyCode always blocks. Use the server's host name instead."),
                        );
                    } else {
                        note(
                            ui,
                            WARN,
                            format!(
                                "{host} is not on your private network, so RockyCode blocks it. Allow it only if it's your company's server."
                            ),
                        );
                        if ui.button(format!("Allow {host}")).clicked() {
                            allow = Some(host.clone());
                        }
                    }
                }
                if let Some(error) = &form.error {
                    ui.label(RichText::new(error.to_string()).color(BAD));
                }
                ui.add_space(4.0);
                ui.horizontal(|ui| {
                    if primary(ui, if editing.is_some() { "Update endpoint" } else { "Add endpoint" }, true).clicked() {
                        do_commit = true;
                    }
                    if ui.add_enabled(blocked.is_none(), egui::Button::new("Check connection")).clicked() {
                        do_check = true;
                    }
                    if ui.button("Cancel").clicked() {
                        do_cancel = true;
                    }
                });
            });
    }
    match app.probes.get(&probe_id) {
        Some(ProbeState::Running) => {
            ui.horizontal(|ui| {
                ui.spinner();
                muted(ui, "Checking the model list...");
            });
        }
        Some(ProbeState::Done(probe)) => {
            let mut text = format!(
                "Connected. The server lists {} chat model(s).",
                probe.models.len()
            );
            if let Some(header) = &probe.header {
                text.push_str(&format!(
                    " It takes the key in the {header} header, so RockyCode will send it there."
                ));
            }
            note(ui, GOOD, text);
            ui.horizontal_wrapped(|ui| {
                for model in &probe.models {
                    let context = model
                        .context
                        .map(|c| format!("  · {}k", c / 1024))
                        .unwrap_or_default();
                    let image = if model.vision {
                        "  · reads images"
                    } else {
                        ""
                    };
                    badge(
                        ui,
                        &format!("{}{context}{image}", model.id),
                        if model.vision { ACCENT_TEXT } else { TEXT },
                    );
                }
            });
        }
        Some(ProbeState::Failed(error)) => note(
            ui,
            BAD,
            format!("{error} You can still add it and fix it later."),
        ),
        None => {}
    }
    if let Some(host) = allow {
        app.allow_host(&host);
    }
    if do_check {
        app.check_form();
    }
    if do_commit {
        app.commit_form();
    }
    if do_cancel {
        app.form = None;
        app.probes.remove(&probe_id);
    }
}

fn confirm_remove(app: &mut App, ui: &mut Ui) {
    let id = app.confirm_remove.clone().unwrap_or_default();
    let modal = egui::Modal::new(egui::Id::unique("confirm-remove")).show(ui.ctx(), |ui| {
        ui.set_width(380.0);
        ui.label(RichText::new(format!("Remove {id}?")).size(16.0).strong());
        muted(
            ui,
            "Its settings and saved API key are removed when you save.",
        );
        ui.add_space(8.0);
        ui.horizontal(|ui| {
            if ui
                .add(egui::Button::new(RichText::new("Remove").color(Color32::WHITE)).fill(BAD))
                .clicked()
            {
                app.remove_endpoint(&id);
                app.confirm_remove = None;
            }
            if ui.button("Cancel").clicked() {
                app.confirm_remove = None;
            }
        });
    });
    if modal.should_close() {
        app.confirm_remove = None;
    }
}

fn models_page(app: &mut App, ui: &mut Ui) {
    heading(
        ui,
        "Models",
        "Models are found from each endpoint's model list, so you never type their names.",
    );
    let choices = app.model_choices();
    let current = app.doc.get_str(&["model"]).unwrap_or_default();
    card(ui, |ui| {
        ui.label(RichText::new("Default model").strong());
        muted(
            ui,
            "New chats start with it. You can switch any time with /models.",
        );
        let mut chosen = current.clone();
        egui::ComboBox::from_id_salt("default-model")
            .width(ui.available_width().min(520.0))
            .selected_text(if chosen.is_empty() {
                "Choose a model".to_string()
            } else {
                chosen.clone()
            })
            .show_ui(ui, |ui| {
                for model in &choices {
                    let value = format!("{}/{}", model.provider, model.id);
                    let mut label = value.clone();
                    if model.name != model.id && !model.name.is_empty() {
                        label = format!("{} ({value})", model.name);
                    }
                    if model.image {
                        label.push_str("   · reads images");
                    }
                    ui.selectable_value(&mut chosen, value, label);
                }
            });
        if chosen != current {
            app.doc.set(&["model"], json!(chosen));
            app.sync_raw();
        }
        if choices.is_empty() {
            muted(
                ui,
                "No models yet. Add an endpoint and check it, or save so RockyCode can list them.",
            );
        }
    });
    ui.add_space(6.0);

    let describe = app.doc.get(&["experimental", "image_describe"]);
    #[derive(PartialEq, Clone, Copy)]
    enum Describe {
        Auto,
        Off,
        Model,
    }
    let mode = match &describe {
        Some(Value::Bool(false)) => Describe::Off,
        Some(v) if v.get("model").is_some() => Describe::Model,
        _ => Describe::Auto,
    };
    let described_model = describe
        .as_ref()
        .and_then(|v| v.get("model"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    card(ui, |ui| {
        ui.label(RichText::new("Screenshots with a text-only chat model").strong());
        muted(
            ui,
            "When the chat model can't read images, a vision model describes each image for it: all visible text, layout, values and charts.",
        );
        let mut next = mode;
        ui.horizontal(|ui| {
            ui.radio_value(&mut next, Describe::Auto, "Pick a vision model by itself");
            ui.radio_value(&mut next, Describe::Model, "Use this model");
            ui.radio_value(&mut next, Describe::Off, "Off");
        });
        let mut model = described_model.clone();
        if next == Describe::Model {
            if model.is_empty() {
                model = choices
                    .iter()
                    .find(|m| m.image)
                    .map(|m| format!("{}/{}", m.provider, m.id))
                    .unwrap_or_default();
            }
            egui::ComboBox::from_id_salt("describe-model")
                .width(ui.available_width().min(520.0))
                .selected_text(if model.is_empty() {
                    "Choose a model that reads images".into()
                } else {
                    model.clone()
                })
                .show_ui(ui, |ui| {
                    for m in choices.iter().filter(|m| m.image) {
                        let value = format!("{}/{}", m.provider, m.id);
                        ui.selectable_value(&mut model, value.clone(), value);
                    }
                });
        }
        if next != mode || model != described_model {
            match next {
                Describe::Auto => app.doc.remove(&["experimental", "image_describe"]),
                Describe::Off => app
                    .doc
                    .set(&["experimental", "image_describe"], json!(false)),
                Describe::Model if !model.is_empty() => app.doc.set(
                    &["experimental", "image_describe"],
                    json!({ "model": model }),
                ),
                Describe::Model => app.doc.set(&["experimental", "image_describe"], json!({})),
            }
            app.sync_raw();
        }
    });
    ui.add_space(6.0);

    card(ui, |ui| {
        ui.label(RichText::new("Correct what was detected").strong());
        muted(
            ui,
            "Each model gets the context size its server reports (32k if none) and image input when it looks like a vision model. Your values win.",
        );
        if choices.is_empty() {
            muted(ui, "Models appear here once they're listed.");
            return;
        }
        egui::Grid::new("overrides")
            .num_columns(4)
            .spacing([16.0, 8.0])
            .striped(false)
            .show(ui, |ui| {
                field_label(ui, "Model");
                field_label(ui, "Display name");
                field_label(ui, "Context (tokens)");
                field_label(ui, "Reads images");
                ui.end_row();
                for model in &choices {
                    let base = [
                        "providers",
                        model.provider.as_str(),
                        "models",
                        model.id.as_str(),
                    ];
                    ui.label(
                        RichText::new(format!(
                            "{}/{}",
                            model.provider.trim_start_matches(paths::PROVIDER_PREFIX),
                            model.id
                        ))
                        .monospace(),
                    );
                    let name_path = [&base[..], &["name"]].concat();
                    let mut name = app.doc.get_str(&name_path).unwrap_or_default();
                    if ui
                        .add_sized(
                            [190.0, 30.0],
                            egui::TextEdit::singleline(&mut name)
                                .hint_text("Same as the ID")
                                .margin(Margin::symmetric(8, 6)),
                        )
                        .changed()
                    {
                        app.doc.set_str(&name_path, &name);
                        app.sync_raw();
                    }
                    let context_path = [&base[..], &["limit", "context"]].concat();
                    let saved = app.doc.get(&context_path).and_then(|v| v.as_u64());
                    let mut text = saved.map(|v| v.to_string()).unwrap_or_default();
                    let hint = model
                        .context
                        .map(|c| c.to_string())
                        .unwrap_or_else(|| "32768".into());
                    if ui
                        .add_sized(
                            [110.0, 30.0],
                            egui::TextEdit::singleline(&mut text)
                                .hint_text(hint)
                                .margin(Margin::symmetric(8, 6)),
                        )
                        .changed()
                    {
                        let digits: String = text.chars().filter(char::is_ascii_digit).collect();
                        match digits.parse::<u64>() {
                            Ok(n) if n > 0 => app.doc.set(&context_path, json!(n)),
                            _ => app.doc.remove(&context_path),
                        }
                        app.sync_raw();
                    }
                    let input_path = [&base[..], &["capabilities", "input"]].concat();
                    let saved_input = app.doc.get(&input_path);
                    let mut choice = match saved_input.as_ref().and_then(Value::as_array) {
                        Some(list) if list.iter().any(|v| v == "image") => 1,
                        Some(_) => 2,
                        None => 0,
                    };
                    let before = choice;
                    let detected = if model.image {
                        "Detected: yes"
                    } else {
                        "Detected: no"
                    };
                    egui::ComboBox::from_id_salt(format!("img-{}-{}", model.provider, model.id))
                        .width(130.0)
                        .selected_text(match choice {
                            1 => "Yes",
                            2 => "No",
                            _ => detected,
                        })
                        .show_ui(ui, |ui| {
                            ui.selectable_value(&mut choice, 0, detected);
                            ui.selectable_value(&mut choice, 1, "Yes");
                            ui.selectable_value(&mut choice, 2, "No");
                        });
                    if choice != before {
                        match choice {
                            1 => app.doc.set(&input_path, json!(["text", "image"])),
                            2 => app.doc.set(&input_path, json!(["text"])),
                            _ => app.doc.remove(&input_path),
                        }
                        app.sync_raw();
                    }
                    ui.end_row();
                }
            });
    });
    if !app.demo {
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if ui
                .add_enabled(
                    !app.listing_running,
                    egui::Button::new("Refresh from RockyCode"),
                )
                .clicked()
            {
                app.refresh_listing();
            }
            if app.listing_running {
                ui.spinner();
            }
            if let Some(error) = &app.listing_error {
                ui.label(RichText::new(error).color(WARN));
            }
        });
    }
}

fn network_page(app: &mut App, ui: &mut Ui) {
    heading(
        ui,
        "Network",
        "RockyCode only connects to private addresses and the hosts listed here. Nothing goes to opencode.ai or any other outside service.",
    );
    let endpoints = app.endpoints();
    let blocked: Vec<(Endpoint, String)> = endpoints
        .iter()
        .filter_map(|e| app.blocked_host(&e.base_url).map(|h| (e.clone(), h)))
        .collect();
    for (endpoint, host) in blocked {
        if egress::is_ip(&host) {
            note(
                ui,
                BAD,
                format!(
                    "{} uses the public IP address {host}, which is always blocked. Use its host name.",
                    endpoint.name
                ),
            );
            continue;
        }
        note(
            ui,
            WARN,
            format!(
                "{} uses {host}, which is blocked until you allow it.",
                endpoint.name
            ),
        );
        if ui.button(format!("Allow {host}")).clicked() {
            app.allow_host(&host);
        }
    }
    card(ui, |ui| {
        ui.label(RichText::new("Always reachable").strong());
        muted(
            ui,
            "This computer, private ranges (10.x, 172.16–31.x, 192.168.x, 100.64–127.x, fc00::/7) and internal names ending in .local, .internal, .lan, .localhost or .home.arpa.",
        );
    });
    ui.add_space(6.0);
    card(ui, |ui| {
        ui.label(RichText::new("Your allowed hosts").strong());
        muted(
            ui,
            "Company servers with public DNS names. *.example.corp covers every subdomain.",
        );
        let mut remove = None;
        for (index, host) in app.allow.iter().enumerate() {
            ui.horizontal(|ui| {
                ui.label(RichText::new(host).monospace());
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if danger(ui, "Remove").clicked() {
                        remove = Some(index);
                    }
                });
            });
        }
        if let Some(index) = remove {
            app.allow.remove(index);
        }
        if app.allow.is_empty() {
            muted(ui, "None yet.");
        }
        ui.horizontal(|ui| {
            let width = ui.available_width() - 80.0;
            let response = ui.add(
                egui::TextEdit::singleline(&mut app.allow_input)
                    .hint_text("llm.example.corp or *.ai.example.corp")
                    .desired_width(width)
                    .margin(Margin::symmetric(8, 6)),
            );
            let enter = response.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
            if ui.button("Add").clicked() || enter {
                let value = egress::normalize(app.allow_input.trim_start_matches("https://").trim_start_matches("http://"));
                let value = value.split('/').next().unwrap_or("").to_string();
                if egress::valid_pattern(&value) {
                    app.allow_host(&value);
                    app.allow_input.clear();
                    app.allow_error = None;
                } else {
                    app.allow_error = Some(if egress::is_ip(&value) {
                        "IP addresses can't be listed: private ones are always reachable and public ones always blocked. Enter a host name.".into()
                    } else {
                        "Enter a host name such as llm.example.corp, or *.example.corp.".into()
                    });
                }
            }
        });
        if let Some(error) = &app.allow_error {
            ui.label(RichText::new(error).color(BAD));
        }
        ui.label(
            RichText::new(format!(
                "Saved in {}",
                paths::show(&paths::user_allow_file())
            ))
            .size(12.0)
            .color(MUTED),
        );
    });
    ui.add_space(6.0);
    card(ui, |ui| {
        ui.label(RichText::new("Set by your administrator").strong());
        let system = egress::system_patterns();
        let env = egress::env_patterns();
        if system.is_empty() && env.is_empty() {
            muted(ui, "Nothing.");
        }
        for host in &system {
            ui.label(RichText::new(host).monospace());
        }
        for host in &env {
            ui.label(
                RichText::new(format!("{host}   ({})", paths::ENV_EGRESS_ALLOW[0])).monospace(),
            );
        }
        ui.label(
            RichText::new(format!("From {}", paths::system_allow_files()[0].display()))
                .size(12.0)
                .color(MUTED),
        );
    });
}

fn permissions_page(app: &mut App, ui: &mut Ui) {
    heading(
        ui,
        "Permissions",
        "What the assistant may do without asking. Default keeps RockyCode's built-in behaviour for that action.",
    );
    card(ui, |ui| {
        ui.horizontal(|ui| {
            muted(ui, "Quick choice:");
            if ui.button("Ask before edits and commands").clicked() {
                app.set_simple("edit", Some("ask"));
                app.set_simple("shell", Some("ask"));
            }
            if ui.button("Allow edits, ask for commands").clicked() {
                app.set_simple("edit", Some("allow"));
                app.set_simple("shell", Some("ask"));
            }
            if ui.button("Allow both").clicked() {
                app.set_simple("edit", Some("allow"));
                app.set_simple("shell", Some("allow"));
            }
        });
        ui.add_space(4.0);
        egui::Grid::new("simple-perms")
            .num_columns(2)
            .spacing([24.0, 8.0])
            .show(ui, |ui| {
                for (action, label) in ACTIONS {
                    ui.label(*label);
                    let current = app.simple_effect(action);
                    let mut choice = current.clone();
                    egui::ComboBox::from_id_salt(format!("perm-{action}"))
                        .width(190.0)
                        .selected_text(effect_label(choice.as_deref()))
                        .show_ui(ui, |ui| {
                            ui.selectable_value(&mut choice, None, effect_label(None));
                            for effect in ["ask", "allow", "deny"] {
                                ui.selectable_value(
                                    &mut choice,
                                    Some(effect.to_string()),
                                    effect_label(Some(effect)),
                                );
                            }
                        });
                    if choice != current {
                        app.set_simple(action, choice.as_deref());
                    }
                    ui.end_row();
                }
            });
    });
    ui.add_space(6.0);
    card(ui, |ui| {
        ui.label(RichText::new("Specific rules").strong());
        muted(
            ui,
            "Exceptions for a path or command, e.g. allow \"git status *\" or deny \"git push *\". Later rules win.",
        );
        let mut changed = false;
        let mut remove = None;
        let mut move_up = None;
        let specific: Vec<usize> = (0..app.rules.len())
            .filter(|i| app.rules[*i].resource != "*")
            .collect();
        egui::Grid::new("rules")
            .num_columns(4)
            .spacing([10.0, 8.0])
            .show(ui, |ui| {
                if !specific.is_empty() {
                    field_label(ui, "Action");
                    field_label(ui, "Path, command or pattern");
                    field_label(ui, "Effect");
                    ui.label("");
                    ui.end_row();
                }
                for (n, index) in specific.iter().enumerate() {
                    let rule = &mut app.rules[*index];
                    let before_action = rule.action.clone();
                    egui::ComboBox::from_id_salt(format!("rule-action-{index}"))
                        .width(110.0)
                        .selected_text(before_action.clone())
                        .show_ui(ui, |ui| {
                            for action in RULE_ACTIONS {
                                ui.selectable_value(&mut rule.action, action.to_string(), *action);
                            }
                        });
                    changed |= rule.action != before_action;
                    changed |= ui
                        .add_sized(
                            [300.0, 30.0],
                            egui::TextEdit::singleline(&mut rule.resource)
                                .margin(Margin::symmetric(8, 6)),
                        )
                        .changed();
                    let before = rule.effect.clone();
                    egui::ComboBox::from_id_salt(format!("rule-{index}"))
                        .width(100.0)
                        .selected_text(before.clone())
                        .show_ui(ui, |ui| {
                            for effect in ["ask", "allow", "deny"] {
                                ui.selectable_value(&mut rule.effect, effect.to_string(), effect);
                            }
                        });
                    changed |= rule.effect != before;
                    ui.horizontal(|ui| {
                        if n > 0 && ui.small_button("Move up").clicked() {
                            move_up = Some((*index, specific[n - 1]));
                        }
                        if ui
                            .small_button(RichText::new("Remove").color(BAD))
                            .clicked()
                        {
                            remove = Some(*index);
                        }
                    });
                    ui.end_row();
                }
            });
        if let Some((a, b)) = move_up {
            app.rules.swap(a, b);
            changed = true;
        }
        if let Some(index) = remove {
            app.rules.remove(index);
            changed = true;
        }
        if ui.button("+  Add a rule").clicked() {
            app.rules.push(Rule {
                action: "shell".into(),
                resource: "git status *".into(),
                effect: "allow".into(),
            });
            changed = true;
        }
        if changed {
            app.write_rules();
        }
        ui.label(
            RichText::new("Patterns use * as a wildcard. For edit and read they match file paths, for shell the command line.")
                .size(12.0)
                .color(MUTED),
        );
    });
}

/// Every action a rule can name.
const RULE_ACTIONS: &[&str] = &[
    "read", "edit", "glob", "grep", "shell", "subagent", "skill", "question", "webfetch",
];

fn effect_label(effect: Option<&str>) -> &'static str {
    match effect {
        Some("ask") => "Ask me",
        Some("allow") => "Allow",
        Some("deny") => "Never",
        Some(_) => "Custom",
        None => "Default",
    }
}

fn general_page(app: &mut App, ui: &mut Ui) {
    heading(ui, "General", "");
    card(ui, |ui| {
        egui::Grid::new("general")
            .num_columns(2)
            .spacing([24.0, 12.0])
            .min_col_width(170.0)
            .show(ui, |ui| {
                for (label, key, hint) in [
                    (
                        "Your name in chats",
                        "username",
                        "Uses your system user name when empty",
                    ),
                    (
                        "Shell for commands",
                        "shell",
                        if cfg!(windows) {
                            "e.g. pwsh"
                        } else {
                            "e.g. /bin/bash"
                        },
                    ),
                    ("Default agent", "default_agent", "build"),
                    (
                        "Time zone",
                        "timezone",
                        "e.g. Asia/Kolkata; this computer's when empty",
                    ),
                ] {
                    ui.label(label);
                    let mut value = app.doc.get_str(&[key]).unwrap_or_default();
                    if ui
                        .add_sized(
                            [380.0, 30.0],
                            egui::TextEdit::singleline(&mut value)
                                .hint_text(hint)
                                .margin(Margin::symmetric(8, 6)),
                        )
                        .changed()
                    {
                        app.doc.set_str(&[key], &value);
                        app.sync_raw();
                    }
                    ui.end_row();
                }

                ui.label("Sharing chats");
                let current = app
                    .doc
                    .get_str(&["share"])
                    .unwrap_or_else(|| "manual".into());
                let mut share = current.clone();
                egui::ComboBox::from_id_salt("share")
                    .width(200.0)
                    .selected_text(share_label(&share))
                    .show_ui(ui, |ui| {
                        for value in ["disabled", "manual", "auto"] {
                            ui.selectable_value(&mut share, value.to_string(), share_label(value));
                        }
                    });
                if share != current {
                    app.doc.set(&["share"], json!(share));
                    app.sync_raw();
                }
                ui.end_row();

                ui.label("Snapshots");
                let mut on = app
                    .doc
                    .get(&["snapshots"])
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                if ui
                    .checkbox(&mut on, "Keep snapshots so changes can be undone")
                    .changed()
                {
                    if on {
                        app.doc.remove(&["snapshots"])
                    } else {
                        app.doc.set(&["snapshots"], json!(false))
                    }
                    app.sync_raw();
                }
                ui.end_row();

                ui.label("Automations");
                let mut on = app
                    .doc
                    .get(&["automations"])
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                if ui
                    .checkbox(&mut on, "Allow prompts and commands on a timer or schedule")
                    .changed()
                {
                    if on {
                        app.doc.remove(&["automations"])
                    } else {
                        app.doc.set(&["automations"], json!(false))
                    }
                    app.sync_raw();
                }
                ui.end_row();

                ui.label("Updates");
                muted(
                    ui,
                    "Off in this build. New versions come from your company's software channel.",
                );
                ui.end_row();
            });
    });
}

fn share_label(value: &str) -> &'static str {
    match value {
        "disabled" => "Off",
        "auto" => "Automatic",
        _ => "When I ask",
    }
}

fn policy_page(app: &mut App, ui: &mut Ui) {
    let _ = app;
    heading(
        ui,
        "Company policy",
        "A policy file an administrator installs for everyone on this computer. Users and repositories can't override it.",
    );
    let path = paths::managed_config_file();
    let content = std::fs::read_to_string(&path).ok();
    card(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(RichText::new("Status").strong());
            if content.is_some() {
                badge(ui, "Installed", GOOD)
            } else {
                badge(ui, "Not installed", MUTED)
            }
        });
        ui.label(mono(&path));
        match &content {
            Some(text) => {
                let mut shown = text.clone();
                ui.add(
                    egui::TextEdit::multiline(&mut shown)
                        .code_editor()
                        .desired_rows(10)
                        .desired_width(f32::INFINITY)
                        .interactive(false),
                );
            }
            None => muted(
                ui,
                "The template allows only company-* providers and blocks web fetching, the agent browser, remote pairing, npm plugins and MCP servers.",
            ),
        }
    });
    ui.add_space(6.0);
    card(ui, |ui| {
        ui.label(RichText::new("Install it").strong());
        muted(
            ui,
            "Needs administrator rights, so run this yourself in a terminal:",
        );
        let template = paths::policy_template()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| paths::POLICY_TEMPLATES[0].into());
        let command = if cfg!(windows) {
            format!(
                "New-Item -ItemType Directory -Force \"{}\"; Copy-Item \"{template}\" \"{}\"",
                paths::system_dir().display(),
                path.display()
            )
        } else {
            format!("sudo install -Dm644 \"{template}\" \"{}\"", path.display())
        };
        let mut shown = command.clone();
        ui.add(
            egui::TextEdit::multiline(&mut shown)
                .code_editor()
                .desired_rows(2)
                .desired_width(f32::INFINITY),
        );
        if ui.button("Copy command").clicked() {
            ui.ctx().copy_text(command);
        }
    });
}

fn advanced_page(app: &mut App, ui: &mut Ui) {
    heading(
        ui,
        "Advanced",
        "Every setting is in this file. Edit it here for anything the other pages don't cover.",
    );
    card(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(mono(&app.doc.path));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.button("Open folder").clicked()
                    && let Some(dir) = app.doc.path.parent()
                {
                    std::fs::create_dir_all(dir).ok();
                    open::that_detached(dir).ok();
                }
            });
        });
        ui.add(
            egui::TextEdit::multiline(&mut app.raw)
                .code_editor()
                .desired_rows(18)
                .desired_width(f32::INFINITY)
                .margin(Margin::same(10)),
        );
        if let Some(error) = &app.raw_error {
            ui.label(RichText::new(error.to_string()).color(BAD));
        }
        ui.horizontal(|ui| {
            let changed =
                app.raw.trim_end() != app.doc.text().trim_end() || app.doc.error.is_some();
            if primary(ui, "Use this text", changed).clicked() {
                let text = app.raw.clone();
                match app.doc.replace_text(&text) {
                    Ok(()) => {
                        app.raw_error = None;
                        app.rules = app.read_rules();
                    }
                    Err(error) => app.raw_error = Some(error),
                }
            }
            if ui
                .add_enabled(changed, egui::Button::new("Undo text edits"))
                .clicked()
            {
                app.sync_raw();
            }
            muted(ui, "Then press Save.");
        });
    });
    ui.add_space(6.0);
    card(ui, |ui| {
        ui.label(RichText::new("Locations").strong());
        egui::Grid::new("paths")
            .num_columns(2)
            .spacing([18.0, 6.0])
            .show(ui, |ui| {
                for (label, path) in [
                    ("Settings folder", paths::config_dir()),
                    ("Network allowlist", paths::user_allow_file()),
                    ("Chats, keys and logs", paths::data_dir()),
                    ("Administrator folder", paths::system_dir()),
                ] {
                    muted(ui, label);
                    ui.label(mono(path));
                    ui.end_row();
                }
                muted(ui, "RockyCode program");
                match app.cli.as_ref() {
                    Some(cli) => ui.label(mono(cli.program())),
                    None => ui.label(RichText::new("not found").color(WARN)),
                };
                ui.end_row();
            });
    });
}

fn finish_page(app: &mut App, ui: &mut Ui) {
    let done = matches!(&app.save, SaveState::Done(e) if e.is_empty()) && !app.dirty();
    if done {
        heading(
            ui,
            "You're all set",
            "RockyCode uses these settings from now on, in the terminal and in VS Code.",
        );
        card(ui, |ui| {
            ui.label(RichText::new("Start RockyCode").strong());
            muted(ui, "Open a terminal in your project folder and run:");
            ui.label(
                RichText::new(paths::CLI)
                    .monospace()
                    .size(16.0)
                    .color(ACCENT_TEXT),
            );
            muted(
                ui,
                format!(
                    "Open this app again from the Start menu or your apps list as {} Setup to change anything.",
                    paths::PRODUCT
                ),
            );
        });
        return;
    }
    heading(
        ui,
        "Review and save",
        "Nothing is written until you press Save and finish.",
    );
    let endpoints = app.endpoints();
    card(ui, |ui| {
        egui::Grid::new("summary")
            .num_columns(2)
            .spacing([24.0, 10.0])
            .show(ui, |ui| {
                muted(ui, "Endpoints");
                ui.vertical(|ui| {
                    if endpoints.is_empty() {
                        ui.label(
                            RichText::new("None. Add one so RockyCode has a model.").color(WARN),
                        );
                    }
                    for e in &endpoints {
                        ui.horizontal(|ui| {
                            ui.label(RichText::new(&e.name).strong());
                            ui.label(RichText::new(&e.base_url).monospace().color(MUTED));
                            key_badge(app, ui, &e.id);
                        });
                    }
                });
                ui.end_row();
                muted(ui, "Default model");
                ui.label(
                    app.doc
                        .get_str(&["model"])
                        .unwrap_or_else(|| "Not chosen".into()),
                );
                ui.end_row();
                muted(ui, "Allowed hosts");
                ui.label(if app.allow.is_empty() {
                    "Private network only".into()
                } else {
                    app.allow.join(", ")
                });
                ui.end_row();
                muted(ui, "Permissions");
                let summary: Vec<String> = ACTIONS
                    .iter()
                    .filter_map(|(a, label)| {
                        app.simple_effect(a)
                            .map(|e| format!("{label}: {}", effect_label(Some(&e))))
                    })
                    .collect();
                ui.label(if summary.is_empty() {
                    "RockyCode defaults".into()
                } else {
                    summary.join(" · ")
                });
                ui.end_row();
            });
    });
    if let SaveState::Done(errors) = &app.save {
        for error in errors {
            note(ui, BAD, error.clone());
        }
    }
}
