// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

//! Inspect two local PDF files without sending them to a translation service.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let source = args.next().ok_or("Usage: quality_probe SOURCE CANDIDATE")?;
    let candidate = args.next().ok_or("Usage: quality_probe SOURCE CANDIDATE")?;
    let report = zoro_metadata::pdf_quality::inspect(
        std::path::Path::new(&source),
        std::path::Path::new(&candidate),
    );
    println!("{}", serde_json::to_string_pretty(&report)?);
    Ok(())
}
