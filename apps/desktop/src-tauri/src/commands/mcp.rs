// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{Manager, State};

use crate::sidecar::find_sidecar_binary;

#[derive(Debug, serde::Serialize)]
pub struct McpStatus {
    pub enabled: bool,
    pub running: bool,
    /// TCP transport probe, distinct from existence of the managed process.
    pub listening: bool,
    pub diagnostic_tail: Option<String>,
    pub transport: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub binary_found: bool,
}

#[derive(Debug, serde::Deserialize)]
pub struct UpdateMcpConfigInput {
    pub enabled: Option<bool>,
    pub transport: Option<String>,
    pub port: Option<u16>,
}

fn find_mcp_binary() -> Option<PathBuf> {
    find_sidecar_binary("zoro-mcp", true)
}

fn is_child_running(child: &mut std::process::Child) -> bool {
    matches!(child.try_wait(), Ok(None))
}

fn build_status(state: &AppState) -> Result<McpStatus, String> {
    let config = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {}", e))?;
    let mut mcp_guard = state
        .mcp_child
        .lock()
        .map_err(|e| format!("MCP lock error: {}", e))?;

    let (running, pid) = match mcp_guard.as_mut() {
        Some(child) => {
            if is_child_running(child) {
                (true, Some(child.id()))
            } else {
                *mcp_guard = None;
                (false, None)
            }
        }
        None => (false, None),
    };

    let enabled = config.mcp.enabled;
    let transport = config.mcp.transport.clone();
    let port = config.mcp.port;
    drop(mcp_guard);
    drop(config);
    let listening = running
        && transport == "http"
        && std::net::TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
            std::time::Duration::from_millis(100),
        )
        .is_ok();
    let diagnostic_tail = if running {
        None
    } else {
        state
            .mcp_tail
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().cloned())
            .and_then(|tail| {
                tail.lock().ok().map(|bytes| {
                    String::from_utf8_lossy(&bytes)
                        .lines()
                        .filter(|line| {
                            let low = line.to_ascii_lowercase();
                            ![
                                "key",
                                "token",
                                "password",
                                "secret",
                                "authorization",
                                "credential",
                            ]
                            .iter()
                            .any(|k| low.contains(k))
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                        .chars()
                        .rev()
                        .take(300)
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                        .collect::<String>()
                })
            })
            .filter(|text| !text.is_empty())
    };
    Ok(McpStatus {
        enabled,
        running,
        listening,
        diagnostic_tail,
        transport,
        port,
        pid,
        binary_found: find_mcp_binary().is_some(),
    })
}

/// Start the MCP server as a child process. Called from commands and auto-start.
pub async fn start_mcp_process(app: &tauri::AppHandle) -> Result<McpStatus, String> {
    let gate = app
        .state::<AppState>()
        .mcp_lifecycle
        .clone()
        .lock_owned()
        .await;
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        // Only lifecycle operations are serialized; status/child locks never
        // remain held while awaiting process exit.
        let _gate = gate;
        start_mcp_process_blocking(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn start_mcp_process_blocking(app: &tauri::AppHandle) -> Result<McpStatus, String> {
    let state = app.state::<AppState>();

    let binary = find_mcp_binary().ok_or_else(|| {
        "MCP server binary (zoro-mcp) not found next to the application executable".to_string()
    })?;

    let (transport, port, data_dir) = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        (
            config.mcp.transport.clone(),
            config.mcp.port,
            state.data_dir.to_string_lossy().to_string(),
        )
    };

    let (generation, previous) = {
        let mut guard = state
            .mcp_child
            .lock()
            .map_err(|e| format!("MCP lock error: {e}"))?;
        let generation = state.mcp_generation.fetch_add(1, Ordering::AcqRel) + 1;
        (generation, guard.take())
    };
    if let Some(mut child) = previous {
        let _ = child.kill();
        let _ = child.wait();
    }

    if state.mcp_generation.load(Ordering::Acquire) != generation {
        return Err("MCP startup superseded".into());
    }
    let mut child = std::process::Command::new(&binary)
        .arg("--transport")
        .arg(&transport)
        .arg("--port")
        .arg(port.to_string())
        .arg("--data-dir")
        .arg(&data_dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start MCP server: {}", e))?;

    let diagnostic = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    if let Some(mut stderr) = child.stderr.take() {
        let tail = diagnostic.clone();
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buffer = [0; 1024];
            while let Ok(n) = stderr.read(&mut buffer) {
                if n == 0 {
                    break;
                }
                if let Ok(mut data) = tail.lock() {
                    data.extend_from_slice(&buffer[..n]);
                    if data.len() > 8192 {
                        let excess = data.len() - 8192;
                        data.drain(..excess);
                        if let Some(eol) = data.iter().position(|&b| b == b'\n') {
                            data.drain(..=eol);
                        } else {
                            data.clear();
                        }
                    }
                }
            }
        });
    }
    tracing::info!(
        "MCP server started (PID {}, transport={}, port={})",
        child.id(),
        transport,
        port
    );

    {
        let mut guard = state
            .mcp_child
            .lock()
            .map_err(|e| format!("MCP lock error: {}", e))?;
        if state.mcp_generation.load(Ordering::Acquire) != generation {
            drop(guard);
            let _ = child.kill();
            let _ = child.wait();
            return Err("MCP startup superseded".into());
        }
        if let Ok(mut tail) = state.mcp_tail.lock() {
            *tail = Some(diagnostic);
        }
        *guard = Some(child);
    }

    build_status(&state)
}

fn stop_mcp_process(state: &AppState) -> Result<(), String> {
    let previous = {
        let mut guard = state
            .mcp_child
            .lock()
            .map_err(|e| format!("MCP lock error: {e}"))?;
        state.mcp_generation.fetch_add(1, Ordering::AcqRel);
        guard.take()
    };
    if let Some(mut child) = previous {
        let _ = child.kill();
        let _ = child.wait();
        tracing::info!("MCP server stopped");
    }
    Ok(())
}

#[tauri::command]
pub async fn get_mcp_status(state: State<'_, AppState>) -> Result<McpStatus, String> {
    build_status(&state)
}

#[tauri::command]
pub async fn update_mcp_config(
    state: State<'_, AppState>,
    input: UpdateMcpConfigInput,
) -> Result<McpStatus, String> {
    {
        let mut config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        if let Some(enabled) = input.enabled {
            config.mcp.enabled = enabled;
        }
        if let Some(ref transport) = input.transport {
            config.mcp.transport = transport.clone();
        }
        if let Some(port) = input.port {
            config.mcp.port = port;
        }
        crate::storage::config::save_config(&state.data_dir, &config)
            .map_err(|e| format!("Failed to save config: {}", e))?;
    }
    build_status(&state)
}

#[tauri::command]
pub async fn start_mcp_server(app: tauri::AppHandle) -> Result<McpStatus, String> {
    start_mcp_process(&app).await
}

#[tauri::command]
pub async fn stop_mcp_server(app: tauri::AppHandle) -> Result<McpStatus, String> {
    let gate = app
        .state::<AppState>()
        .mcp_lifecycle
        .clone()
        .lock_owned()
        .await;
    tokio::task::spawn_blocking(move || {
        let _gate = gate;
        let state = app.state::<AppState>();
        stop_mcp_process(&state)?;
        build_status(&state)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restart_mcp_server(app: tauri::AppHandle) -> Result<McpStatus, String> {
    start_mcp_process(&app).await
}
