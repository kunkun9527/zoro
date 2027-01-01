// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
use crate::error::DbError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

pub(crate) fn migrate(conn: &Connection) -> Result<(), DbError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS zotero_links(
        library_id TEXT NOT NULL,item_key TEXT NOT NULL,attachment_key TEXT NOT NULL,
        paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
        source_hash TEXT NOT NULL,last_synced_version INTEGER NOT NULL,citekey TEXT,
        PRIMARY KEY(library_id,item_key,attachment_key));
        CREATE INDEX IF NOT EXISTS idx_zotero_links_paper ON zotero_links(paper_id);",
    )?;
    Ok(())
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Link {
    pub library_id: String,
    pub item_key: String,
    pub attachment_key: String,
    pub paper_id: String,
    pub attachment_id: Option<String>,
    pub source_hash: String,
    pub last_synced_version: i64,
    pub citekey: Option<String>,
}
fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Link> {
    Ok(Link {
        library_id: row.get(0)?,
        item_key: row.get(1)?,
        attachment_key: row.get(2)?,
        paper_id: row.get(3)?,
        attachment_id: row.get(4)?,
        source_hash: row.get(5)?,
        last_synced_version: row.get(6)?,
        citekey: row.get(7)?,
    })
}
pub fn get(
    conn: &Connection,
    library: &str,
    item: &str,
    attachment: &str,
) -> Result<Option<Link>, DbError> {
    Ok(conn.query_row("SELECT library_id,item_key,attachment_key,paper_id,attachment_id,source_hash,last_synced_version,citekey FROM zotero_links WHERE library_id=?1 AND item_key=?2 AND attachment_key=?3",params![library,item,attachment],read).optional()?)
}
pub fn for_paper(conn: &Connection, paper: &str) -> Result<Vec<Link>, DbError> {
    let mut stmt=conn.prepare("SELECT library_id,item_key,attachment_key,paper_id,attachment_id,source_hash,last_synced_version,citekey FROM zotero_links WHERE paper_id=?1 ORDER BY library_id,item_key,attachment_key")?;
    let rows = stmt
        .query_map([paper], read)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
pub fn put(conn: &Connection, link: &Link) -> Result<(), DbError> {
    conn.execute("INSERT INTO zotero_links(library_id,item_key,attachment_key,paper_id,attachment_id,source_hash,last_synced_version,citekey) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
        ON CONFLICT(library_id,item_key,attachment_key) DO UPDATE SET attachment_id=excluded.attachment_id,source_hash=excluded.source_hash,last_synced_version=excluded.last_synced_version,citekey=COALESCE(excluded.citekey,zotero_links.citekey)
        WHERE zotero_links.paper_id=excluded.paper_id",params![link.library_id,link.item_key,link.attachment_key,link.paper_id,link.attachment_id,link.source_hash,link.last_synced_version,link.citekey])?;
    Ok(())
}
