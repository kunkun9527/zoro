// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use std::{
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WindowEvent,
};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};
use zoro_core::desktop::{ExitAction, Geometry, PdfJobs, WorkArea};

const TRAY: &str = "zoro";
const OPEN: &str = "zoro-tray-open";
const QUIT: &str = "zoro-tray-quit";

/// The lock is scoped to the actual library and connector port. OS advisory
/// locks release on process death, including crashes; there is no stale PID.
pub enum Instance {
    First(Option<File>),
    Focused,
    Busy,
}

pub fn claim_instance(data_dir: &Path, port: u16) -> Instance {
    use sha2::{Digest, Sha256};
    if let Err(error) = fs::create_dir_all(data_dir) {
        tracing::warn!(%error, "Cannot prepare single-instance scope");
        return Instance::First(None);
    }
    let Ok(canonical) = data_dir.canonicalize() else {
        return Instance::First(None);
    };
    let digest = Sha256::digest(format!("{}:{port}", canonical.display()).as_bytes());
    let path = std::env::temp_dir().join(format!("zoro-desktop-{digest:x}.lock"));
    let file = match OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
    {
        Ok(file) => file,
        Err(error) => {
            tracing::warn!(%error, "Single-instance lock unavailable; trying connector");
            return if zoro_core::desktop::focus_existing(port, &canonical) {
                Instance::Focused
            } else {
                Instance::First(None)
            };
        }
    };
    // Allow a just-starting instance time to bind its connector. Only a
    // positive focus acknowledgment causes the normal secondary launch to exit.
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match file.try_lock() {
            Ok(()) => return Instance::First(Some(file)),
            Err(fs::TryLockError::WouldBlock) => {
                if zoro_core::desktop::focus_existing(port, &canonical) {
                    return Instance::Focused;
                }
                if Instant::now() >= deadline {
                    tracing::warn!("Same-library desktop is still starting or not responding to focus; retry opening Zoro");
                    return Instance::Busy;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(fs::TryLockError::Error(error)) => {
                tracing::warn!(%error, "Single-instance lock unavailable");
                return if zoro_core::desktop::focus_existing(port, &canonical) {
                    Instance::Focused
                } else {
                    Instance::First(None)
                };
            }
        }
    }
}

pub struct DesktopState {
    pub jobs: Mutex<PdfJobs>,
    tray_ready: AtomicBool,
    confirming: AtomicBool,
    language: Mutex<String>,
    geometry_path: PathBuf,
    geometry: Mutex<Option<Geometry>>,
    geometry_epoch: AtomicU64,
    geometry_scheduled: AtomicBool,
}

impl DesktopState {
    pub fn new(data_dir: &Path) -> Self {
        let geometry_path = data_dir.join("window-state.json");
        let geometry = fs::read(&geometry_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Geometry>(&bytes).ok())
            .filter(|g| g.width > 0 && g.height > 0);
        Self {
            jobs: Mutex::new(PdfJobs::default()),
            tray_ready: AtomicBool::new(false),
            confirming: AtomicBool::new(false),
            language: Mutex::new("en".into()),
            geometry_path,
            geometry: Mutex::new(geometry),
            geometry_epoch: AtomicU64::new(0),
            geometry_scheduled: AtomicBool::new(false),
        }
    }
}

fn strings(app: &AppHandle) -> serde_json::Value {
    let state = app.state::<DesktopState>();
    let lang = state.language.lock().map(|l| l.clone()).unwrap_or_default();
    let file = match lang.as_str() {
        "zh-CN" => include_str!("../../src/locales/zh-CN.json"),
        "ja" => include_str!("../../src/locales/ja.json"),
        "ko" => include_str!("../../src/locales/ko.json"),
        "es" => include_str!("../../src/locales/es.json"),
        "fr" => include_str!("../../src/locales/fr.json"),
        "de" => include_str!("../../src/locales/de.json"),
        "pt" => include_str!("../../src/locales/pt.json"),
        "ru" => include_str!("../../src/locales/ru.json"),
        _ => include_str!("../../src/locales/en.json"),
    };
    serde_json::from_str(file).unwrap_or_default()
}

fn label(strings: &serde_json::Value, key: &str, fallback: &str) -> String {
    strings["desktop"][key]
        .as_str()
        .unwrap_or(fallback)
        .to_owned()
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let tr = strings(app);
    let open = MenuItem::with_id(
        app,
        OPEN,
        label(&tr, "open", "Open Zoro"),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        QUIT,
        label(&tr, "quit", "Quit Zoro"),
        true,
        None::<&str>,
    )?;
    Menu::with_items(app, &[&open, &quit])
}

pub fn setup(app: &AppHandle) {
    restore_geometry(app);
    let result = (|| {
        let icon = app
            .default_window_icon()
            .cloned()
            .ok_or_else(|| tauri::Error::AssetNotFound("window icon".into()))?;
        TrayIconBuilder::with_id(TRAY)
            .icon(icon)
            .tooltip("Zoro")
            .menu(&tray_menu(app)?)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().0.as_str() {
                OPEN => {
                    let _ = focus(app);
                }
                QUIT => request_exit(app),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    }
                ) {
                    let _ = focus(tray.app_handle());
                }
            })
            .build(app)
    })();
    match result {
        Ok(_) => {
            app.state::<DesktopState>()
                .tray_ready
                .store(true, Ordering::Release);
        }
        Err(error) => {
            tracing::warn!(%error, "System tray unavailable; close will keep normal exit behavior")
        }
    }
}

pub fn set_language(app: &AppHandle, lang: &str) {
    let state = app.state::<DesktopState>();
    if let Ok(mut saved) = state.language.lock() {
        *saved = lang.to_owned();
    }
    if let Some(tray) = app.tray_by_id(TRAY) {
        if let Ok(menu) = tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    update_tooltip(app);
}

pub fn focus(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("Main window unavailable")?;
    window.show().map_err(|e| e.to_string())?;
    // Do not disturb a maximized window, only restore a minimized one.
    if window.is_minimized().unwrap_or(false) {
        window.unminimize().map_err(|e| e.to_string())?;
    }
    window.set_focus().map_err(|e| e.to_string())
}

fn hide(app: &AppHandle) -> bool {
    let state = app.state::<DesktopState>();
    if !state.tray_ready.load(Ordering::Acquire) {
        return false;
    }
    persist_geometry(app);
    app.get_webview_window("main")
        .is_some_and(|window| window.hide().is_ok())
}

pub fn update_tooltip(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let count = state
        .jobs
        .lock()
        .map(|jobs| jobs.active())
        .unwrap_or_default();
    if let Some(tray) = app.tray_by_id(TRAY) {
        let tooltip = if count == 0 {
            "Zoro".to_owned()
        } else {
            label(
                &strings(app),
                "translating",
                "Zoro · {{count}} PDF translation task(s)",
            )
            .replace("{{count}}", &count.to_string())
        };
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

/// Register before spawning the background job; RAII also clears status when
/// the task errors or unwinds. Never hold the job lock while calling the UI.
pub struct PdfActivity(AppHandle);

impl PdfActivity {
    pub fn begin(app: &AppHandle) -> Result<Self, String> {
        if !app
            .state::<DesktopState>()
            .jobs
            .lock()
            .map_err(|e| e.to_string())?
            .start()
        {
            return Err(
                "Zoro is exiting. Please reopen Zoro before starting a translation.".into(),
            );
        }
        update_tooltip(app);
        Ok(Self(app.clone()))
    }
}

impl Drop for PdfActivity {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.0.state::<DesktopState>().jobs.lock() {
            jobs.finish();
        }
        update_tooltip(&self.0);
    }
}

/// Window button close is distinct from explicit Quit, which always bypasses
/// the close-to-tray preference. Minimize is never intercepted.
pub fn window_event(app: &AppHandle, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let close_to_tray = app
                .state::<crate::AppState>()
                .config
                .lock()
                .map(|cfg| cfg.general.close_to_tray)
                .unwrap_or(false);
            if !close_to_tray || !hide(app) {
                request_exit(app);
            }
        }
        WindowEvent::Moved(_)
        | WindowEvent::Resized(_)
        | WindowEvent::ScaleFactorChanged { .. } => schedule_geometry(app),
        _ => {}
    }
}

pub fn allow_exit(app: &AppHandle) -> bool {
    app.state::<DesktopState>()
        .jobs
        .lock()
        .map(|jobs| jobs.exiting())
        .unwrap_or(false)
}

pub fn request_exit(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let action = state
        .jobs
        .lock()
        .map(|mut jobs| jobs.request_exit())
        .unwrap_or(ExitAction::Confirm);
    if action == ExitAction::Exit {
        persist_geometry(app);
        app.exit(0);
        return;
    }
    if state.confirming.swap(true, Ordering::AcqRel) {
        return;
    }
    let _ = focus(app);
    let lang = strings(app);
    let keep = if state.tray_ready.load(Ordering::Acquire) {
        label(&lang, "hideContinue", "Hide and continue translation")
    } else {
        label(&lang, "keepOpen", "Keep Zoro open")
    };
    let force = label(&lang, "forceExit", "Force quit");
    let cancel = label(&lang, "cancel", "Cancel");
    let app = app.clone();
    let callback_app = app.clone();
    app.dialog()
        .message(label(
            &lang,
            "exitWarning",
            "PDF translations are still running. Quitting interrupts them.",
        ))
        .title("Zoro")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            keep.clone(),
            force.clone(),
            cancel,
        ))
        .show_with_result(move |result| {
            let state = callback_app.state::<DesktopState>();
            state.confirming.store(false, Ordering::Release);
            let force_chosen =
                result == MessageDialogResult::No || result == MessageDialogResult::Custom(force);
            let keep_chosen =
                result == MessageDialogResult::Yes || result == MessageDialogResult::Custom(keep);
            if force_chosen {
                if let Ok(mut jobs) = state.jobs.lock() {
                    jobs.force_exit();
                }
                persist_geometry(&callback_app);
                callback_app.exit(0);
            } else if keep_chosen {
                let _ = hide(&callback_app);
            }
        });
}

fn as_area(monitor: &tauri::Monitor) -> WorkArea {
    let rect = monitor.work_area();
    WorkArea {
        x: rect.position.x,
        y: rect.position.y,
        width: rect.size.width,
        height: rect.size.height,
    }
}

fn restore_geometry(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let saved = state.geometry.lock().ok().and_then(|g| *g);
    if let Some(saved) = saved {
        if let Ok(areas) = window.available_monitors() {
            let areas: Vec<_> = areas.iter().map(as_area).collect();
            if let Some(primary) = window
                .primary_monitor()
                .ok()
                .flatten()
                .as_ref()
                .map(as_area)
                .or_else(|| areas.first().copied())
            {
                let geometry = saved.restore(&areas, primary);
                let _ = window.set_size(PhysicalSize::new(geometry.width, geometry.height));
                let _ = window.set_position(PhysicalPosition::new(geometry.x, geometry.y));
                if geometry.maximized {
                    let _ = window.maximize();
                }
                if let Ok(mut slot) = state.geometry.lock() {
                    *slot = Some(geometry);
                }
            }
        }
    } else {
        capture_geometry(app);
    }
}

fn capture_geometry(app: &AppHandle) -> Option<Geometry> {
    let state = app.state::<DesktopState>();
    let window = app.get_webview_window("main")?;
    if window.is_minimized().ok()? {
        return None;
    }
    let maximized = window.is_maximized().ok()?;
    let mut stored = state.geometry.lock().ok()?;
    let normal = if maximized || window.is_fullscreen().unwrap_or(false) {
        let mut previous = (*stored)?;
        previous.maximized = maximized;
        previous
    } else {
        let pos = window.outer_position().ok()?;
        let size = window.inner_size().ok()?;
        if size.width == 0 || size.height == 0 {
            return None;
        }
        Geometry {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            maximized,
        }
    };
    *stored = Some(normal);
    Some(normal)
}

fn persist_geometry(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let geometry =
        capture_geometry(app).or_else(|| state.geometry.lock().ok().and_then(|saved| *saved));
    let Some(geometry) = geometry else {
        return;
    };
    let Ok(bytes) = serde_json::to_vec(&geometry) else {
        return;
    };
    // Same-directory temp + rename preserves the prior valid state if writing fails.
    let tmp = state
        .geometry_path
        .with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    if let Err(error) = fs::write(&tmp, bytes).and_then(|()| fs::rename(&tmp, &state.geometry_path))
    {
        let _ = fs::remove_file(&tmp);
        tracing::warn!(%error, "Could not save window geometry");
    }
}

fn schedule_geometry(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    state.geometry_epoch.fetch_add(1, Ordering::Relaxed);
    if state.geometry_scheduled.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let state = app.state::<DesktopState>();
            let current = state.geometry_epoch.load(Ordering::Relaxed);
            tokio::time::sleep(Duration::from_millis(250)).await;
            if state.geometry_epoch.load(Ordering::Relaxed) != current {
                continue;
            }
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                handle
                    .state::<DesktopState>()
                    .geometry_scheduled
                    .store(false, Ordering::Release);
                persist_geometry(&handle);
            });
            break;
        }
    });
}

#[tauri::command]
pub async fn get_close_to_tray(state: tauri::State<'_, crate::AppState>) -> Result<bool, String> {
    Ok(state
        .config
        .lock()
        .map_err(|e| e.to_string())?
        .general
        .close_to_tray)
}

#[tauri::command]
pub async fn set_close_to_tray(
    state: tauri::State<'_, crate::AppState>,
    enabled: bool,
) -> Result<(), String> {
    let mut config = state.config.lock().map_err(|e| e.to_string())?;
    let mut next = config.clone();
    next.general.close_to_tray = enabled;
    crate::storage::config::save_config(&state.data_dir, &next).map_err(|e| e.to_string())?;
    *config = next;
    Ok(())
}
