// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::error::AiError;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::pin::pin;
use zoro_core::models::ApiFormat;

/// Result of a streaming chat completion.
#[derive(Debug)]
pub struct StreamResult {
    pub content: Option<String>,
    pub tool_calls: Vec<ToolCallResult>,
    pub finish_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCallResult {
    pub id: String,
    pub function_name: String,
    pub arguments: String,
}

#[derive(Debug, Deserialize)]
struct ChunkResponse {
    choices: Vec<ChunkChoice>,
}

#[derive(Debug, Deserialize)]
struct ChunkChoice {
    delta: ChunkDelta,
    finish_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChunkDelta {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    tool_calls: Option<Vec<ChunkToolCall>>,
}

#[derive(Debug, Deserialize)]
struct ChunkToolCall {
    index: usize,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    function: Option<ChunkFunction>,
}

#[derive(Debug, Deserialize)]
struct ChunkFunction {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    arguments: Option<String>,
}

struct ToolCallAccumulator {
    id: String,
    name: String,
    arguments: String,
}

use zoro_core::stream_protocol::{anthropic_tool_definitions, take_sse_line};

pub struct StreamingClient {
    http: reqwest::Client,
    base_url: String,
    api_key: String,
    model: String,
    format: ApiFormat,
    custom_headers: HashMap<String, String>,
}

impl StreamingClient {
    pub fn new(
        client: reqwest::Client,
        base_url: &str,
        api_key: &str,
        model: &str,
        format: ApiFormat,
        custom_headers: HashMap<String, String>,
    ) -> Self {
        Self {
            http: client,
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key: api_key.to_string(),
            model: model.to_string(),
            format,
            custom_headers,
        }
    }

    pub fn model(&self) -> &str {
        &self.model
    }

    /// Stream a chat completion. Calls `on_chunk` for each text delta.
    /// Returns the accumulated content and any tool calls.
    pub async fn chat_stream(
        &self,
        messages: &[serde_json::Value],
        tools: Option<&[serde_json::Value]>,
        on_chunk: impl Fn(&str),
        max_tokens: Option<u32>,
    ) -> Result<StreamResult, AiError> {
        match self.format {
            ApiFormat::Anthropic => {
                self.chat_stream_anthropic(messages, tools, on_chunk, max_tokens)
                    .await
            }
            _ => {
                self.chat_stream_openai(messages, tools, on_chunk, max_tokens)
                    .await
            }
        }
    }

    async fn chat_stream_openai(
        &self,
        messages: &[serde_json::Value],
        tools: Option<&[serde_json::Value]>,
        on_chunk: impl Fn(&str),
        max_tokens: Option<u32>,
    ) -> Result<StreamResult, AiError> {
        let url = format!("{}/chat/completions", self.base_url);

        let mut body = serde_json::json!({
            "model": &self.model,
            "messages": messages,
            "stream": true,
        });

        if let Some(tools) = tools {
            if !tools.is_empty() {
                body["tools"] = serde_json::Value::Array(tools.to_vec());
            }
        }

        if let Some(max) = max_tokens {
            body["max_tokens"] = serde_json::json!(max);
        }

        tracing::debug!(
            url = %url,
            model = %self.model,
            msg_count = messages.len(),
            "chat_stream request"
        );

        let resp = self
            .http
            .post(&url)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .header("Content-Type", "application/json");
        let resp = self
            .custom_headers
            .iter()
            .fold(resp, |r, (k, v)| r.header(k.as_str(), v.as_str()));
        let resp = resp
            .json(&body)
            .timeout(std::time::Duration::from_secs(300))
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body_text = resp.text().await.unwrap_or_default();
            return Err(AiError::Api {
                status,
                message: body_text,
            });
        }

        read_completion(resp, WireProtocol::OpenAi, on_chunk).await
    }

    async fn chat_stream_anthropic(
        &self,
        messages: &[serde_json::Value],
        tools: Option<&[serde_json::Value]>,
        on_chunk: impl Fn(&str),
        max_tokens: Option<u32>,
    ) -> Result<StreamResult, AiError> {
        let url = format!("{}/messages", self.base_url);

        let body = anthropic_request(&self.model, messages, tools, max_tokens);
        tracing::debug!(url = %url, model = %self.model, msg_count = body["messages"].as_array().map_or(0, Vec::len), "chat_stream_anthropic request");

        let resp = self
            .http
            .post(&url)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", "2023-06-01")
            .header("Content-Type", "application/json");
        let resp = self
            .custom_headers
            .iter()
            .fold(resp, |r, (k, v)| r.header(k.as_str(), v.as_str()));
        let resp = resp
            .json(&body)
            .timeout(std::time::Duration::from_secs(300))
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body_text = resp.text().await.unwrap_or_default();
            return Err(AiError::Api {
                status,
                message: body_text,
            });
        }

        read_completion(
            resp,
            WireProtocol::Anthropic(AnthropicEvents::default()),
            on_chunk,
        )
        .await
    }
}

fn anthropic_request(
    model: &str,
    messages: &[serde_json::Value],
    tools: Option<&[serde_json::Value]>,
    max_tokens: Option<u32>,
) -> serde_json::Value {
    let mut system = Vec::new();
    let mut conversation = Vec::new();
    for msg in messages {
        match msg.get("role").and_then(|r| r.as_str()).unwrap_or("user") {
            "system" => { if let Some(text) = msg.get("content").and_then(|c| c.as_str()) {system.push(text);} }
            "tool" => conversation.push(serde_json::json!({"role":"user", "content":[{"type":"tool_result", "tool_use_id":msg.get("tool_call_id").and_then(|t|t.as_str()).unwrap_or(""), "content":msg.get("content").and_then(|c|c.as_str()).unwrap_or("")}]})),
            "assistant" => conversation.push(serde_json::json!({"role":"assistant","content":anthropic_assistant_content(msg)})),
            _ => conversation.push(serde_json::json!({"role":"user", "content":convert_content_for_anthropic(msg.get("content"))})),
        }
    }
    let mut body = serde_json::json!({"model":model,"messages":conversation,"max_tokens":max_tokens.unwrap_or(4096),"stream":true});
    if !system.is_empty() {
        body["system"] = serde_json::json!(system.join("\n"));
    }
    if let Some(tools) = tools {
        let definitions = anthropic_tool_definitions(tools);
        if !definitions.is_empty() {
            body["tools"] = serde_json::json!(definitions);
        }
    }
    body
}

fn anthropic_assistant_content(msg: &serde_json::Value) -> serde_json::Value {
    let Some(calls) = msg.get("tool_calls").and_then(|v| v.as_array()) else {
        return msg.get("content").cloned().unwrap_or(serde_json::json!(""));
    };
    let mut content = Vec::new();
    if let Some(text) = msg
        .get("content")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        content.push(serde_json::json!({"type":"text","text":text}));
    }
    content.extend(calls.iter().map(|call| {
        let func=call.get("function").unwrap_or(call);
        serde_json::json!({"type":"tool_use","id":call.get("id").and_then(|v|v.as_str()).unwrap_or(""),"name":func.get("name").and_then(|v|v.as_str()).unwrap_or(""),"input":serde_json::from_str::<serde_json::Value>(func.get("arguments").and_then(|v|v.as_str()).unwrap_or("{}")).unwrap_or(serde_json::json!({}))})
    }));
    serde_json::json!(content)
}

#[derive(Default)]
struct Completion {
    text: String,
    // Transport indexes need not be dense. Never allocate phantom tool calls
    // or a vector proportional to an untrusted sparse index.
    tools: BTreeMap<usize, ToolCallAccumulator>,
    finish_reason: Option<String>,
    malformed_reported: bool,
}
impl Completion {
    fn append_text(&mut self, text: &str, on_chunk: &impl Fn(&str)) {
        self.text.push_str(text);
        on_chunk(text);
    }
    fn malformed(&mut self, error: &serde_json::Error) {
        if !self.malformed_reported {
            tracing::warn!(%error,"Failed to parse SSE chunk; continuing without invalid event");
            self.malformed_reported = true;
        }
    }
    fn finish(self) -> StreamResult {
        StreamResult {
            content: (!self.text.is_empty()).then_some(self.text),
            tool_calls: self
                .tools
                .into_values()
                .map(|tc| ToolCallResult {
                    id: tc.id,
                    function_name: tc.name,
                    arguments: tc.arguments,
                })
                .collect(),
            finish_reason: self.finish_reason.unwrap_or_else(|| "stop".into()),
        }
    }
    fn apply_openai_choice(&mut self, choice: ChunkChoice, on_chunk: &impl Fn(&str)) {
        if let Some(content) = choice.delta.content {
            self.append_text(&content, on_chunk);
        }
        for delta in choice.delta.tool_calls.into_iter().flatten() {
            let acc = self
                .tools
                .entry(delta.index)
                .or_insert_with(|| ToolCallAccumulator {
                    id: String::new(),
                    name: String::new(),
                    arguments: String::new(),
                });
            if let Some(id) = delta.id {
                acc.id = id;
            }
            if let Some(func) = delta.function {
                if let Some(name) = func.name {
                    acc.name = name;
                }
                if let Some(args) = func.arguments {
                    acc.arguments.push_str(&args);
                }
            }
        }
        if let Some(reason) = choice.finish_reason {
            self.finish_reason = Some(reason);
        }
    }
}

enum WireProtocol {
    OpenAi,
    Anthropic(AnthropicEvents),
}
impl WireProtocol {
    fn consume(
        &mut self,
        line: &str,
        completion: &mut Completion,
        on_chunk: &impl Fn(&str),
    ) -> Result<bool, AiError> {
        match self {
            Self::OpenAi => consume_openai(line, completion, on_chunk),
            Self::Anthropic(events) => events.consume(line, completion, on_chunk),
        }
    }
}

/// One transport-framing loop for both response dialects. EOF is a valid
/// boundary for a final complete line, even when the peer omits the newline.
async fn read_completion(
    resp: reqwest::Response,
    mut protocol: WireProtocol,
    on_chunk: impl Fn(&str),
) -> Result<StreamResult, AiError> {
    let mut stream = pin!(resp.bytes_stream());
    let mut buffer = Vec::new();
    let mut completion = Completion::default();
    while let Some(chunk) = stream.next().await {
        buffer.extend_from_slice(&chunk.map_err(AiError::Http)?);
        while let Some(line) = take_sse_line(&mut buffer) {
            if protocol.consume(&line, &mut completion, &on_chunk)? {
                return Ok(completion.finish());
            }
        }
    }
    if !buffer.is_empty() {
        let line = String::from_utf8_lossy(&buffer);
        protocol.consume(line.trim_end(), &mut completion, &on_chunk)?;
    }
    Ok(completion.finish())
}

fn consume_openai(
    line: &str,
    completion: &mut Completion,
    on_chunk: &impl Fn(&str),
) -> Result<bool, AiError> {
    let Some(data) = line.strip_prefix("data: ").map(str::trim) else {
        return Ok(false);
    };
    if data == "[DONE]" {
        return Ok(true);
    }
    let value: serde_json::Value = match serde_json::from_str(data) {
        Ok(v) => v,
        Err(e) => {
            completion.malformed(&e);
            return Ok(false);
        }
    };
    if let Some(error) = value.get("error") {
        return Err(AiError::Api {
            status: 400,
            message: error
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("Unknown streaming error")
                .to_string(),
        });
    }
    match serde_json::from_value::<ChunkResponse>(value) {
        Ok(chunk) => {
            if let Some(choice) = chunk.choices.into_iter().next() {
                completion.apply_openai_choice(choice, on_chunk);
            }
        }
        Err(e) => completion.malformed(&e),
    }
    Ok(false)
}

#[derive(Default)]
struct AnthropicEvents {
    current_event: String,
    current_tool: Option<usize>,
}
impl AnthropicEvents {
    fn consume(
        &mut self,
        line: &str,
        completion: &mut Completion,
        on_chunk: &impl Fn(&str),
    ) -> Result<bool, AiError> {
        if let Some(event) = line.strip_prefix("event: ") {
            self.current_event = event.trim().to_string();
            return Ok(false);
        }
        let Some(data) = line
            .strip_prefix("data: ")
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(false);
        };
        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(data) else {
            return Ok(false);
        };
        match self.current_event.as_str() {
            "content_block_start" => self.start_tool(parsed.get("content_block"), completion),
            "content_block_delta" => self.apply_delta(parsed.get("delta"), completion, on_chunk),
            "content_block_stop" => self.current_tool = None,
            "message_delta" => {
                if let Some(reason) = parsed
                    .get("delta")
                    .and_then(|d| d.get("stop_reason"))
                    .and_then(|r| r.as_str())
                {
                    completion.finish_reason = Some(
                        match reason {
                            "end_turn" => "stop",
                            "tool_use" => "tool_calls",
                            "max_tokens" => "length",
                            other => other,
                        }
                        .into(),
                    );
                }
            }
            "message_stop" => return Ok(true),
            "error" => {
                return Err(AiError::Api {
                    status: 400,
                    message: parsed
                        .get("error")
                        .and_then(|e| e.get("message"))
                        .and_then(|m| m.as_str())
                        .unwrap_or("Unknown Anthropic streaming error")
                        .to_string(),
                })
            }
            _ => {}
        }
        Ok(false)
    }
    fn start_tool(&mut self, block: Option<&serde_json::Value>, completion: &mut Completion) {
        let Some(block) = block else {
            return;
        };
        if block.get("type").and_then(|t| t.as_str()) != Some("tool_use") {
            self.current_tool = None;
            return;
        }
        let index = completion.tools.len();
        completion.tools.insert(
            index,
            ToolCallAccumulator {
                id: block
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .into(),
                name: block
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .into(),
                arguments: String::new(),
            },
        );
        self.current_tool = Some(index);
    }
    fn apply_delta(
        &mut self,
        delta: Option<&serde_json::Value>,
        completion: &mut Completion,
        on_chunk: &impl Fn(&str),
    ) {
        let Some(delta) = delta else {
            return;
        };
        match delta.get("type").and_then(|t| t.as_str()) {
            Some("text_delta") => {
                if let Some(text) = delta.get("text").and_then(|v| v.as_str()) {
                    completion.append_text(text, on_chunk);
                }
            }
            Some("input_json_delta") => {
                if let (Some(tool), Some(partial)) = (
                    self.current_tool
                        .and_then(|idx| completion.tools.get_mut(&idx)),
                    delta.get("partial_json").and_then(|v| v.as_str()),
                ) {
                    tool.arguments.push_str(partial);
                }
            }
            _ => {}
        }
    }
}

/// Convert OpenAI content (string or array with image_url) to Anthropic format.
fn convert_content_for_anthropic(content: Option<&serde_json::Value>) -> serde_json::Value {
    let Some(content) = content else {
        return serde_json::json!("");
    };

    // If it's a plain string, return as-is
    if content.is_string() {
        return content.clone();
    }

    // If it's an array (multimodal), convert image_url blocks to Anthropic image blocks
    if let Some(parts) = content.as_array() {
        let converted: Vec<serde_json::Value> = parts
            .iter()
            .filter_map(|part| {
                let part_type = part.get("type").and_then(|t| t.as_str())?;
                match part_type {
                    "text" => Some(part.clone()),
                    "image_url" => {
                        let url = part
                            .get("image_url")
                            .and_then(|iu| iu.get("url"))
                            .and_then(|u| u.as_str())?;
                        // Parse data:image/TYPE;base64,DATA
                        if let Some(rest) = url.strip_prefix("data:") {
                            let parts: Vec<&str> = rest.splitn(2, ',').collect();
                            if parts.len() == 2 {
                                let media_info = parts[0]; // e.g. "image/png;base64"
                                let data = parts[1];
                                let media_type =
                                    media_info.split(';').next().unwrap_or("image/png");
                                return Some(serde_json::json!({
                                    "type": "image",
                                    "source": {
                                        "type": "base64",
                                        "media_type": media_type,
                                        "data": data,
                                    }
                                }));
                            }
                        }
                        // Non-data URL — Anthropic supports URL source too
                        Some(serde_json::json!({
                            "type": "image",
                            "source": {
                                "type": "url",
                                "url": url,
                            }
                        }))
                    }
                    _ => Some(part.clone()),
                }
            })
            .collect();
        return serde_json::json!(converted);
    }

    content.clone()
}

#[cfg(test)]
mod sse_encoding_tests {
    use super::*;
    #[test]
    fn both_protocols_preserve_unicode_across_every_byte_boundary() {
        for source in [
            "data: {\"choices\":[{\"delta\":{\"content\":\"论文😀\"}}]}\r\n",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"text\":\"电路汉字😀\"}}\n",
        ] {
            for step in 1..=source.len() {
                let mut buffer = Vec::new();
                let mut result = Vec::new();
                for chunk in source.as_bytes().chunks(step) {
                    buffer.extend_from_slice(chunk);
                    while let Some(line) = take_sse_line(&mut buffer) {
                        result.push(line);
                    }
                }
                assert_eq!(result, [source.trim_end()]);
                assert!(buffer.is_empty());
            }
        }
    }
}

#[cfg(test)]
mod streaming_transport_tests {
    use super::*;
    use serde_json::{json, Value};
    use std::{
        cell::RefCell,
        io::{Read, Write},
        net::TcpListener,
        time::Duration,
    };

    // A real HTTP/SSE response to StreamingClient; no provider or network credential.
    fn fixture(
        format: ApiFormat,
        response: &'static str,
    ) -> (StreamingClient, std::thread::JoinHandle<Value>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut buf = [0; 4096];
            let end = loop {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                request.extend_from_slice(&buf[..n]);
                if let Some(i) = request.windows(4).position(|w| w == b"\r\n\r\n") {
                    break i + 4;
                }
            };
            let headers = std::str::from_utf8(&request[..end]).unwrap();
            let size = headers
                .lines()
                .find_map(|l| {
                    let (name, value) = l.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .unwrap();
            while request.len() < end + size {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                request.extend_from_slice(&buf[..n]);
            }
            let body: Value = serde_json::from_slice(&request[end..end + size]).unwrap();
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",response.len()).unwrap();
            // Each complete request receives exactly one independently framed byte stream.
            for chunk in response.as_bytes().chunks(7) {
                stream.write_all(chunk).unwrap();
            }
            body
        });
        (
            StreamingClient::new(
                reqwest::Client::builder().no_proxy().build().unwrap(),
                &format!("http://{addr}"),
                "fixture-key",
                "fixture-model",
                format,
                HashMap::new(),
            ),
            worker,
        )
    }

    #[tokio::test]
    async fn anthropic_real_transport_retains_final_unterminated_stop_and_full_request() {
        let (client,server)=fixture(ApiFormat::Anthropic,concat!(
            "event: content_block_delta\ndata: {\"delta\":{\"type\":\"text_delta\",\"text\":\"中文😀\"}}\n\n",
            "event: content_block_start\ndata: {\"content_block\":{\"type\":\"tool_use\",\"id\":\"a\",\"name\":\"lookup\"}}\n\n",
            "event: content_block_delta\ndata: {\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"name\\\":\"}}\n\n",
            "event: content_block_delta\ndata: {\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"书\\\"}\"}}\n\n",
            "event: content_block_stop\ndata: {}\n\n",
            "event: message_delta\ndata: {\"delta\":{\"stop_reason\":\"tool_use\"}}"
        ));
        let messages = [
            json!({"role":"system","content":"first"}),
            json!({"role":"system","content":"second"}),
            json!({"role":"assistant","content":"text","tool_calls":[{"id":"before","function":{"name":"read","arguments":"{\"id\":1}"}}]}),
            json!({"role":"tool","tool_call_id":"before","content":"result"}),
            json!({"role":"user","content":[{"type":"text","text":"explain"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AA=="}}]}),
        ];
        let tools = [
            json!({"type":"function","function":{"name":"lookup","parameters":{"type":"object"}}}),
        ];
        let seen = RefCell::new(String::new());
        let result = client
            .chat_stream(
                &messages,
                Some(&tools),
                |s| seen.borrow_mut().push_str(s),
                None,
            )
            .await
            .unwrap();
        let body = server.join().unwrap();
        assert_eq!(body["system"], "first\nsecond");
        assert_eq!(body["max_tokens"], 4096);
        assert_eq!(body["messages"][0]["content"][1]["input"], json!({"id":1}));
        assert_eq!(body["messages"][1]["content"][0]["tool_use_id"], "before");
        assert_eq!(
            body["messages"][2]["content"][1]["source"]["media_type"],
            "image/png"
        );
        assert_eq!(body["tools"][0]["name"], "lookup");
        assert_eq!(result.content.as_deref(), Some("中文😀"));
        assert_eq!(seen.into_inner(), "中文😀");
        assert_eq!(result.tool_calls.len(), 1);
        assert_eq!(result.tool_calls[0].id, "a");
        assert_eq!(result.tool_calls[0].arguments, "{\"name\":\"书\"}");
        assert_eq!(result.finish_reason, "tool_calls");
    }

    #[test]
    fn sparse_openai_tool_indexes_preserve_order_and_distinct_arguments() {
        let mut state = Completion::default();
        for line in [
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":9,"id":"second","function":{"name":"write","arguments":"{"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":2,"id":"first","function":{"name":"read","arguments":"{}"}},{"index":9,"function":{"arguments":"}"}}]}}]}"#,
        ] {
            assert!(!consume_openai(line, &mut state, &|_| {}).unwrap());
        }
        let tools = state.finish().tool_calls;
        assert_eq!(tools.len(), 2);
        assert_eq!(
            (
                &*tools[0].id,
                &*tools[0].function_name,
                &*tools[0].arguments
            ),
            ("first", "read", "{}")
        );
        assert_eq!(
            (
                &*tools[1].id,
                &*tools[1].function_name,
                &*tools[1].arguments
            ),
            ("second", "write", "{}")
        );
    }

    #[tokio::test]
    async fn openai_real_transport_keeps_sparse_tool_identity_and_unterminated_finish() {
        let (client,server)=fixture(ApiFormat::OpenAI,concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"text\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":5,\"id\":\"call\",\"function\":{\"name\":\"read\",\"arguments\":\"{}\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"尾\"},\"finish_reason\":\"tool_calls\"}]}"
        ));
        let result = client
            .chat_stream(
                &[json!({"role":"user","content":"hello"})],
                None,
                |_| {},
                Some(1024),
            )
            .await
            .unwrap();
        assert_eq!(server.join().unwrap()["max_tokens"], 1024);
        assert_eq!(result.content.as_deref(), Some("text尾"));
        assert_eq!(result.tool_calls.len(), 1);
        assert_eq!(result.tool_calls[0].id, "call");
        assert_eq!(result.finish_reason, "tool_calls");
    }
}
