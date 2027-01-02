// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
use crate::error::DbError;
use rusqlite::{params, Connection};
use zoro_core::evidence::{Anchor, Comparison, SavedAnchor};
pub(crate) fn migrate(conn: &Connection) -> Result<(), DbError> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS research_anchors(id TEXT PRIMARY KEY,paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,data TEXT NOT NULL,pinned INTEGER NOT NULL,note_id TEXT REFERENCES notes(id) ON DELETE SET NULL);
        CREATE INDEX IF NOT EXISTS idx_research_anchors_paper ON research_anchors(paper_id);
        CREATE TABLE IF NOT EXISTS research_comparisons(id TEXT PRIMARY KEY,title TEXT NOT NULL,data TEXT NOT NULL);")?;
    Ok(())
}
pub fn save_anchor(
    conn: &Connection,
    anchor: &Anchor,
    pinned: bool,
    note_id: Option<&str>,
) -> Result<SavedAnchor, DbError> {
    if !anchor.valid() {
        return Err(DbError::Other("Invalid evidence anchor".into()));
    }
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO research_anchors(id,paper_id,data,pinned,note_id) VALUES(?1,?2,?3,?4,?5)",
        params![
            id,
            anchor.paper_id,
            serde_json::to_string(anchor)?,
            pinned,
            note_id
        ],
    )?;
    Ok(SavedAnchor {
        id,
        anchor: anchor.clone(),
        pinned,
        note_id: note_id.map(str::to_owned),
    })
}
pub fn list_anchors(conn: &Connection, paper: &str) -> Result<Vec<SavedAnchor>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id,data,pinned,note_id FROM research_anchors WHERE paper_id=?1 ORDER BY rowid DESC",
    )?;
    let rows = stmt.query_map([paper], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, bool>(2)?,
            r.get::<_, Option<String>>(3)?,
        ))
    })?;
    let mut result = Vec::new();
    for row in rows {
        let (id, data, pinned, note_id) = row?;
        match serde_json::from_str(&data) {
            Ok(anchor) => result.push(SavedAnchor {
                id,
                anchor,
                pinned,
                note_id,
            }),
            Err(error) => tracing::warn!(%error,"Skipping malformed saved evidence anchor"),
        }
    }
    Ok(result)
}
pub fn remove_anchor(conn: &Connection, id: &str) -> Result<(), DbError> {
    conn.execute("DELETE FROM research_anchors WHERE id=?1", [id])?;
    Ok(())
}
pub fn save_comparison(conn: &Connection, comparison: &Comparison) -> Result<(), DbError> {
    if comparison.id.is_empty()
        || comparison.title.trim().is_empty()
        || comparison
            .rows
            .iter()
            .any(|r| !r.evidence.valid() || r.metric.trim().is_empty())
    {
        return Err(DbError::Other("Invalid comparison or evidence".into()));
    }
    conn.execute("INSERT INTO research_comparisons(id,title,data) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET title=excluded.title,data=excluded.data",params![comparison.id,comparison.title,serde_json::to_string(comparison)?])?;
    Ok(())
}
pub fn comparisons(conn: &Connection) -> Result<Vec<Comparison>, DbError> {
    let mut stmt = conn.prepare("SELECT data FROM research_comparisons ORDER BY rowid DESC")?;
    let mut out = Vec::new();
    for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
        match serde_json::from_str(&row?) {
            Ok(v) => out.push(v),
            Err(error) => tracing::warn!(%error,"Skipping malformed comparison"),
        }
    }
    Ok(out)
}
