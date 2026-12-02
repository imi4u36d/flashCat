// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{Emitter, WebviewWindow};

static IMMERSIVE_FULLSCREEN: AtomicBool = AtomicBool::new(false);
static LAST_TOGGLE_MS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn mode(window: &WebviewWindow) -> &'static str {
    if IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst) {
        "immersive"
    } else if window.is_fullscreen().unwrap_or(false) {
        "native"
    } else {
        "none"
    }
}

pub fn toggle_immersive(window: &WebviewWindow) -> Result<&'static str, String> {
    let now = now_ms();
    let prev = LAST_TOGGLE_MS.load(Ordering::SeqCst);
    if now.saturating_sub(prev) < 150 {
        return Ok(mode(window));
    }
    LAST_TOGGLE_MS.store(now, Ordering::SeqCst);
    set_immersive(window, !IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst))
}

#[cfg(target_os = "macos")]
mod macos {
    use std::sync::atomic::Ordering;
    use std::sync::mpsc;

    use objc2_app_kit::{NSApplication, NSApplicationPresentationOptions, NSWindow};
    use objc2_foundation::MainThreadMarker;
    use tauri::{Emitter, WebviewWindow};

    use super::{mode, IMMERSIVE_FULLSCREEN};

    fn run_on_main<T: Send + 'static>(
        window: &WebviewWindow,
        f: impl FnOnce(MainThreadMarker) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        if let Some(mtm) = MainThreadMarker::new() {
            return f(mtm);
        }
        let (tx, rx) = mpsc::channel();
        window
            .run_on_main_thread(move || {
                let result = match MainThreadMarker::new() {
                    Some(mtm) => f(mtm),
                    None => Err("failed to acquire MainThreadMarker on main thread".into()),
                };
                let _ = tx.send(result);
            })
            .map_err(|error| error.to_string())?;
        rx.recv().map_err(|error| error.to_string())?
    }

    pub fn set_immersive(window: &WebviewWindow, enable: bool) -> Result<&'static str, String> {
        let handle = window.clone();
        run_on_main(window, move |mtm| apply_macos(&handle, enable, mtm))
    }

    fn apply_macos(
        window: &WebviewWindow,
        enable: bool,
        mtm: MainThreadMarker,
    ) -> Result<&'static str, String> {
        let ptr = window.ns_window().map_err(|error| error.to_string())?;
        let ns_window = unsafe { &*(ptr as *const NSWindow) };
        let ns_app = NSApplication::sharedApplication(mtm);

        if enable {
            if !IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst)
                && window.is_fullscreen().unwrap_or(false)
            {
                return Err("当前处于系统原生全屏，请先退出后再开启突破刘海全屏".into());
            }
            window
                .set_simple_fullscreen(true)
                .map_err(|error| error.to_string())?;
            if let Some(screen) = ns_window.screen() {
                ns_window.setFrame_display(screen.frame(), true);
            }
            ns_app.setPresentationOptions(
                NSApplicationPresentationOptions::HideDock
                    | NSApplicationPresentationOptions::HideMenuBar,
            );
            ns_window.makeKeyAndOrderFront(None);
            IMMERSIVE_FULLSCREEN.store(true, Ordering::SeqCst);
            let _ = window.emit("window://fullscreen-mode", "immersive");
            Ok("immersive")
        } else {
            if IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst) {
                window
                    .set_simple_fullscreen(false)
                    .map_err(|error| error.to_string())?;
                ns_app.setPresentationOptions(NSApplicationPresentationOptions::Default);
                ns_window.makeKeyAndOrderFront(None);
                IMMERSIVE_FULLSCREEN.store(false, Ordering::SeqCst);
            }
            let next = mode(window);
            let _ = window.emit("window://fullscreen-mode", next);
            Ok(next)
        }
    }

    pub fn on_focus_gained(window: &WebviewWindow) {
        if !IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst) {
            return;
        }
        let handle = window.clone();
        let _ = run_on_main(window, move |mtm| {
            if !IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst) {
                return Ok(());
            }
            let ns_app = NSApplication::sharedApplication(mtm);
            ns_app.setPresentationOptions(
                NSApplicationPresentationOptions::HideDock
                    | NSApplicationPresentationOptions::HideMenuBar,
            );
            if let Ok(ptr) = handle.ns_window() {
                let ns_window = unsafe { &*(ptr as *const NSWindow) };
                if let Some(screen) = ns_window.screen() {
                    ns_window.setFrame_display(screen.frame(), true);
                }
            }
            Ok(())
        });
    }
}

#[cfg(target_os = "macos")]
pub use macos::{on_focus_gained, set_immersive};

#[cfg(not(target_os = "macos"))]
pub fn on_focus_gained(_window: &WebviewWindow) {}

#[cfg(not(target_os = "macos"))]
pub fn set_immersive(window: &WebviewWindow, enable: bool) -> Result<&'static str, String> {
    window
        .set_fullscreen(enable)
        .map_err(|error| error.to_string())?;
    IMMERSIVE_FULLSCREEN.store(enable, Ordering::SeqCst);
    let next = mode(window);
    let _ = window.emit("window://fullscreen-mode", next);
    Ok(next)
}

pub fn exit_any(window: &WebviewWindow) -> Result<&'static str, String> {
    if IMMERSIVE_FULLSCREEN.load(Ordering::SeqCst) {
        set_immersive(window, false)
    } else if window.is_fullscreen().unwrap_or(false) {
        window
            .set_fullscreen(false)
            .map_err(|error| error.to_string())?;
        let _ = window.emit("window://fullscreen-mode", "none");
        Ok("none")
    } else {
        Ok("none")
    }
}
