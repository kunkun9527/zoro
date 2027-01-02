// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use serde_json::{json, Value};

/// HTTP transport fragments are not UTF-8 or SSE message boundaries.
pub fn take_sse_line(buffer: &mut Vec<u8>) -> Option<String> {
    let end = buffer.iter().position(|&b| b == b'\n')?;
    let line = String::from_utf8_lossy(&buffer[..end])
        .trim_end()
        .to_owned();
    buffer.drain(..=end);
    Some(line)
}

/// Both the direct streaming client and the proxy speak the same Anthropic
/// tool definition dialect. Preserve unknown schema data and omit incomplete
/// OpenAI function definitions without inventing tool names.
pub fn anthropic_tool_definitions(tools: &[Value]) -> Vec<Value> {
    tools.iter().filter_map(|tool|{
        let function=tool.get("function")?;
        Some(json!({
            "name":function.get("name")?,
            "description":function.get("description").unwrap_or(&Value::Null),
            "input_schema":function.get("parameters").unwrap_or(&json!({"type":"object","properties":{}})),
        }))
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_tool_projection_retains_schema_and_omits_incomplete_definitions() {
        let tools = [
            json!({"function":{"name":"read","parameters":{"type":"object","required":["path"]}}}),
            json!({"function":{"name":"list","description":"List"},"type":"function"}),
            json!({"function":{}}),
            json!({"type":"other"}),
        ];
        assert_eq!(
            anthropic_tool_definitions(&tools),
            [
                json!({"name":"read","description":null,"input_schema":{"type":"object","required":["path"]}}),
                json!({"name":"list","description":"List","input_schema":{"type":"object","properties":{}}})
            ]
        );
    }
}
