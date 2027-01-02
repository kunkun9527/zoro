// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Geometry {
    pub fn load(path: &std::path::Path) -> Option<Self> {
        let bytes = std::fs::read(path).ok()?;
        let value: Self = serde_json::from_slice(&bytes).ok()?;
        (value.width > 0 && value.height > 0).then_some(value)
    }

    /// Persist a complete snapshot without truncating the previous good one.
    pub fn save(self, path: &std::path::Path) -> std::io::Result<()> {
        let bytes = serde_json::to_vec(&self).map_err(std::io::Error::other)?;
        let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = std::fs::write(&temp, bytes).and_then(|()| std::fs::rename(&temp, path));
        if result.is_err() {
            let _ = std::fs::remove_file(&temp);
        }
        result
    }

    /// Physical pixels, including negative coordinates on secondary screens.
    /// Keep the complete normal rectangle within one work area. If its center
    /// is no longer on a monitor, center on the current primary screen.
    pub fn restore(self, areas: &[WorkArea], primary: WorkArea) -> Self {
        let cx = i64::from(self.x) + i64::from(self.width) / 2;
        let cy = i64::from(self.y) + i64::from(self.height) / 2;
        let contains = |a: &&WorkArea| {
            cx >= i64::from(a.x)
                && cy >= i64::from(a.y)
                && cx < i64::from(a.x) + i64::from(a.width)
                && cy < i64::from(a.y) + i64::from(a.height)
        };
        let found = areas.iter().find(contains).copied();
        let area = found.unwrap_or(primary);
        let width = self.width.max(1).min(area.width.max(1));
        let height = self.height.max(1).min(area.height.max(1));
        let coord = |old: i32, origin: i32, span: u32, size: u32| {
            let low = i64::from(origin);
            let high = low + i64::from(span.saturating_sub(size));
            let value = if found.is_some() {
                i64::from(old).clamp(low, high)
            } else {
                low + (high - low) / 2
            };
            value.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
        };
        Self {
            x: coord(self.x, area.x, area.width, width),
            y: coord(self.y, area.y, area.height, height),
            width,
            height,
            maximized: self.maximized,
        }
    }
}

/// Only needed for a mutation spanning library SQLite and the app config.
/// Existing batch HTML fetching, storage info and sync paths may hold the
/// database guard while reading config. Never wait for the DB while holding
/// config. Common config-first read paths release their snapshot guard first.
pub fn lock_library_config<'a, D, C>(
    database: &'a std::sync::Mutex<D>,
    config: &'a std::sync::Mutex<C>,
) -> Result<(std::sync::MutexGuard<'a, D>, std::sync::MutexGuard<'a, C>), String> {
    let database = database.lock().map_err(|e| e.to_string())?;
    let config = config.lock().map_err(|e| e.to_string())?;
    Ok((database, config))
}

#[derive(Debug, Default)]
pub struct PdfJobs {
    active: usize,
    exiting: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ExitAction {
    Exit,
    Confirm,
}

impl PdfJobs {
    pub fn start(&mut self) -> bool {
        if self.exiting {
            return false;
        }
        self.active += 1;
        true
    }
    pub fn finish(&mut self) {
        self.active = self.active.saturating_sub(1);
    }
    pub fn active(&self) -> usize {
        self.active
    }
    pub fn exiting(&self) -> bool {
        self.exiting
    }
    pub fn request_exit(&mut self) -> ExitAction {
        if self.exiting || self.active == 0 {
            self.exiting = true;
            ExitAction::Exit
        } else {
            ExitAction::Confirm
        }
    }
    pub fn force_exit(&mut self) {
        self.exiting = true;
    }
    pub fn cancel_exit(&mut self) {
        self.exiting = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_geometry_removal_and_negative_screen() {
        let main = WorkArea {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
        };
        let external = WorkArea {
            x: -1920,
            y: -200,
            width: 1920,
            height: 1080,
        };
        let geo = Geometry {
            x: -1700,
            y: -100,
            width: 1200,
            height: 800,
            maximized: true,
        };
        assert_eq!(geo.restore(&[main, external], main), geo);
        let recovered = geo.restore(&[main], main);
        assert_eq!((recovered.x, recovered.y), (360, 120));
        assert!(recovered.maximized);
        let oversized = Geometry {
            width: u32::MAX,
            height: 2200,
            ..geo
        }
        .restore(&[main], main);
        assert_eq!(
            (oversized.x, oversized.y, oversized.width, oversized.height),
            (0, 0, 1920, 1040)
        );
        let partly_visible = Geometry {
            x: 1500,
            y: 800,
            width: 600,
            height: 400,
            ..geo
        }
        .restore(&[main], main);
        assert_eq!((partly_visible.x, partly_visible.y), (1320, 640));
    }

    #[test]
    fn test_geometry_roundtrip_and_corrupt_fallback() {
        let dir = std::env::temp_dir().join(format!("zoro-geometry-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("window-state.json");
        let a = Geometry {
            x: -800,
            y: 30,
            width: 900,
            height: 700,
            maximized: false,
        };
        assert!(Geometry::load(&path).is_none());
        a.save(&path).unwrap();
        assert_eq!(Geometry::load(&path), Some(a));
        let b = Geometry {
            maximized: true,
            ..a
        };
        b.save(&path).unwrap();
        assert_eq!(Geometry::load(&path), Some(b));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::write(&path, b"invalid").unwrap();
        assert!(Geometry::load(&path).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_geometry_exact_monitor_boundary_and_invalid_dimension() {
        let primary = WorkArea {
            x: 0,
            y: 0,
            width: 100,
            height: 100,
        };
        let secondary = WorkArea {
            x: 100,
            y: 0,
            width: 100,
            height: 100,
        };
        let window = Geometry {
            x: 90,
            y: 10,
            width: 20,
            height: 10,
            maximized: false,
        };
        // The center y=15,x=100 belongs to the second, half-open work area.
        assert_eq!(window.restore(&[primary, secondary], primary).x, 100);
        let dir =
            std::env::temp_dir().join(format!("zoro-geometry-invalid-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("window-state.json");
        Geometry { width: 0, ..window }.save(&path).unwrap();
        assert_eq!(Geometry::load(&path), None);
        Geometry {
            height: 0,
            ..window
        }
        .save(&path)
        .unwrap();
        assert_eq!(Geometry::load(&path), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn test_dual_resource_reset_gets_db_before_config() {
        use std::sync::{mpsc, Arc, Mutex};
        let db = Arc::new(Mutex::new(()));
        let cfg = Arc::new(Mutex::new(()));
        // Poison DB deliberately: the first resource must fail immediately
        // without waiting for the independently held config. Reversed order
        // would block while this test holds config.
        let poisoned = db.clone();
        let _ = std::thread::spawn(move || {
            let _guard = poisoned.lock().unwrap();
            panic!("test DB poison");
        })
        .join();
        let guard = cfg.lock().unwrap();
        let (tx, rx) = mpsc::channel();
        let other = cfg.clone();
        let worker = std::thread::spawn(move || {
            tx.send(lock_library_config(&db, &other).is_err()).unwrap();
        });
        assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(1)), Ok(true));
        drop(guard);
        worker.join().unwrap();
        let db = Mutex::new(7);
        let cfg = Mutex::new(9);
        let (mut a, mut b) = lock_library_config(&db, &cfg).unwrap();
        *a = 1;
        *b = 2;
        drop((a, b));
        assert_eq!((*db.lock().unwrap(), *cfg.lock().unwrap()), (1, 2));
    }

    #[test]
    fn test_exit_gate_and_parallel_pdf_tasks() {
        let mut jobs = PdfJobs::default();
        assert!(jobs.start());
        assert!(jobs.start());
        assert_eq!(jobs.request_exit(), ExitAction::Confirm);
        jobs.finish();
        assert_eq!(jobs.active(), 1);
        assert_eq!(jobs.request_exit(), ExitAction::Confirm);
        jobs.finish();
        assert_eq!(jobs.request_exit(), ExitAction::Exit);
        assert!(!jobs.start());
        jobs.cancel_exit();
        assert!(jobs.start());
        jobs.force_exit();
        assert!(!jobs.start());
    }

    #[test]
    fn test_old_general_config_and_trim() {
        use crate::models::AppConfig;
        let mut old = serde_json::to_value(AppConfig::default()).unwrap();
        let general = old["general"].as_object_mut().unwrap();
        general.remove("close_to_tray");
        general.remove("log_to_file");
        let mut config: AppConfig = serde_json::from_value(old.clone()).unwrap();
        assert!(!config.general.close_to_tray);
        assert!(!config.general.log_to_file);
        assert!(AppConfig::default().general.log_to_file);
        old["general"]["log_to_file"] = false.into();
        assert!(
            !serde_json::from_value::<AppConfig>(old)
                .unwrap()
                .general
                .log_to_file
        );
        config.ai.model = " \t模型  ".into();
        config.ai.base_url = " https://example.invalid/v1 ".into();
        config.ai.api_key = " keep raw ".into();
        config.ai.pdf_translation.custom_model = " p ".into();
        config.ai.pdf_translation.custom_base_url = " https://provider.invalid/ ".into();
        config.ai.pdf_translation.babeldoc_command = " C:\\Program Files\\babeldoc.exe  ".into();
        config.ai.task_model_defaults.quick_translation = " quick ".into();
        config.ai.task_model_defaults.normal_translation = " normal ".into();
        config.ai.task_model_defaults.heavy_translation = " heavy ".into();
        config.ai.task_model_defaults.glossary_extraction = " glossary ".into();
        config.ai.trim_identifiers();
        assert_eq!(config.ai.model, "模型");
        assert_eq!(config.ai.base_url, "https://example.invalid/v1");
        assert_eq!(config.ai.api_key, " keep raw ");
        assert_eq!(config.ai.pdf_translation.custom_model, "p");
        assert_eq!(
            config.ai.pdf_translation.custom_base_url,
            "https://provider.invalid/"
        );
        assert_eq!(
            config.ai.pdf_translation.babeldoc_command,
            "C:\\Program Files\\babeldoc.exe"
        );
        let models = config.ai.task_model_defaults;
        assert_eq!(
            [
                models.quick_translation,
                models.normal_translation,
                models.heavy_translation,
                models.glossary_extraction
            ],
            ["quick", "normal", "heavy", "glossary"]
        );
        let mut prefs = crate::research::WorkflowPrefs {
            review_model: " reviewer ".into(),
            term_extraction_model: " extractor ".into(),
            ..Default::default()
        };
        prefs.trim_identifiers();
        assert_eq!(
            (
                prefs.review_model.as_str(),
                prefs.term_extraction_model.as_str()
            ),
            ("reviewer", "extractor")
        );
    }
}

/// Local focus protocol: a browser request cannot supply this native-only
/// handshake (the server also rejects Origin). An unrelated service on the
/// configured port cannot satisfy a generic HTTP 200.
#[derive(Debug, Serialize, Deserialize)]
pub struct FocusRequest {
    pub data_dir: std::path::PathBuf,
    pub nonce: String,
}

impl FocusRequest {
    pub fn matches(&self, expected: &std::path::Path) -> bool {
        !self.nonce.is_empty()
            && uuid::Uuid::parse_str(&self.nonce).is_ok()
            && expected
                .canonicalize()
                .ok()
                .zip(self.data_dir.canonicalize().ok())
                .is_some_and(|(a, b)| a == b)
    }
}

pub fn focus_existing(port: u16, data_dir: &std::path::Path) -> bool {
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, SocketAddr, TcpStream};
    use std::time::{Duration, Instant};
    let Ok(data_dir) = data_dir.canonicalize() else {
        return false;
    };
    let nonce = uuid::Uuid::new_v4().to_string();
    let Ok(body) = serde_json::to_vec(&FocusRequest {
        data_dir,
        nonce: nonce.clone(),
    }) else {
        return false;
    };
    let timeout = Duration::from_millis(500);
    let deadline = Instant::now() + timeout;
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    if stream.set_read_timeout(Some(timeout)).is_err()
        || stream.set_write_timeout(Some(timeout)).is_err()
    {
        return false;
    }
    let header = format!("POST /connector/focus HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
    if stream
        .write_all(header.as_bytes())
        .and_then(|()| stream.write_all(&body))
        .is_err()
    {
        return false;
    }
    // Only inspect the short response headers, never an unbounded body.
    let mut answer = Vec::new();
    let mut buf = [0; 1024];
    while answer.len() < 8192 {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || stream.set_read_timeout(Some(remaining)).is_err() {
            return false;
        }
        let Ok(n) = stream.read(&mut buf) else {
            return false;
        };
        if n == 0 {
            break;
        }
        answer.extend_from_slice(&buf[..n]);
        if answer.windows(4).any(|v| v == b"\r\n\r\n") {
            break;
        }
    }
    let Ok(answer) = std::str::from_utf8(&answer) else {
        return false;
    };
    let Some((head, _)) = answer.split_once("\r\n\r\n") else {
        return false;
    };
    let mut lines = head.lines();
    lines
        .next()
        .is_some_and(|line| line.split_ascii_whitespace().nth(1) == Some("204"))
        && lines.any(|line| {
            line.split_once(':').is_some_and(|(key, value)| {
                key.eq_ignore_ascii_case("x-zoro-focus-ack") && value.trim() == nonce
            })
        })
}

#[cfg(test)]
mod focus_tests {
    #[test]
    fn test_loopback_focus_ack_and_wrong_data_dir() {
        use super::*;
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        let root = std::env::current_dir().unwrap();
        for correct in [true, false] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let expected = if correct {
                root.clone()
            } else {
                root.join("different-library")
            };
            let task = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                assert_eq!(first, "POST /connector/focus HTTP/1.1\r\n");
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.strip_prefix("Content-Length:") {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let req: FocusRequest = serde_json::from_slice(&body).unwrap();
                if req.matches(&expected) {
                    write!(stream,"HTTP/1.1 204 No Content\r\nX-Zoro-Focus-Ack: {}\r\nConnection: close\r\n\r\n",req.nonce).unwrap();
                } else {
                    // Even a generic 204 does not certify a focused instance.
                    write!(
                        stream,
                        "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
                    )
                    .unwrap();
                }
            });
            assert_eq!(focus_existing(port, &root), correct);
            task.join().unwrap();
        }
    }
}
