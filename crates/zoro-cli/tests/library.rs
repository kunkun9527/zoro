// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn run(root: &Path, args: &[&str]) -> Value {
    let out = Command::new(env!("CARGO_BIN_EXE_zoro"))
        .arg("--data-dir")
        .arg(root)
        .arg("--json")
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    serde_json::from_slice(&out.stdout)
        .unwrap_or_else(|e| panic!("{args:?}: {e}: {}", String::from_utf8_lossy(&out.stdout)))
}
fn pdf(path: &Path) {
    let text = "BT /F0 12 Tf 10 30 Td (Converter test evidence: output voltage 1.2 V) Tj ET";
    let objects=[
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F0 4 0 R >> >> /Contents 5 0 R >>".to_owned(),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_owned(),
        format!("<< /Length {} >>\nstream\n{text}\nendstream",text.len()),
    ];
    let mut data = "%PDF-1.4\n".to_owned();
    let mut offsets = Vec::new();
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(data.len());
        data.push_str(&format!("{} 0 obj\n{obj}\nendobj\n", i + 1));
    }
    let xref = data.len();
    data.push_str("xref\n0 6\n0000000000 65535 f \n");
    for offset in offsets {
        data.push_str(&format!("{offset:010} 00000 n \n"));
    }
    data.push_str(&format!(
        "trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n{xref}\n%%EOF\n"
    ));
    std::fs::write(path, data).unwrap();
}

#[test]
fn test_real_cli_with_live_connector_and_sqlite() {
    let root = Temp(std::env::temp_dir().join(format!("zoro-cli-test-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir_all(&root.0).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut config = zoro_core::models::AppConfig::default();
    config.connector.port = port;
    std::fs::write(
        root.0.join("config.toml"),
        toml::to_string(&config).unwrap(),
    )
    .unwrap();
    let notifications = Arc::new(AtomicUsize::new(0));
    let count = notifications.clone();
    let stop = Arc::new(AtomicBool::new(false));
    let done = stop.clone();
    let server = std::thread::spawn(move || {
        while !done.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    // Winsock may inherit the listener's nonblocking mode.
                    stream.set_nonblocking(false).unwrap();
                    stream
                        .set_read_timeout(Some(Duration::from_secs(2)))
                        .unwrap();
                    let mut req = Vec::new();
                    let mut buf = [0; 4096];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        let n = match stream.read(&mut buf) {
                            Ok(0) => {
                                panic!("Connection closed before complete HTTP request headers")
                            }
                            Ok(n) => n,
                            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                            Err(e) => panic!("Failed to read HTTP request headers: {e}"),
                        };
                        req.extend_from_slice(&buf[..n]);
                    }
                    let header = String::from_utf8_lossy(&req);
                    // Data requests must never arrive here. Only the UI notice does.
                    assert!(
                        header.starts_with("POST /connector/cli HTTP/1.1"),
                        "{header}"
                    );
                    count.fetch_add(1, Ordering::Relaxed);
                    let _=stream.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(5))
                }
                Err(e) => panic!("{e}"),
            }
        }
    });
    assert_eq!(run(&root.0, &["status"])["paper_count"], 0);
    let source = root.0.join("converter.pdf");
    pdf(&source);
    let paper = run(&root.0, &["add", source.to_str().unwrap()]);
    let id = paper["id"].as_str().unwrap();
    // Concurrent independent SQLite connection stays open for the entire test,
    // equivalent to a desktop library connection.
    let other = zoro_db::Database::open(&root.0.join("library.db")).unwrap();
    assert_eq!(run(&root.0, &["status"])["paper_count"], 1);
    assert_eq!(
        run(&root.0, &["search", "converter"])
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(run(&root.0, &["list"]).as_array().unwrap().len(), 1);
    assert_eq!(run(&root.0, &["get", id])["id"], id);
    run(&root.0, &["collections", "create", "Circuits"]);
    run(&root.0, &["collections", "add", id, "Circuits"]);
    assert_eq!(run(&root.0, &["collections", "list"])[0]["paper_count"], 1);
    run(&root.0, &["tags", "add", id, "power"]);
    assert_eq!(run(&root.0, &["tags", "list"])[0]["name"], "power");
    let note = run(&root.0, &["notes", "add", id, "Important result"]);
    assert_eq!(
        run(&root.0, &["notes", "list", id])[0]["content"],
        "Important result"
    );
    assert_eq!(run(&root.0, &["export", id, "--format", "json"])["id"], id);
    let bib = Command::new(env!("CARGO_BIN_EXE_zoro"))
        .arg("--data-dir")
        .arg(&root.0)
        .args(["export", id, "--format", "bibtex"])
        .output()
        .unwrap();
    assert!(bib.status.success());
    assert!(String::from_utf8_lossy(&bib.stdout).contains("converter"));
    let evidence = run(&root.0, &["evidence", id, "voltage", "--page", "1"]);
    let anchor = &evidence["hits"][0]["anchor"];
    assert_eq!(anchor["page"], 1);
    assert_eq!(anchor["paper_id"], id);
    let file = root.0.join("comparison.json");
    std::fs::write(&file,json!({"id":"test","title":"comparison","rows":[{"metric":"voltage","value":"1.2","unit":"V","conditions":{"load":null},"evidence":anchor}]}).to_string()).unwrap();
    run(&root.0, &["compare", "save", file.to_str().unwrap()]);
    assert_eq!(
        run(&root.0, &["compare", "list"])[0]["rows"][0]["value"],
        "1.2"
    );
    run(&root.0, &["open", id]);
    run(&root.0, &["notes", "delete", note["id"].as_str().unwrap()]);
    run(&root.0, &["tags", "remove", id, "power"]);
    run(&root.0, &["collections", "remove", id, "Circuits"]);
    run(&root.0, &["delete", id]);
    assert_eq!(
        zoro_db::queries::papers::count_papers(&other.conn).unwrap(),
        0
    );
    assert_eq!(run(&root.0, &["status"])["paper_count"], 0);
    // Local library writes must retain the same output and not wake desktop.
    let before_local = notifications.load(Ordering::Relaxed);
    run(&root.0, &["--local", "collections", "create", "LocalOnly"]);
    assert_eq!(notifications.load(Ordering::Relaxed), before_local);
    assert!(run(&root.0, &["collections", "list"])
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["name"] == "LocalOnly"));
    stop.store(true, Ordering::Relaxed);
    server.join().unwrap();
    assert!(notifications.load(Ordering::Relaxed) >= 10);
    // 10 external mutations and one explicit Open; reads and --local are silent.
    assert_eq!(notifications.load(Ordering::Relaxed), 11);
    // The connector is optional: offline library writes still succeed.
    run(&root.0, &["collections", "create", "Offline"]);
}

#[test]
fn test_old_config_mcp_section_is_ignored() {
    let mut config = zoro_core::models::AppConfig::default();
    config.general.language = "zh-CN".into();
    let old = format!(
        "{}\n[mcp]\nenabled=true\ntransport='http'\nport=23121\n",
        toml::to_string(&config).unwrap()
    );
    let recovered: zoro_core::models::AppConfig = toml::from_str(&old).unwrap();
    assert_eq!(recovered.general.language, "zh-CN");
    let saved = toml::to_string(&recovered).unwrap();
    assert!(!saved.contains("[mcp]"));
    assert_eq!(
        toml::from_str::<zoro_core::models::AppConfig>(&saved)
            .unwrap()
            .general
            .language,
        "zh-CN"
    );
}
