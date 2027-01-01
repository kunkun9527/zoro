// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/// Shell-like quoting without treating normal Windows path backslashes as escapes.
pub fn parse_extra_argv(input: &str) -> Result<Vec<String>, String> {
    let mut args = Vec::new();
    let mut token = String::new();
    let mut quoted = None;
    let mut started = false;
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\'
            && chars.peek().is_some_and(|n| {
                Some(*n) == quoted
                    || (quoted.is_none() && (*n == '"' || *n == '\'' || n.is_whitespace()))
            })
        {
            if let Some(next) = chars.next() {
                token.push(next);
                started = true;
            }
            continue;
        }
        if c == '"' || c == '\'' {
            if quoted == Some(c) {
                quoted = None;
                started = true;
                continue;
            }
            if quoted.is_none() {
                quoted = Some(c);
                started = true;
                continue;
            }
        }
        if c.is_whitespace() && quoted.is_none() {
            if started {
                args.push(std::mem::take(&mut token));
                started = false;
            }
        } else {
            token.push(c);
            started = true;
        }
    }
    if quoted.is_some() {
        return Err("Unclosed quote in PDF translation arguments".into());
    }
    if started {
        args.push(token);
    }
    Ok(args)
}

pub fn managed_extra_args(args: Vec<String>) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut it = args.into_iter();
    while let Some(arg) = it.next() {
        let (key, inline) = arg
            .split_once('=')
            .map_or((arg.as_str(), false), |(key, _)| (key, true));
        match key {
            "--files"
            | "--output"
            | "-o"
            | "--lang-out"
            | "-lo"
            | "--qps"
            | "-q"
            | "--watermark-output-mode"
            | "--openai-model"
            | "--openai-base-url"
            | "--openai-api-key"
            | "-k" => {
                if !inline && it.next().is_none() {
                    return Err(format!("Missing value for managed option {key}"));
                }
            }
            "--openai" | "--no-dual" => {}
            "--config" | "-c" | "--no-mono" | "--only-include-translated-page" => {
                return Err(format!(
                    "{key} conflicts with the managed full monolingual PDF output"
                ))
            }
            _ => out.push(arg),
        }
    }
    Ok(out)
}

fn secret_option(arg: &str) -> bool {
    let key = arg.split('=').next().unwrap_or(arg).to_ascii_lowercase();
    key.starts_with('-')
        && (key.contains("key")
            || key.contains("token")
            || key.contains("password")
            || key.contains("credential")
            || key.contains("secret")
            || key.contains("authorization")
            || key == "-k")
}
pub fn collect_secret_values(args: &[String]) -> Vec<String> {
    let mut secrets = Vec::new();
    for (i, arg) in args.iter().enumerate() {
        if secret_option(arg) {
            if let Some((_, v)) = arg.split_once('=') {
                secrets.push(v.to_string());
            } else if let Some(v) = args.get(i + 1) {
                secrets.push(v.clone());
            }
        }
    }
    secrets
}
pub fn redacted_args(args: &[String]) -> Vec<String> {
    let secrets = collect_secret_values(args);
    args.iter()
        .map(|a| {
            secrets
                .iter()
                .filter(|s| !s.is_empty())
                .fold(a.clone(), |v, s| v.replace(s, "[redacted]"))
        })
        .collect()
}
pub fn redact_tail(bytes: &[u8], secrets: &[String]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let text = secrets
        .iter()
        .filter(|s| !s.is_empty())
        .fold(text.into_owned(), |v, s| v.replace(s, "[redacted]"));
    text.chars()
        .rev()
        .take(300)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect()
}
pub async fn bounded_tail(mut reader: impl tokio::io::AsyncRead + Unpin) -> Vec<u8> {
    use tokio::io::AsyncReadExt;
    const CAP: usize = 16384;
    let mut tail = Vec::new();
    let mut chunk = [0; 4096];
    let mut truncated = false;
    while let Ok(n) = reader.read(&mut chunk).await {
        if n == 0 {
            break;
        }
        tail.extend_from_slice(&chunk[..n]);
        if tail.len() > CAP {
            tail.drain(..tail.len() - CAP);
            truncated = true;
        }
    }
    if truncated {
        if let Some(eol) = tail.iter().position(|&b| b == b'\n') {
            tail.drain(..=eol);
        } else {
            tail.clear();
        }
    }
    tail
}

pub fn find_translated_pdf(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    let mut files = std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.to_ascii_lowercase().ends_with(".mono.pdf"))
        });
    let first = files.next()?;
    if files.next().is_some() {
        None
    } else {
        Some(first)
    }
}

#[cfg(test)]
mod pdf_command_tests {
    use super::*;
    #[test]
    fn args_keep_windows_paths_and_unicode() {
        assert_eq!(parse_extra_argv(r#"--custom-system-prompt "保留 公式" --glossary-files 'C:\My Docs\terms.csv' --no-dual"#).unwrap(),["--custom-system-prompt","保留 公式","--glossary-files",r"C:\My Docs\terms.csv","--no-dual"]);
        assert!(parse_extra_argv("--test 'unclosed").is_err());
        assert_eq!(
            managed_extra_args(vec![
                "--qps=10".into(),
                "--output".into(),
                "other".into(),
                "--future".into(),
                "值".into()
            ])
            .unwrap(),
            ["--future", "值"]
        );
        assert_eq!(
            redact_tail("汉".repeat(400).as_bytes(), &[])
                .chars()
                .count(),
            300
        );
    }
}
