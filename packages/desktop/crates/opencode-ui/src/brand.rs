//! RockyCode's mark, drawn where upstream draws its OpenCode wordmark (the new-session page, the
//! first-launch splash, Settings › About): the blue rock logo, the VS Code extension's and RockyCode
//! Setup's (`apps/desktop/assets/rockycode/logo.svg`), and the name.

use rune::{El, SurfaceFit, TextStyle, el, row, text};

use crate::palette::Pal;

/// The product name people see.
pub const NAME: &str = "RockyCode";

/// The logo, rasterized once per thread at `PX` square and scaled down where it shows.
#[cfg(not(target_arch = "wasm32"))]
fn logo_pixels() -> Option<rune::Pixels> {
    const LOGO_SVG: &[u8] = include_bytes!("../../../apps/desktop/assets/rockycode/logo.svg");
    const PX: u32 = 512;
    thread_local! {
        static LOGO: std::cell::OnceCell<Option<rune::Pixels>> = const { std::cell::OnceCell::new() };
    }
    LOGO.with(|cell| {
        cell.get_or_init(|| {
            let rgba = rune::image::svg_rgba_cover(LOGO_SVG, PX).ok()?;
            let pixels = rune::Pixels::new();
            pixels.set(PX, PX, rgba);
            Some(pixels)
        })
        .clone()
    })
}

/// The browser build rasterizes no SVG: the name stands alone there.
#[cfg(target_arch = "wasm32")]
fn logo_pixels() -> Option<rune::Pixels> {
    None
}

/// The rock logo, `size` points square (an empty box where it can't be drawn).
pub fn logo(size: f32) -> El {
    let tile = el().key("rockycode-logo").size(size, size).a11y_hidden();
    match logo_pixels() {
        Some(pixels) => tile.pixels_fit(&pixels, SurfaceFit::Fill),
        None => tile,
    }
}

/// The logo and "RockyCode" side by side, `height` points tall.
pub fn mark(p: &Pal, height: f32) -> El {
    let size = (height * 0.5).round().max(12.0);
    row()
        .key("rockycode-mark")
        .center_y()
        .gap((height * 0.2).round())
        .role("img")
        .label(NAME)
        .child(logo(height))
        .child(text(NAME).font(TextStyle::new(size, 640.0).lh(height)).color(p.text).a11y_hidden())
}
