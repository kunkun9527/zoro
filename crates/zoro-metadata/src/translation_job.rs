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
/// Replace the union of secret occurrences in the original text. Repeated
/// String::replace runs can expose the suffix of a longer overlapping secret
/// or interpret the replacement marker itself as a credential.
fn redact_secrets(text: &str, secrets: &[String]) -> String {
    let mut result = String::with_capacity(text.len());
    let mut covered_until = 0;
    for (index, ch) in text.char_indices() {
        let end = secrets
            .iter()
            .filter(|secret| !secret.is_empty() && text[index..].starts_with(secret.as_str()))
            .map(|secret| index + secret.len())
            .max();
        if let Some(end) = end {
            if index >= covered_until {
                result.push_str("[redacted]");
            }
            covered_until = covered_until.max(end);
        }
        if index >= covered_until {
            result.push(ch);
        }
    }
    result
}

pub fn redacted_args(args: &[String]) -> Vec<String> {
    let secrets = collect_secret_values(args);
    args.iter()
        .map(|arg| redact_secrets(arg, &secrets))
        .collect()
}
pub fn redact_tail(bytes: &[u8], secrets: &[String]) -> String {
    let text = redact_secrets(&String::from_utf8_lossy(bytes), secrets);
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

/// Keep explicit user cache bypass and add exactly one flag for retries.
pub fn with_pdf_cache_policy(mut extra: Vec<String>, retranslate: bool) -> Vec<String> {
    if retranslate && !extra.iter().any(|arg| arg == "--ignore-cache") {
        extra.push("--ignore-cache".into());
    }
    extra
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

/// Separate explicitly supplied legacy glossary options from other user argv.
/// The caller merges the user-selected CSV files with the scoped glossary and
/// emits exactly one managed path. BabelDOC uses a comma-separated value.
#[derive(Debug, Default)]
pub struct PdfGlossaryOptions {
    pub files: Vec<String>,
    pub term_model: Option<String>,
    pub save_extracted: bool,
    pub extra: Vec<String>,
}
pub fn pdf_glossary_options(args: Vec<String>) -> Result<PdfGlossaryOptions, String> {
    let mut result = PdfGlossaryOptions::default();
    let mut it = args.into_iter();
    while let Some(arg) = it.next() {
        let (key, value) = arg
            .split_once('=')
            .map_or((arg.as_str(), None), |(k, v)| (k, Some(v)));
        match key {
            "--glossary-files" | "--openai-term-extraction-model" => {
                let value = match value {
                    Some(v) => v.to_owned(),
                    None => it
                        .next()
                        .filter(|v| !v.starts_with("--"))
                        .ok_or_else(|| format!("Missing value for {key}"))?,
                };
                if key == "--glossary-files" {
                    result.files.extend(
                        value
                            .split(',')
                            .map(str::trim)
                            .filter(|p| !p.is_empty())
                            .map(str::to_owned),
                    );
                } else {
                    result.term_model = Some(value);
                }
            }
            "--save-auto-extracted-glossary" if value.is_none() => result.save_extracted = true,
            "--save-auto-extracted-glossary" => {
                return Err("Expected flag without a value: --save-auto-extracted-glossary".into())
            }
            _ => result.extra.push(arg),
        }
    }
    result.extra = managed_extra_args(result.extra)?;
    Ok(result)
}
#[cfg(test)]
mod glossary_options_tests {
    use super::*;
    #[test]
    fn test_managed_glossary_options() {
        let options = pdf_glossary_options(vec![
            "--glossary-files=A.csv,B.csv".into(),
            "--openai-term-extraction-model".into(),
            "fast".into(),
            "--save-auto-extracted-glossary".into(),
            "--skip-clean".into(),
        ])
        .unwrap();
        assert_eq!(options.files, ["A.csv", "B.csv"]);
        assert_eq!(options.term_model.as_deref(), Some("fast"));
        assert!(options.save_extracted);
        assert_eq!(options.extra, ["--skip-clean"]);
        assert!(
            pdf_glossary_options(vec!["--glossary-files".into(), "--skip-clean".into()]).is_err()
        );
    }
}

#[cfg(test)]
mod cache_policy_tests {
    #[test]
    fn test_explicit_and_automatic_cache_bypass() {
        use super::with_pdf_cache_policy;
        assert!(with_pdf_cache_policy(vec![], false).is_empty());
        assert_eq!(
            with_pdf_cache_policy(vec!["--skip-clean".into()], true),
            ["--skip-clean", "--ignore-cache"]
        );
        assert_eq!(
            with_pdf_cache_policy(vec!["--ignore-cache".into()], true),
            ["--ignore-cache"]
        );
        assert_eq!(
            with_pdf_cache_policy(vec!["--ignore-cache".into()], false),
            ["--ignore-cache"]
        );
    }
}

#[cfg(test)]
mod translation_boundary_tests {
    use super::*;

    #[test]
    fn test_overlapping_secrets_are_fully_redacted() {
        let args = [
            "--api-key".into(),
            "abc123".into(),
            "--credential=abc123LONG".into(),
            "--other".into(),
            "abc123LONG".into(),
        ];
        let redacted = redacted_args(&args);
        assert_eq!(
            redacted,
            [
                "--api-key",
                "[redacted]",
                "--credential=[redacted]",
                "--other",
                "[redacted]"
            ]
        );
        let output = redact_tail(
            b"provider abc123LONG and abc123",
            &collect_secret_values(&args),
        );
        assert_eq!(output, "provider [redacted] and [redacted]");
        // A later match may begin inside an already redacted span.
        assert_eq!(
            redact_tail(b"abcde", &["abc".into(), "cde".into()]),
            "[redacted]"
        );
        assert_eq!(
            redact_tail("密钥匙".as_bytes(), &["密钥".into(), "钥匙".into()]),
            "[redacted]"
        );
    }

    #[test]
    fn test_argv_empty_escaped_and_windows_tokens() {
        assert_eq!(
            parse_extra_argv(r#"--args "" 'a"b' "a\"b" c\ d C:\tmp\paper.pdf"#).unwrap(),
            ["--args", "", "a\"b", "a\"b", "c d", r"C:\tmp\paper.pdf"]
        );
        assert!(parse_extra_argv("x \"unfinished").is_err());
        assert!(managed_extra_args(vec!["--output".into()]).is_err());
        assert!(managed_extra_args(vec!["--config=x".into()]).is_err());
    }

    #[test]
    fn test_unique_candidate_only_and_secret_option_variants() {
        struct Temp(std::path::PathBuf);
        impl Drop for Temp {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let dir = Temp(std::env::temp_dir().join(format!("zoro-candidate-{}", std::process::id())));
        std::fs::create_dir(&dir.0).unwrap();
        assert!(find_translated_pdf(&dir.0).is_none());
        let a = dir.0.join("paper.mono.pdf");
        std::fs::write(&a, b"candidate").unwrap();
        std::fs::write(dir.0.join("paper.dual.pdf"), b"ignored").unwrap();
        std::fs::create_dir(dir.0.join("folder.mono.pdf")).unwrap();
        assert_eq!(find_translated_pdf(&dir.0), Some(a));
        std::fs::write(dir.0.join("second.MONO.PDF"), b"ambiguous").unwrap();
        assert!(find_translated_pdf(&dir.0).is_none());
        let args = vec![
            "--credential=cred".into(),
            "--TOKEN".into(),
            "token".into(),
            "-k=key".into(),
            "--not-secretish".into(),
            "extra".into(),
        ];
        assert_eq!(
            collect_secret_values(&args),
            ["cred", "token", "key", "extra"]
        );
    }

    #[tokio::test]
    async fn test_bounded_tail_keeps_only_complete_truncated_lines() {
        let short = b"one\ntwo";
        assert_eq!(bounded_tail(&short[..]).await, short);
        let mut long = vec![b'x'; 20000];
        long.extend(b"\nlast line\n");
        assert_eq!(bounded_tail(long.as_slice()).await, b"last line\n");
        let one_line = vec![b'X'; 20000];
        assert!(bounded_tail(one_line.as_slice()).await.is_empty());
    }
}
