// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};

pub fn file_hash(path: &Path) -> std::io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Stage a byte-stream copy in its destination directory and verify exactly
/// the expected content hash before any caller may publish it.
pub(crate) fn stage_verified_copy(
    source: &std::path::Path,
    dir: &std::path::Path,
    hash: &str,
) -> Result<tempfile::NamedTempFile, Box<dyn std::error::Error>> {
    fs::create_dir_all(dir)?;
    let mut file = fs::File::open(source)?;
    let mut temp = tempfile::Builder::new()
        .prefix(".zoro-zotero-")
        .tempfile_in(dir)?;
    let mut actual = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        actual.update(&buf[..n]);
        temp.write_all(&buf[..n])?;
    }
    if format!("{:x}", actual.finalize()) != hash {
        return Err("Zotero attachment changed during copy; retry synchronization".into());
    }
    temp.as_file_mut().sync_all()?;
    Ok(temp)
}
