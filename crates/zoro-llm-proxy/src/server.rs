// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

//! Axum-based local OpenAI-compatible proxy server.
//! Forwards requests to upstream providers with routing, retry, and health tracking.

use crate::config::{ApiFormat, ProxyConfig, RoutingStrategy, UpstreamProvider};
use crate::error::ProxyError;
use crate::health::{HealthTracker, ProviderHealthStatus};
use crate::router::Router;

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::{get, post};
use axum::Json;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::sync::RwLock;

// ── Shared state ─────────────────────────────────────────────────────────────

struct ProxyState {
    providers: RwLock<Vec<UpstreamProvider>>,
    router: Router,
    health: HealthTracker,
    max_retries: usize,
    access_token: RwLock<String>,
    http_client: reqwest::Client,
}

// ── ProxyServer public API ───────────────────────────────────────────────────

/// A running local LLM proxy server instance.
pub struct ProxyServer {
    state: Arc<ProxyState>,
    /// The actual port the server is listening on.
    port: u16,
    /// Shutdown signal sender.
    shutdown_tx: tokio::sync::watch::Sender<bool>,
}

impl ProxyServer {
    /// Start the proxy server with the given configuration.
    /// Returns once the server is listening; call `shutdown()` to stop.
    pub async fn start(
        config: ProxyConfig,
        network_proxy: &zoro_core::models::ProxyConfig,
    ) -> Result<Self, ProxyError> {
        let health = HealthTracker::new();

        // Initialize health records for all providers
        for p in &config.providers {
            health.ensure_provider(&p.id);
        }

        let state = Arc::new(ProxyState {
            providers: RwLock::new(config.providers),
            router: Router::new(config.routing_strategy),
            health,
            max_retries: config.max_retries,
            access_token: RwLock::new(config.access_token),
            http_client: zoro_core::http_client::build_http_client(network_proxy)
                .timeout(std::time::Duration::from_secs(300))
                .build()
                .unwrap_or_default(),
        });

        let app = axum::Router::new()
            .route("/v1/chat/completions", post(handle_chat_completions))
            .route("/v1/models", get(handle_list_models))
            .route("/health", get(handle_health))
            .with_state(state.clone());

        let addr = format!("{}:{}", config.listen_addr, config.port);
        let listener = tokio::net::TcpListener::bind(&addr)
            .await
            .map_err(|e| ProxyError::Bind(format!("{}: {}", addr, e)))?;

        let actual_port = listener
            .local_addr()
            .map(|a| a.port())
            .unwrap_or(config.port);

        tracing::info!(
            addr = %addr,
            port = actual_port,
            "LLM proxy server started"
        );

        let (shutdown_tx, mut shutdown_rx) = tokio::sync::watch::channel(false);

        tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = shutdown_rx.changed().await;
                })
                .await
                .ok();
        });

        Ok(Self {
            state,
            port: actual_port,
            shutdown_tx,
        })
    }

    /// Get the port the server is actually listening on.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Hot-update the upstream provider list without restarting the server.
    pub async fn update_providers(&self, providers: Vec<UpstreamProvider>) {
        // Ensure health records exist for new providers
        for p in &providers {
            self.state.health.ensure_provider(&p.id);
        }
        *self.state.providers.write().await = providers;
        tracing::info!("LLM proxy: providers updated");
    }

    /// Hot-update the routing strategy.
    pub fn update_strategy(&self, strategy: RoutingStrategy) {
        self.state.router.set_strategy(strategy);
        tracing::info!(strategy = ?strategy, "LLM proxy: routing strategy updated");
    }

    /// Hot-update the access token.
    pub async fn update_access_token(&self, token: String) {
        *self.state.access_token.write().await = token;
    }

    /// Get health status of all providers.
    pub fn health_status(&self) -> Vec<ProviderHealthStatus> {
        self.state.health.all_statuses()
    }

    /// Gracefully shut down the server.
    pub fn shutdown(self) {
        let _ = self.shutdown_tx.send(true);
        tracing::info!("LLM proxy server shutting down");
    }
}

// ── Request / response types ─────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
struct ChatCompletionRequest {
    model: String,
    messages: Vec<serde_json::Value>,
    #[serde(default)]
    stream: bool,
    #[serde(flatten)]
    rest: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct ModelListResponse {
    object: &'static str,
    data: Vec<ModelInfo>,
}

#[derive(Debug, Serialize)]
struct ModelInfo {
    id: String,
    object: &'static str,
    owned_by: String,
}

#[derive(Debug, Serialize)]
struct ErrorResponse {
    error: ErrorDetail,
}

#[derive(Debug, Serialize)]
struct ErrorDetail {
    message: String,
    r#type: &'static str,
    code: u16,
}

// ── Handlers ─────────────────────────────────────────────────────────────────

async fn handle_chat_completions(
    State(state): State<Arc<ProxyState>>,
    headers: HeaderMap,
    Json(mut req): Json<ChatCompletionRequest>,
) -> Response {
    // Check access token if configured
    {
        let token = state.access_token.read().await;
        if !token.is_empty() {
            let auth = headers
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            let expected = format!("Bearer {}", *token);
            if auth != expected {
                return error_response(StatusCode::UNAUTHORIZED, "Invalid access token");
            }
        }
    }

    let providers = state.providers.read().await;
    let requested_model = req.model.clone();

    // First routing attempt
    let target = match state
        .router
        .select(&requested_model, &providers, &state.health)
    {
        Some(t) => t,
        None => {
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                &format!(
                    "No healthy provider available for model '{}'",
                    requested_model
                ),
            );
        }
    };

    // Attempt to forward the request, with retries on failure
    let mut tried_provider_ids: Vec<String> = Vec::new();
    let mut tried_models: Vec<String> = Vec::new();
    let mut current_provider = target.provider;
    let mut current_model = target.model;

    for attempt in 0..state.max_retries {
        tracing::debug!(
            attempt = attempt,
            provider = %current_provider.id,
            model = %current_model,
            upstream_url = %current_provider.base_url,
            stream = req.stream,
            "Proxy forwarding request"
        );

        // Update the model in the request body
        req.model = current_model.clone();

        match forward_request(&state.http_client, current_provider, &req).await {
            Ok(resp) => {
                state.health.report_success(&current_provider.id);
                return resp;
            }
            Err(e) => {
                let (is_rate_limited, is_server_error) = match &e {
                    ProxyError::Upstream { status, .. } => (*status == 429, *status >= 500),
                    _ => (false, false),
                };
                let is_retryable = is_rate_limited || is_server_error;

                tracing::warn!(
                    attempt = attempt,
                    provider = %current_provider.id,
                    model = %current_model,
                    error = %e,
                    retryable = is_retryable,
                    rate_limited = is_rate_limited,
                    "Upstream request failed"
                );

                // 429 is a transient traffic signal — don't trigger cooldown
                if is_rate_limited {
                    state.health.report_rate_limited(&current_provider.id);
                } else {
                    state.health.report_failure(&current_provider.id);
                }

                if !is_retryable || attempt + 1 >= state.max_retries {
                    return proxy_error_to_response(e);
                }

                // Backoff delay for 429 to avoid hammering the upstream
                if is_rate_limited {
                    let delay = std::time::Duration::from_secs(1 << attempt.min(3));
                    tracing::info!(
                        delay_secs = delay.as_secs(),
                        "Rate limited (429), retrying in {}s...",
                        delay.as_secs()
                    );
                    tokio::time::sleep(delay).await;
                }

                // Track what we've tried so far
                tried_models.push(current_model.clone());
                if !tried_provider_ids.contains(&current_provider.id.to_string()) {
                    tried_provider_ids.push(current_provider.id.clone());
                }

                // Try to find another provider/model for retry.
                // For __lab_auto__ / rate-limited: prefer switching models
                // on the same provider to spread across rate-limit buckets.
                // For 5xx: prefer switching providers entirely.
                let exclude_providers: Vec<&str> = if is_rate_limited {
                    // Don't exclude the provider; just exclude tried models
                    Vec::new()
                } else {
                    tried_provider_ids.iter().map(|s| s.as_str()).collect()
                };
                let exclude_models: Vec<&str> = tried_models.iter().map(|s| s.as_str()).collect();

                match state.router.select_retry(
                    &requested_model,
                    &providers,
                    &state.health,
                    &exclude_providers,
                    &exclude_models,
                ) {
                    Some(retry_target) => {
                        tracing::info!(
                            from_provider = %current_provider.id,
                            from_model = %current_model,
                            to_provider = %retry_target.provider.id,
                            to_model = %retry_target.model,
                            "Falling back to another provider/model"
                        );
                        current_provider = retry_target.provider;
                        current_model = retry_target.model;
                    }
                    None => {
                        return proxy_error_to_response(e);
                    }
                }
            }
        }
    }

    error_response(StatusCode::BAD_GATEWAY, "All retry attempts exhausted")
}

/// Forward a request to an upstream provider. Returns the raw HTTP response.
async fn forward_request(
    client: &reqwest::Client,
    provider: &UpstreamProvider,
    req: &ChatCompletionRequest,
) -> Result<Response, ProxyError> {
    match provider.format {
        ApiFormat::OpenAI => forward_openai(client, provider, req).await,
        ApiFormat::Gemini => forward_gemini(client, provider, req).await,
        ApiFormat::Anthropic => forward_anthropic(client, provider, req).await,
    }
}

/// Forward to an OpenAI-compatible endpoint (the common case).
async fn forward_openai(
    client: &reqwest::Client,
    provider: &UpstreamProvider,
    req: &ChatCompletionRequest,
) -> Result<Response, ProxyError> {
    let url = format!(
        "{}/chat/completions",
        provider.base_url.trim_end_matches('/')
    );

    // Reconstruct full JSON body (model + messages + stream + rest)
    let mut body = serde_json::json!({
        "model": &req.model,
        "messages": &req.messages,
    });
    if req.stream {
        body["stream"] = serde_json::json!(true);
    }
    // Merge in extra fields (temperature, max_tokens, etc.)
    if let serde_json::Value::Object(rest) = &req.rest {
        if let serde_json::Value::Object(ref mut obj) = body {
            for (k, v) in rest {
                if k != "model" && k != "messages" && k != "stream" {
                    obj.insert(k.clone(), v.clone());
                }
            }
        }
    }

    let resp = client
        .post(&url)
        .header(
            "Authorization",
            format!("Bearer {}", provider.next_api_key()),
        )
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await?;

    let status = resp.status().as_u16();

    if !resp.status().is_success() {
        let body_text = resp.text().await.unwrap_or_default();
        return Err(ProxyError::Upstream {
            status,
            body: body_text,
        });
    }

    // Pass through the response (streaming or non-streaming)
    if req.stream {
        // Stream through the SSE response
        let stream = resp
            .bytes_stream()
            .map(|chunk| chunk.map_err(|e| std::io::Error::other(e.to_string())));

        Ok(Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "text/event-stream")
            .header("Cache-Control", "no-cache")
            .header("Connection", "keep-alive")
            .body(Body::from_stream(stream))
            .unwrap())
    } else {
        let body_text = resp.text().await.unwrap_or_default();
        Ok(Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "application/json")
            .body(Body::from(body_text))
            .unwrap())
    }
}

/// Forward to Google Gemini API by converting OpenAI format to Gemini format
/// and converting the response back.
async fn forward_gemini(
    client: &reqwest::Client,
    provider: &UpstreamProvider,
    req: &ChatCompletionRequest,
) -> Result<Response, ProxyError> {
    let base = provider.base_url.trim_end_matches('/');
    let method = if req.stream {
        "streamGenerateContent?alt=sse"
    } else {
        "generateContent"
    };
    let url = format!(
        "{}/models/{}:{}&key={}",
        base,
        req.model,
        method,
        provider.next_api_key()
    );

    // Convert OpenAI messages to Gemini contents format
    let contents = convert_messages_to_gemini(&req.messages);

    let body = serde_json::json!({
        "contents": contents,
    });

    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await?;

    let status = resp.status().as_u16();

    if !resp.status().is_success() {
        let body_text = resp.text().await.unwrap_or_default();
        return Err(ProxyError::Upstream {
            status,
            body: body_text,
        });
    }

    if req.stream {
        let stream = transcode_sse(resp, req.model.clone(), SseProtocol::Gemini);

        Ok(Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "text/event-stream")
            .header("Cache-Control", "no-cache")
            .header("Connection", "keep-alive")
            .body(Body::from_stream(stream))
            .unwrap())
    } else {
        // Convert Gemini response to OpenAI format
        let body_text = resp.text().await.unwrap_or_default();
        let converted = convert_gemini_response_to_openai(&body_text, &req.model);
        Ok(Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "application/json")
            .body(Body::from(converted))
            .unwrap())
    }
}

// ── Anthropic format forwarding ──────────────────────────────────────────────

/// Forward to an Anthropic /v1/messages endpoint with format conversion.
async fn forward_anthropic(
    client: &reqwest::Client,
    provider: &UpstreamProvider,
    req: &ChatCompletionRequest,
) -> Result<Response, ProxyError> {
    let api_key = provider.next_api_key();
    let url = format!("{}/messages", provider.base_url.trim_end_matches('/'));

    // Extract system messages and user/assistant messages
    let (system_text, messages) = convert_messages_to_anthropic(&req.messages);

    let max_tokens = req
        .rest
        .get("max_tokens")
        .and_then(|v| v.as_u64())
        .unwrap_or(4096) as u32;

    let mut body = serde_json::json!({
        "model": &req.model,
        "messages": messages,
        "max_tokens": max_tokens,
        "stream": req.stream,
    });

    if !system_text.is_empty() {
        body["system"] = serde_json::json!(system_text);
    }

    // Forward temperature if present
    if let Some(temp) = req.rest.get("temperature") {
        body["temperature"] = temp.clone();
    }

    // Convert tool definitions from OpenAI format to Anthropic format
    if let Some(tools) = req.rest.get("tools") {
        if let Some(tools_arr) = tools.as_array() {
            let anthropic_tools = zoro_core::stream_protocol::anthropic_tool_definitions(tools_arr);
            if !anthropic_tools.is_empty() {
                body["tools"] = serde_json::json!(anthropic_tools);
            }
        }
    }

    let upstream_resp = client
        .post(&url)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .header("Content-Type", "application/json")
        .json(&body)
        .timeout(std::time::Duration::from_secs(300))
        .send()
        .await
        .map_err(ProxyError::Http)?;

    let status = upstream_resp.status();
    if !status.is_success() {
        let body_text = upstream_resp.text().await.unwrap_or_default();
        return Err(ProxyError::Upstream {
            status: status.as_u16(),
            body: body_text,
        });
    }

    if req.stream {
        let body = Body::from_stream(transcode_sse(
            upstream_resp,
            req.model.clone(),
            SseProtocol::Anthropic {
                event: String::new(),
            },
        ));
        Ok(Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "text/event-stream")
            .header("Cache-Control", "no-cache")
            .body(body)
            .unwrap())
    } else {
        // Non-streaming: convert Anthropic response to OpenAI format
        let raw_body = upstream_resp.text().await.unwrap_or_default();
        let converted = convert_anthropic_response_to_openai(&raw_body, &req.model);
        Ok(Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "application/json")
            .body(Body::from(converted))
            .unwrap())
    }
}

// ── Anthropic format converters ─────────────────────────────────────────────

/// Extract system messages to a single string and convert remaining messages to Anthropic format.
fn convert_messages_to_anthropic(
    messages: &[serde_json::Value],
) -> (String, Vec<serde_json::Value>) {
    let mut system_parts = Vec::new();
    let mut converted = Vec::new();

    for msg in messages {
        let role = msg.get("role").and_then(|r| r.as_str()).unwrap_or("user");
        let content = msg.get("content").and_then(|c| c.as_str()).unwrap_or("");

        if role == "system" {
            system_parts.push(content.to_string());
        } else {
            let anthropic_role = if role == "assistant" {
                "assistant"
            } else {
                "user"
            };
            converted.push(serde_json::json!({
                "role": anthropic_role,
                "content": content,
            }));
        }
    }

    (system_parts.join("\n"), converted)
}

/// Convert a non-streaming Anthropic response to OpenAI format.
fn convert_anthropic_response_to_openai(raw: &str, model: &str) -> String {
    let parsed: serde_json::Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(_) => return raw.to_string(),
    };

    // Extract text from content[0].text
    let text = parsed
        .get("content")
        .and_then(|c| c.as_array())
        .and_then(|arr| {
            // Find first text block
            arr.iter().find_map(|block| {
                if block.get("type").and_then(|t| t.as_str()) == Some("text") {
                    block.get("text").and_then(|t| t.as_str())
                } else {
                    None
                }
            })
        })
        .unwrap_or("");

    let stop_reason = parsed
        .get("stop_reason")
        .and_then(|r| r.as_str())
        .unwrap_or("end_turn");

    let finish_reason = match stop_reason {
        "end_turn" => "stop",
        "tool_use" => "tool_calls",
        "max_tokens" => "length",
        _ => "stop",
    };

    let id = format!("chatcmpl-{}", uuid_simple());

    serde_json::json!({
        "id": id,
        "object": "chat.completion",
        "model": model,
        "choices": [{
            "index": 0,
            "message": {
                "role": "assistant",
                "content": text,
            },
            "finish_reason": finish_reason,
        }],
    })
    .to_string()
}

/// Each HTTP stream owns its framing and event-type state. No request-
/// independent global state, no lossy decode of arbitrary transport chunks.
enum SseProtocol {
    Anthropic { event: String },
    Gemini,
}
struct SseConverter {
    protocol: SseProtocol,
    model: String,
    pending: Vec<u8>,
}
impl SseConverter {
    fn new(protocol: SseProtocol, model: String) -> Self {
        Self {
            protocol,
            model,
            pending: Vec::new(),
        }
    }
    fn feed(&mut self, chunk: &[u8]) -> String {
        self.pending.extend_from_slice(chunk);
        let mut output = String::new();
        while let Some(line) = zoro_core::stream_protocol::take_sse_line(&mut self.pending) {
            match &mut self.protocol {
                SseProtocol::Anthropic { event } => {
                    output.push_str(&anthropic_sse_line(&line, &self.model, event))
                }
                SseProtocol::Gemini => output.push_str(&gemini_sse_line(&line, &self.model)),
            }
        }
        output
    }
}
fn transcode_sse(
    response: reqwest::Response,
    model: String,
    protocol: SseProtocol,
) -> impl futures::Stream<Item = Result<axum::body::Bytes, std::io::Error>> {
    let mut converter = SseConverter::new(protocol, model);
    // Flush a final valid line even if the peer omitted the last newline.
    response
        .bytes_stream()
        .chain(futures::stream::once(async {
            Ok(axum::body::Bytes::from_static(b"\n"))
        }))
        .filter_map(move |chunk| {
            let result = match chunk {
                Ok(bytes) => {
                    let converted = converter.feed(&bytes);
                    (!converted.is_empty()).then(|| Ok(axum::body::Bytes::from(converted)))
                }
                Err(error) => Some(Err(std::io::Error::other(error))),
            };
            futures::future::ready(result)
        })
}

fn sse_chunk(
    model: &str,
    id_prefix: &str,
    delta: serde_json::Value,
    reason: Option<&str>,
) -> String {
    let chunk = serde_json::json!({"id":format!("{id_prefix}{}",uuid_simple()),"object":"chat.completion.chunk","model":model,
        "choices":[{"index":0,"delta":delta,"finish_reason":reason}]});
    format!("data: {chunk}\n\n")
}
fn anthropic_sse_line(line: &str, model: &str, event: &mut String) -> String {
    if let Some(event_type) = line.strip_prefix("event: ") {
        *event = event_type.trim().to_string();
        return String::new();
    }
    let Some(data) = line.strip_prefix("data: ").map(str::trim) else {
        return String::new();
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(data) else {
        return String::new();
    };
    match event.as_str() {
        "content_block_delta" => {
            let delta = &parsed["delta"];
            if delta["type"].as_str() == Some("text_delta") {
                if let Some(text) = delta["text"].as_str() {
                    return sse_chunk(
                        model,
                        "chatcmpl-",
                        serde_json::json!({"content":text}),
                        None,
                    );
                }
            }
            String::new()
        }
        "message_delta" => {
            let Some(reason) = parsed["delta"]["stop_reason"].as_str() else {
                return String::new();
            };
            let finish = match reason {
                "tool_use" => "tool_calls",
                "max_tokens" => "length",
                _ => "stop",
            };
            sse_chunk(model, "chatcmpl-", serde_json::json!({}), Some(finish))
        }
        "message_stop" => "data: [DONE]\n\n".into(),
        _ => String::new(),
    }
}

// ── Gemini format converters ─────────────────────────────────────────────────

fn convert_messages_to_gemini(messages: &[serde_json::Value]) -> Vec<serde_json::Value> {
    let mut contents = Vec::new();
    for msg in messages {
        let role = msg.get("role").and_then(|r| r.as_str()).unwrap_or("user");
        let content = msg.get("content").and_then(|c| c.as_str()).unwrap_or("");

        // Gemini uses "user" and "model" as roles; map "assistant" → "model",
        // and embed "system" as a user message prefix.
        let gemini_role = match role {
            "assistant" => "model",
            "system" => "user",
            _ => "user",
        };

        contents.push(serde_json::json!({
            "role": gemini_role,
            "parts": [{"text": content}]
        }));
    }
    contents
}

fn convert_gemini_response_to_openai(body: &str, model: &str) -> String {
    let parsed: serde_json::Value = serde_json::from_str(body).unwrap_or_default();

    let text = parsed
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.get(0))
        .and_then(|p| p.get("text"))
        .and_then(|t| t.as_str())
        .unwrap_or("");

    let openai_resp = serde_json::json!({
        "id": format!("chatcmpl-gemini-{}", uuid_simple()),
        "object": "chat.completion",
        "model": model,
        "choices": [{
            "index": 0,
            "message": {
                "role": "assistant",
                "content": text,
            },
            "finish_reason": "stop",
        }],
    });

    serde_json::to_string(&openai_resp).unwrap_or_default()
}

fn gemini_sse_line(line: &str, model: &str) -> String {
    let Some(data) = line.strip_prefix("data: ").map(str::trim) else {
        return String::new();
    };
    if data == "[DONE]" {
        return "data: [DONE]\n\n".into();
    }
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(data) else {
        return String::new();
    };
    let text = parsed["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("");
    sse_chunk(
        model,
        "chatcmpl-gemini-",
        serde_json::json!({"content":text}),
        None,
    )
}

fn uuid_simple() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{:x}", ts)
}

// ── /v1/models handler ───────────────────────────────────────────────────────

async fn handle_list_models(State(state): State<Arc<ProxyState>>) -> Json<ModelListResponse> {
    let providers = state.providers.read().await;
    let mut models = Vec::new();
    let mut seen = std::collections::HashSet::new();

    // Inject the virtual "__lab_auto__" model for automatic routing.
    // When a request targets this model, the router picks the best available provider.
    models.push(ModelInfo {
        id: "__lab_auto__".to_string(),
        object: "model",
        owned_by: "lab-proxy".to_string(),
    });
    seen.insert("__lab_auto__".to_string());

    for provider in providers.iter() {
        for model_id in &provider.models {
            if seen.insert(model_id.clone()) {
                models.push(ModelInfo {
                    id: model_id.clone(),
                    object: "model",
                    owned_by: provider.name.clone(),
                });
            }
        }
    }

    Json(ModelListResponse {
        object: "list",
        data: models,
    })
}

// ── /health handler ──────────────────────────────────────────────────────────

async fn handle_health(State(state): State<Arc<ProxyState>>) -> Json<serde_json::Value> {
    let statuses = state.health.all_statuses();
    let strategy = state.router.strategy();
    Json(serde_json::json!({
        "status": "ok",
        "strategy": format!("{:?}", strategy),
        "providers": statuses,
    }))
}

// ── Helpers ──────────────────────────────────────────────────────────────────

fn error_response(status: StatusCode, message: &str) -> Response {
    let body = ErrorResponse {
        error: ErrorDetail {
            message: message.to_string(),
            r#type: "proxy_error",
            code: status.as_u16(),
        },
    };
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap_or_default()))
        .unwrap()
}

fn proxy_error_to_response(e: ProxyError) -> Response {
    match e {
        ProxyError::Upstream { status, body } => {
            let sc = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
            Response::builder()
                .status(sc)
                .header("Content-Type", "application/json")
                .body(Body::from(body))
                .unwrap()
        }
        _ => error_response(StatusCode::BAD_GATEWAY, &e.to_string()),
    }
}

#[cfg(test)]
mod sse_boundary_tests {
    use super::*;
    fn deltas(sse: &str) -> (String, Vec<String>, usize) {
        let mut text = String::new();
        let mut reasons = Vec::new();
        let mut done = 0;
        for line in sse.lines().filter_map(|line| line.strip_prefix("data: ")) {
            if line == "[DONE]" {
                done += 1;
                continue;
            }
            let value: serde_json::Value = serde_json::from_str(line).unwrap();
            if let Some(part) = value["choices"][0]["delta"]["content"].as_str() {
                text.push_str(part);
            }
            if let Some(reason) = value["choices"][0]["finish_reason"].as_str() {
                reasons.push(reason.into());
            }
        }
        (text, reasons, done)
    }
    #[test]
    fn test_anthropic_transcript_survives_every_transport_split() {
        let wire = concat!(
            "event: content_block_delta\r\n",
            "data: {\"delta\":{\"type\":\"text_delta\",\"text\":\"论文😀\"}}\r\n\r\n",
            "event: message_delta\n",
            "data: {\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n",
            "event: message_stop\n",
            "data: {}\n\n"
        );
        for split in 1..=wire.len() {
            let mut converter = SseConverter::new(
                SseProtocol::Anthropic {
                    event: String::new(),
                },
                "model".into(),
            );
            let output = wire
                .as_bytes()
                .chunks(split)
                .map(|chunk| converter.feed(chunk))
                .collect::<String>();
            assert_eq!(
                deltas(&output),
                ("论文😀".into(), vec!["stop".into()], 1),
                "transport split={split}"
            );
        }
    }
    #[test]
    fn test_gemini_transcript_survives_every_transport_split() {
        let wire = concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"电路😀\"}]}}]}\n\n",
            "data: [DONE]\n\n"
        );
        for split in 1..=wire.len() {
            let mut converter = SseConverter::new(SseProtocol::Gemini, "model".into());
            let output = wire
                .as_bytes()
                .chunks(split)
                .map(|chunk| converter.feed(chunk))
                .collect::<String>();
            assert_eq!(
                deltas(&output),
                ("电路😀".into(), vec![], 1),
                "transport split={split}"
            );
        }
    }
}
