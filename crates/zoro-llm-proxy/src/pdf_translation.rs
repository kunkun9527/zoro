// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

//! Single-job, authenticated OpenAI chat bridge for BabelDOC.
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use zoro_core::research::QualityMode;

// BabelDOC 0.8.2 uses httpx timeout=600. Give each upstream attempt the
// same allowance; don't inherit the desktop client's short interactive timeout.
const TIMEOUT: Duration = Duration::from_secs(600);
const CAPS: [u64; 4] = [32768, 16384, 8192, 4096];

#[derive(Clone, Copy, Default)]
struct Capability {
    no_thinking: bool,
    cap: Option<u64>,
}

struct Bridge {
    client: reqwest::Client,
    endpoint: String,
    key: String,
    token: String,
    quality: QualityMode,
    capabilities: Mutex<HashMap<String, Capability>>,
    requests: AtomicU64,
    retries: AtomicU64,
    failures: AtomicU64,
    incomplete: AtomicU64,
    reasoning_fallbacks: AtomicU64,
    shutdown: tokio::sync::watch::Receiver<bool>,
}

#[derive(Debug, Serialize)]
pub struct BridgeStats {
    pub requests: u64,
    pub retries: u64,
    pub failed_requests: u64,
    pub incomplete_requests: u64,
    pub capability_downgrades: usize,
    pub reasoning_fallbacks: u64,
}

/// The guard owns the listener. Closing even an unsuccessful job aborts
/// the server; no shared credential or endpoint survives in app state.
pub struct PdfTranslationBridge {
    state: Arc<Bridge>,
    port: u16,
    shutdown: tokio::sync::watch::Sender<bool>,
}

impl PdfTranslationBridge {
    pub async fn start(
        client: reqwest::Client,
        base: &str,
        real_key: String,
        token: String,
        quality: QualityMode,
    ) -> Result<Self, String> {
        if token.is_empty() {
            return Err("Missing PDF proxy token".into());
        }
        let endpoint = format!("{}/chat/completions", base.trim_end_matches('/'));
        let parsed = reqwest::Url::parse(&endpoint).map_err(|_| "Invalid PDF provider URL")?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err("PDF provider must use HTTP or HTTPS".into());
        }
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let (shutdown, shutdown_rx) = tokio::sync::watch::channel(false);
        let state = Arc::new(Bridge {
            client,
            endpoint,
            key: real_key,
            token,
            quality,
            capabilities: Mutex::new(HashMap::new()),
            requests: AtomicU64::new(0),
            retries: AtomicU64::new(0),
            failures: AtomicU64::new(0),
            incomplete: AtomicU64::new(0),
            reasoning_fallbacks: AtomicU64::new(0),
            shutdown: shutdown_rx.clone(),
        });
        let router = Router::new()
            .route("/v1/chat/completions", post(chat))
            .with_state(state.clone());
        tokio::spawn(async move {
            let mut shutdown_rx = shutdown_rx;
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = shutdown_rx.wait_for(|v| *v).await;
                })
                .await;
        });
        Ok(Self {
            state,
            port,
            shutdown,
        })
    }
    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}/v1", self.port)
    }
    pub fn child_args(&self) -> [String; 4] {
        [
            "--openai-base-url".into(),
            self.base_url(),
            "--openai-api-key".into(),
            self.state.token.clone(),
        ]
    }
    pub fn stats(&self) -> BridgeStats {
        BridgeStats {
            requests: self.state.requests.load(Ordering::Relaxed),
            retries: self.state.retries.load(Ordering::Relaxed),
            failed_requests: self.state.failures.load(Ordering::Relaxed),
            incomplete_requests: self.state.incomplete.load(Ordering::Relaxed),
            capability_downgrades: self
                .state
                .capabilities
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .values()
                .filter(|c| c.no_thinking || c.cap.is_some())
                .count(),
            reasoning_fallbacks: self.state.reasoning_fallbacks.load(Ordering::Relaxed),
        }
    }
}

impl Drop for PdfTranslationBridge {
    fn drop(&mut self) {
        let _ = self.shutdown.send(true);
    }
}

fn short_label(text: &str) -> bool {
    let t = text.trim();
    let lower = t.to_ascii_lowercase();
    let words: Vec<_> = t.split_whitespace().collect();
    if t.is_empty() || t.chars().count() > 100 || words.len() > 12 {
        return false;
    }
    // A recognizable caption/label only; a short abstract or sentence isn't
    // automatically cheap. Unknown future prompt formats retain reasoning.
    let caption = ["fig. ", "figure ", "table ", "图", "表"]
        .iter()
        .any(|p| lower.starts_with(p));
    let identifier = words.len() <= 3
        && words.iter().all(|w| {
            w.chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || "_+-./()[]".contains(c))
        });
    let page = lower.starts_with("page ") && lower[5..].trim().chars().all(|c| c.is_ascii_digit());
    let cite = lower.starts_with('[') && lower.contains(']') && words.len() <= 4;
    let heading = words.first().is_some_and(|w| {
        w.ends_with('.') && w.trim_end_matches('.').chars().all(|c| c.is_ascii_digit())
    });
    caption || identifier || page || cite || (heading && !lower.contains("abstract"))
}

fn labels_json(value: &Value) -> bool {
    match value {
        Value::Array(items) => !items.is_empty() && items.iter().all(labels_json),
        Value::String(t) => short_label(t),
        Value::Object(obj) => ["text", "content", "input"]
            .iter()
            .find_map(|name| obj.get(*name))
            .is_some_and(labels_json),
        _ => false,
    }
}

fn payload(body: &Value) -> Option<&str> {
    let message = body["messages"]
        .as_array()?
        .iter()
        .rev()
        .find(|m| m["role"] == "user")?;
    let text = message["content"].as_str()?;
    Some(
        text.rsplit_once("## Here is the input:\n\n")
            .or_else(|| text.rsplit_once("Input:\n\n"))
            .map_or(text, |(_, t)| t)
            .trim(),
    )
}

fn easy_request(body: &Value) -> bool {
    let Some(payload) = payload(body) else {
        return false;
    };
    if let Ok(value) = serde_json::from_str::<Value>(payload) {
        return labels_json(&value);
    }
    short_label(payload)
}

fn batch_ids(body: &Value) -> Option<Vec<Value>> {
    let input = serde_json::from_str::<Value>(payload(body)?).ok()?;
    let batch = input.as_array()?;
    if batch.is_empty()
        || !batch
            .iter()
            .all(|i| i.get("input").is_some_and(Value::is_string) && i.get("id").is_some())
    {
        return None;
    }
    Some(batch.iter().map(|i| i["id"].clone()).collect())
}

fn batch_complete(text: &str, ids: &[Value]) -> bool {
    let text = text.trim();
    let text = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```"))
        .unwrap_or(text);
    let text = text.trim().strip_suffix("```").unwrap_or(text).trim();
    let Ok(output) = serde_json::from_str::<Value>(text) else {
        return false;
    };
    let singleton;
    let rows = if let Some(rows) = output.as_array() {
        rows.as_slice()
    } else if output.is_object() {
        singleton = [output];
        &singleton
    } else {
        return false;
    };
    // BabelDOC also tolerates a single object and numeric/string IDs.
    // Do not reject benign whitespace, fences or order differences.
    ids.iter().all(|id| {
        rows.iter().any(|r| {
            let normalized = |v: &Value| {
                v.as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| v.to_string())
            };
            normalized(&r["id"]) == normalized(id)
                && r.get("output")
                    .or_else(|| r.get("input"))
                    .and_then(Value::as_str)
                    .is_some_and(|t| !t.trim().is_empty())
        })
    })
}

fn classify_bad_request(value: &Value) -> (bool, bool) {
    let error = value.get("error").unwrap_or(value);
    let param = error["param"].as_str().unwrap_or("").to_ascii_lowercase();
    let msg = error["message"]
        .as_str()
        .or_else(|| error.as_str())
        .map(str::to_owned)
        .unwrap_or_else(|| error.to_string())
        .to_ascii_lowercase();
    let rejects = [
        "unsupported",
        "not supported",
        "unknown",
        "unrecognized",
        "unexpected",
        "not permitted",
        "extra inputs",
        "extra_forbidden",
        "greater than",
        "less_than",
        "invalid",
        "not allowed",
        "maximum",
        "max ",
        "less than",
        "at most",
        "exceed",
        "range",
    ]
    .iter()
    .any(|w| msg.contains(w));
    (
        param == "thinking" || (rejects && msg.contains("thinking")),
        param == "max_tokens"
            || (rejects && (msg.contains("max_tokens") || msg.contains("max tokens"))),
    )
}

fn complete(value: &Value, ids: Option<&[Value]>) -> bool {
    value["choices"].as_array().is_some_and(|choices| {
        !choices.is_empty()
            && choices.iter().all(|c| {
                c["finish_reason"] != "length"
                    && c["finish_reason"] != "content_filter"
                    && c["message"]["content"].as_str().is_some_and(|s| {
                        !s.trim().is_empty() && ids.is_none_or(|ids| batch_complete(s, ids))
                    })
            })
    })
}

fn error(status: StatusCode, message: &str) -> Response {
    (
        status,
        Json(json!({"error":{"message":message, "type":"pdf_translation_proxy"}})),
    )
        .into_response()
}

async fn chat(
    State(state): State<Arc<Bridge>>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if headers.get("authorization").and_then(|v| v.to_str().ok())
        != Some(format!("Bearer {}", state.token).as_str())
    {
        return error(StatusCode::UNAUTHORIZED, "Invalid PDF proxy token");
    }
    if !body.is_object() || body["stream"] == true {
        return error(
            StatusCode::BAD_REQUEST,
            "PDF proxy expects a non-streaming chat request",
        );
    }
    state.requests.fetch_add(1, Ordering::Relaxed);
    let mut shutdown = state.shutdown.clone();
    let outcome = tokio::select! {
        _ = shutdown.wait_for(|v| *v) => return error(StatusCode::SERVICE_UNAVAILABLE, "PDF job ended"),
        result = forward(&state, body, headers.get("x-dashscope-datainspection").and_then(|v|v.to_str().ok())) => result,
    };
    match outcome {
        Ok(value) => Json(value).into_response(),
        Err((status, message)) => {
            // BabelDOC may recover using the original passage. Keep a per-job
            // count for the final quality warning; never expose provider error
            // bodies or credentials, never give the engine a cacheable partial.
            state.failures.fetch_add(1, Ordering::Relaxed);
            // 422 is only our own exhausted content check below. Ordinary
            // transport/provider errors may still be recovered by BabelDOC.
            if message
                == "PDF provider returned incomplete or empty translation after adaptive retries"
            {
                state.incomplete.fetch_add(1, Ordering::Relaxed);
            }
            error(status, message)
        }
    }
}

async fn forward(
    state: &Bridge,
    mut request: Value,
    inspection: Option<&str>,
) -> Result<Value, (StatusCode, &'static str)> {
    let ids = batch_ids(&request);
    let model = request["model"].as_str().unwrap_or("").to_string();
    let original = request["max_tokens"].as_u64().unwrap_or(2048).max(1);
    let easy = state.quality == QualityMode::Quick || easy_request(&request);
    let capability = || {
        state
            .capabilities
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&model)
            .copied()
            .unwrap_or_default()
    };
    let initial = if easy { original } else { original.max(16384) };
    let mut tokens = initial;
    let mut disabled = easy;
    let mut fallback_tried = false;
    let mut attempt = 0;
    loop {
        let cap = capability();
        if let Some(max) = cap.cap {
            tokens = tokens.min(max);
        }
        let mut body = request.clone();
        body["max_tokens"] = json!(tokens);
        if cap.no_thinking {
            body.as_object_mut()
                .expect("validated object")
                .remove("thinking");
        } else if disabled {
            body["thinking"] = json!({"type": "disabled"});
        }
        if attempt > 0 {
            state.retries.fetch_add(1, Ordering::Relaxed);
        }
        attempt += 1;
        let mut outgoing = state
            .client
            .post(&state.endpoint)
            .bearer_auth(&state.key)
            .timeout(TIMEOUT)
            .json(&body);
        if let Some(value) = inspection {
            outgoing = outgoing.header("X-DashScope-DataInspection", value);
        }
        let resp = outgoing.send().await.map_err(|_| {
            (
                StatusCode::BAD_GATEWAY,
                "PDF provider connection failed or timed out",
            )
        })?;
        let status = resp.status();
        // Don't send provider-origin URLs, headers or arbitrary exception text
        // back into BabelDOC logs.
        let value: Value = match resp.json().await {
            Ok(value) => value,
            Err(_) if !status.is_success() => {
                return Err((status, "PDF provider rejected the request"))
            }
            Err(_) => return Err((StatusCode::BAD_GATEWAY, "PDF provider did not return JSON")),
        };
        if status == StatusCode::BAD_REQUEST {
            let (thinking, token_limit) = classify_bad_request(&value);
            if thinking && body.get("thinking").is_some() && !cap.no_thinking {
                state
                    .capabilities
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .entry(model.clone())
                    .or_default()
                    .no_thinking = true;
                continue;
            }
            if token_limit {
                if let Some(next) = CAPS
                    .into_iter()
                    .chain([original])
                    .filter(|n| *n < tokens)
                    .max()
                {
                    tokens = next;
                    let mut map = state.capabilities.lock().unwrap_or_else(|p| p.into_inner());
                    let entry = map.entry(model.clone()).or_default();
                    entry.cap = Some(entry.cap.map_or(next, |v| v.min(next)));
                    continue;
                }
            }
        }
        if !status.is_success() {
            return Err((status, "PDF provider rejected the request"));
        }
        if complete(&value, ids.as_deref()) {
            return Ok(value);
        }
        let ceiling = capability().cap.unwrap_or(32768).min(32768);
        if tokens < ceiling {
            tokens = ceiling;
            continue;
        }
        if !disabled && !fallback_tried && !capability().no_thinking {
            disabled = true;
            fallback_tried = true;
            state.reasoning_fallbacks.fetch_add(1, Ordering::Relaxed);
            // Remove explicit reasoning controls only for the final fallback.
            if let Some(obj) = request.as_object_mut() {
                obj.remove("reasoning");
                obj.remove("reasoning_effort");
            }
            continue;
        }
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "PDF provider returned incomplete or empty translation after adaptive retries",
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    async fn mock(
        replies: Vec<(StatusCode, Value)>,
    ) -> (String, Arc<Mutex<Vec<Value>>>, tokio::task::JoinHandle<()>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen_handler = seen.clone();
        let replies = Arc::new(Mutex::new(VecDeque::from(replies)));
        let router = Router::new().route(
            "/v1/chat/completions",
            post(move |headers: HeaderMap, Json(body): Json<Value>| {
                let replies = replies.clone();
                let seen = seen_handler.clone();
                async move {
                    assert_eq!(headers["authorization"], "Bearer upstream-test");
                    seen.lock().unwrap().push(body);
                    let (status, value) = replies
                        .lock()
                        .unwrap()
                        .pop_front()
                        .expect("unexpected upstream request");
                    (status, Json(value))
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        (url, seen, server)
    }
    fn reply(reason: &str, content: Value) -> (StatusCode, Value) {
        (
            StatusCode::OK,
            json!({"choices":[{"finish_reason":reason,"message":{"content":content}}]}),
        )
    }
    fn good() -> (StatusCode, Value) {
        reply("stop", json!("完整译文"))
    }
    fn bad(param: &str) -> (StatusCode, Value) {
        (
            StatusCode::BAD_REQUEST,
            json!({"error":{"param":param,"message":"unsupported"}}),
        )
    }
    async fn request(
        bridge: &PdfTranslationBridge,
        token: &str,
        prompt: &str,
    ) -> reqwest::Response {
        reqwest::Client::new().post(format!("{}/chat/completions",bridge.base_url())).bearer_auth(token).json(&json!({"model":"test","max_tokens":2048,"messages":[{"role":"user","content":prompt}]})).send().await.unwrap()
    }
    #[tokio::test]
    async fn test_adaptive_retry_and_secret_boundary() {
        let (url, seen, server) = mock(vec![
            good(),
            reply("length", json!("half")),
            reply("stop", Value::Null),
            good(),
            good(),
        ])
        .await;
        let bridge = PdfTranslationBridge::start(
            reqwest::Client::new(),
            &url,
            "upstream-test".into(),
            "job-test".into(),
            QualityMode::Standard,
        )
        .await
        .unwrap();
        assert!(!bridge.child_args().join(" ").contains("upstream-test"));
        assert_eq!(
            request(&bridge, "bad", "Fig. 7. Circuit.").await.status(),
            StatusCode::UNAUTHORIZED
        );
        assert!(request(&bridge, "job-test", "Fig. 7. Circuit.")
            .await
            .status()
            .is_success());
        let text="Abstract: This research discusses multiple sources of error in an integrated converter under varying loads.";
        let result: Value = request(&bridge, "job-test", text)
            .await
            .json()
            .await
            .unwrap();
        assert_eq!(result["choices"][0]["message"]["content"], "完整译文");
        assert!(request(
            &bridge,
            "job-test",
            r#"[{"id":0,"text":"Fig. 1. Circuit"},{"id":1,"text":"VDD"}]"#
        )
        .await
        .status()
        .is_success());
        {
            let s = seen.lock().unwrap();
            assert_eq!(s[0]["thinking"]["type"], "disabled");
            assert_eq!(s[1]["max_tokens"], 16384);
            assert!(s[1].get("thinking").is_none());
            assert_eq!(s[2]["max_tokens"], 32768);
            assert_eq!(s[3]["max_tokens"], 32768);
            assert_eq!(s[3]["thinking"]["type"], "disabled");
            assert_eq!(s[4]["thinking"]["type"], "disabled");
        }
        assert_eq!(bridge.stats().retries, 2);
        assert_eq!(bridge.stats().reasoning_fallbacks, 1);
        drop(bridge);
        server.abort();
    }
    #[tokio::test]
    async fn test_remember_rejected_parameters_and_never_return_empty() {
        let (url, seen, server) = mock(vec![
            bad("thinking"),
            good(),
            bad("max_tokens"),
            good(),
            reply("length", json!("half")),
        ])
        .await;
        let bridge = PdfTranslationBridge::start(
            reqwest::Client::new(),
            &url,
            "upstream-test".into(),
            "job-test".into(),
            QualityMode::Standard,
        )
        .await
        .unwrap();
        assert!(request(&bridge, "job-test", "VDD")
            .await
            .status()
            .is_success());
        assert!(request(
            &bridge,
            "job-test",
            "This is a substantive paragraph, not a label."
        )
        .await
        .status()
        .is_success());
        // At a known cap and no thinking support, no partial content is returned.
        assert_eq!(
            request(
                &bridge,
                "job-test",
                "Longer substantive passage to translate"
            )
            .await
            .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        {
            let s = seen.lock().unwrap();
            assert_eq!(s[0]["thinking"]["type"], "disabled");
            assert!(s[1..5].iter().all(|v| v.get("thinking").is_none()));
            assert_eq!(s[2]["max_tokens"], 16384);
            assert_eq!(s[3]["max_tokens"], 8192);
            assert_eq!(s[4]["max_tokens"], 8192);
        }
        assert_eq!(bridge.stats().failed_requests, 1);
        assert_eq!(bridge.stats().incomplete_requests, 1);
        assert_eq!(bridge.stats().capability_downgrades, 1);
        server.abort();
    }
    #[tokio::test]
    async fn test_known_batch_partial_stop_and_quick_mode() {
        let (url, seen, server) = mock(vec![
            reply("stop", json!("[{\"id\":0,\"output\":\"译文\"}]")),
            reply(
                "stop",
                json!(
                    "[{\"id\":0,\"output\":\"译文\"},{\"id\":1,\"output\":\"完整\",\"extra\":0}]"
                ),
            ),
        ])
        .await;
        let bridge = PdfTranslationBridge::start(
            reqwest::Client::new(),
            &url,
            "upstream-test".into(),
            "job-test".into(),
            QualityMode::Quick,
        )
        .await
        .unwrap();
        let body = r#"## Here is the input:

[{"id":0,"input":"first substantive text","layout_label":"text"},{"id":1,"input":"second substantive text","layout_label":"text"}]"#;
        assert!(request(&bridge, "job-test", body)
            .await
            .status()
            .is_success());
        let values = seen.lock().unwrap();
        assert_eq!(values[0]["thinking"]["type"], "disabled");
        assert_eq!(values[1]["max_tokens"], 32768);
        assert_eq!(bridge.stats().retries, 1);
        server.abort();
    }

    #[tokio::test]
    async fn test_full_cap_staircase_to_original() {
        let (url, seen, server) = mock(vec![
            bad("max_tokens"),
            bad("max_tokens"),
            bad("max_tokens"),
            good(),
            good(),
        ])
        .await;
        let bridge = PdfTranslationBridge::start(
            reqwest::Client::new(),
            &url,
            "upstream-test".into(),
            "job-test".into(),
            QualityMode::Refined,
        )
        .await
        .unwrap();
        assert!(request(
            &bridge,
            "job-test",
            "A real body paragraph about the operating principle."
        )
        .await
        .status()
        .is_success());
        assert!(request(
            &bridge,
            "job-test",
            "Some other body paragraph with results."
        )
        .await
        .status()
        .is_success());
        let actual: Vec<_> = seen
            .lock()
            .unwrap()
            .iter()
            .map(|v| v["max_tokens"].as_u64().unwrap())
            .collect();
        assert_eq!(actual, [16384, 8192, 4096, 2048, 2048]);
        server.abort();
    }
    #[tokio::test]
    async fn test_transient_provider_failure_is_not_an_exhausted_translation() {
        let (url, _, server) = mock(vec![
            (
                StatusCode::TOO_MANY_REQUESTS,
                json!({"error":"temporary rate limit"}),
            ),
            good(),
        ])
        .await;
        let bridge = PdfTranslationBridge::start(
            reqwest::Client::new(),
            &url,
            "upstream-test".into(),
            "job-test".into(),
            QualityMode::Standard,
        )
        .await
        .unwrap();
        assert_eq!(
            request(&bridge, "job-test", "Text").await.status(),
            StatusCode::TOO_MANY_REQUESTS
        );
        assert!(request(&bridge, "job-test", "Text")
            .await
            .status()
            .is_success());
        assert_eq!(bridge.stats().failed_requests, 1);
        assert_eq!(bridge.stats().incomplete_requests, 0);
        server.abort();
    }
    #[test]
    fn test_classifier_conservative() {
        assert!(short_label("Fig. 7. On-resistance simulation."));
        assert!(short_label("VDD"));
        assert!(easy_request(
            &json!({"messages":[{"role":"user","content":"Full instructions and another JSON example.\n## Here is the input:\n\n[{\"id\":0,\"input\":\"Fig. 7. On-resistance simulation.\",\"layout_label\":\"figure_caption\"}]"}]})
        ));

        assert!(!short_label("Our results confirm this approach."));
        assert!(!easy_request(
            &json!({"messages":[{"role":"user","content":"[{\"text\":\"VDD\"},{\"text\":\"This is a long prose paragraph for translation.\"}]"}]})
        ));
    }
}
