// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::error::DbError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use zoro_core::research::{merge_terms, ContextCard, Term, TermStrategy, WorkflowPrefs};

pub(crate) fn migrate(conn: &Connection) -> Result<(), DbError> {
    let tx = conn.unchecked_transaction()?;
    tx.execute_batch("
        CREATE TABLE IF NOT EXISTS research_prefs (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS research_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS research_bindings (profile_id TEXT NOT NULL REFERENCES research_profiles(id) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK(kind IN ('collection','tag','paper')), target_id TEXT NOT NULL,
            PRIMARY KEY(profile_id,kind,target_id));
        CREATE TABLE IF NOT EXISTS research_terms (scope TEXT NOT NULL, lang TEXT NOT NULL, source TEXT NOT NULL COLLATE BINARY,
            data TEXT NOT NULL, PRIMARY KEY(scope,lang,source));
        CREATE TABLE IF NOT EXISTS research_cards (paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
            lang TEXT NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(paper_id,lang));
        CREATE TABLE IF NOT EXISTS research_pending (paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
            lang TEXT NOT NULL, source TEXT NOT NULL COLLATE BINARY, target TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending', PRIMARY KEY(paper_id,lang,source));
        CREATE TABLE IF NOT EXISTS research_meta (key TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS research_translation_quality (id TEXT PRIMARY KEY REFERENCES translations(id) ON DELETE CASCADE, modified_date TEXT NOT NULL, warnings TEXT NOT NULL);
    ")?;
    if tx.execute(
        "INSERT OR IGNORE INTO research_meta(key) VALUES('profiles-v1')",
        [],
    )? == 1
    {
        tx.execute("INSERT INTO research_profiles(id,name,priority) VALUES('ic','Analog / power integrated circuits',0),('ai','AI / large language models',0)",[])?;
        for source in ["MOSFET", "VDD", "GND", "Ron", "Vth", "VGS", "VDS"] {
            store_terms(
                &tx,
                "profile:ic",
                "zh",
                &[Term {
                    source: source.into(),
                    target: source.into(),
                    strategy: TermStrategy::Keep,
                }],
            )?;
        }
        for source in ["LLM", "RLHF", "LoRA"] {
            store_terms(
                &tx,
                "profile:ai",
                "zh",
                &[Term {
                    source: source.into(),
                    target: source.into(),
                    strategy: TermStrategy::Keep,
                }],
            )?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub priority: i64,
    pub bindings: Vec<Binding>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Binding {
    pub kind: String,
    pub target_id: String,
}

pub fn prefs(conn: &Connection) -> Result<WorkflowPrefs, DbError> {
    let data: Option<String> = conn
        .query_row("SELECT data FROM research_prefs WHERE id=1", [], |r| {
            r.get(0)
        })
        .optional()?;
    data.map(|v| serde_json::from_str(&v).map_err(DbError::from))
        .transpose()
        .map(|prefs: Option<WorkflowPrefs>| {
            let mut prefs = prefs.unwrap_or_default();
            prefs.trim_identifiers();
            prefs
        })
}
pub fn save_prefs(conn: &Connection, prefs: &WorkflowPrefs) -> Result<(), DbError> {
    let mut prefs = prefs.clone();
    prefs.trim_identifiers();
    conn.execute("INSERT INTO research_prefs(id,data) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET data=excluded.data",[serde_json::to_string(&prefs)?])?;
    Ok(())
}
pub fn profiles(conn: &Connection) -> Result<Vec<Profile>, DbError> {
    let mut stmt =
        conn.prepare("SELECT id,name,priority FROM research_profiles ORDER BY priority,id")?;
    let mut rows = stmt
        .query_map([], |r| {
            Ok(Profile {
                id: r.get(0)?,
                name: r.get(1)?,
                priority: r.get(2)?,
                bindings: Vec::new(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut stmt = conn.prepare(
        "SELECT kind,target_id FROM research_bindings WHERE profile_id=?1 ORDER BY kind,target_id",
    )?;
    for p in &mut rows {
        p.bindings = stmt
            .query_map([&p.id], |r| {
                Ok(Binding {
                    kind: r.get(0)?,
                    target_id: r.get(1)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
    }
    Ok(rows)
}
pub fn save_profile(conn: &Connection, profile: &Profile) -> Result<(), DbError> {
    if profile.id.trim().is_empty() || profile.name.trim().is_empty() {
        return Err(DbError::Other("Profile ID and name are required".into()));
    }
    let tx = conn.unchecked_transaction()?;
    tx.execute("INSERT INTO research_profiles(id,name,priority) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET name=excluded.name,priority=excluded.priority",params![profile.id,profile.name,profile.priority])?;
    tx.execute(
        "DELETE FROM research_bindings WHERE profile_id=?1",
        [&profile.id],
    )?;
    for binding in &profile.bindings {
        let query = match binding.kind.as_str() {
            "collection" => "SELECT EXISTS(SELECT 1 FROM collections WHERE id=?1)",
            "tag" => "SELECT EXISTS(SELECT 1 FROM tags WHERE id=?1)",
            "paper" => "SELECT EXISTS(SELECT 1 FROM papers WHERE id=?1)",
            _ => return Err(DbError::Other("Unknown binding kind".into())),
        };
        if !tx.query_row(query, [&binding.target_id], |r| r.get::<_, bool>(0))? {
            return Err(DbError::NotFound(binding.target_id.clone()));
        }
        tx.execute(
            "INSERT OR IGNORE INTO research_bindings(profile_id,kind,target_id) VALUES(?1,?2,?3)",
            params![profile.id, binding.kind, binding.target_id],
        )?;
    }
    tx.commit()?;
    Ok(())
}
pub fn delete_profile(conn: &Connection, id: &str) -> Result<(), DbError> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM research_terms WHERE scope=?1",
        [format!("profile:{id}")],
    )?;
    tx.execute("DELETE FROM research_profiles WHERE id=?1", [id])?;
    tx.commit()?;
    Ok(())
}
fn valid_scope(conn: &Connection, scope: &str) -> Result<(), DbError> {
    if scope == "global" {
        return Ok(());
    }
    let (kind, id) = scope
        .split_once(':')
        .ok_or_else(|| DbError::Other("Invalid glossary scope".into()))?;
    let query = match kind {
        "profile" => "SELECT EXISTS(SELECT 1 FROM research_profiles WHERE id=?1)",
        "paper" => "SELECT EXISTS(SELECT 1 FROM papers WHERE id=?1)",
        _ => return Err(DbError::Other("Invalid glossary scope".into())),
    };
    if !conn.query_row(query, [id], |r| r.get::<_, bool>(0))? {
        return Err(DbError::NotFound(scope.into()));
    }
    Ok(())
}
fn store_terms(conn: &Connection, scope: &str, lang: &str, terms: &[Term]) -> Result<(), DbError> {
    for term in terms {
        if !term.valid() {
            return Err(DbError::Other("Invalid term".into()));
        }
        conn.execute("INSERT INTO research_terms(scope,lang,source,data) VALUES(?1,?2,?3,?4) ON CONFLICT(scope,lang,source) DO UPDATE SET data=excluded.data",params![scope,lang,term.source,serde_json::to_string(term)?])?;
    }
    Ok(())
}
pub fn save_terms(
    conn: &Connection,
    scope: &str,
    lang: &str,
    terms: &[Term],
) -> Result<(), DbError> {
    valid_scope(conn, scope)?;
    if lang.is_empty() || terms.iter().any(|term| !term.valid()) {
        return Err(DbError::Other("Language and valid terms required".into()));
    }
    let tx = conn.unchecked_transaction()?;
    store_terms(&tx, scope, lang, &merge_terms([terms.to_vec()]))?;
    tx.commit()?;
    Ok(())
}
pub fn delete_term(
    conn: &Connection,
    scope: &str,
    lang: &str,
    source: &str,
) -> Result<(), DbError> {
    valid_scope(conn, scope)?;
    conn.execute(
        "DELETE FROM research_terms WHERE scope=?1 AND lang=?2 AND source=?3",
        params![scope, lang, source],
    )?;
    Ok(())
}
pub fn terms(conn: &Connection, scope: &str, lang: &str) -> Result<Vec<Term>, DbError> {
    let mut stmt =
        conn.prepare("SELECT data FROM research_terms WHERE scope=?1 AND lang=?2 ORDER BY source")?;
    let rows = stmt.query_map(params![scope, lang], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for row in rows {
        match serde_json::from_str(&row?) {
            Ok(t) => out.push(t),
            Err(e) => tracing::warn!(%e,"Skipping malformed research term"),
        }
    }
    Ok(out)
}
pub fn bound_profiles(conn: &Connection, paper: &str) -> Result<Vec<String>, DbError> {
    let mut stmt=conn.prepare("SELECT DISTINCT p.id,p.priority FROM research_profiles p JOIN research_bindings b ON p.id=b.profile_id
        WHERE (b.kind='paper' AND b.target_id=?1)
        OR (b.kind='collection' AND EXISTS(SELECT 1 FROM paper_collections c WHERE c.paper_id=?1 AND c.collection_id=b.target_id))
        OR (b.kind='tag' AND EXISTS(SELECT 1 FROM paper_tags t WHERE t.paper_id=?1 AND t.tag_id=b.target_id))
        ORDER BY p.priority,p.id")?;
    let result = stmt
        .query_map([paper], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(result)
}
pub fn effective_terms(
    conn: &Connection,
    paper: Option<&str>,
    lang: &str,
    threshold: i64,
    legacy_enabled: bool,
) -> Result<Vec<Term>, DbError> {
    let legacy = if legacy_enabled {
        super::glossary::list_active_glossary(conn, lang, threshold)?
            .into_iter()
            .map(|r| Term {
                source: r.source_term,
                target: r.translated_term,
                strategy: TermStrategy::Translate,
            })
            .collect()
    } else {
        Vec::new()
    };
    let mut layers = vec![legacy, terms(conn, "global", lang)?];
    if let Some(paper) = paper {
        for profile in bound_profiles(conn, paper)? {
            layers.push(terms(conn, &format!("profile:{profile}"), lang)?);
        }
        layers.push(terms(conn, &format!("paper:{paper}"), lang)?);
    }
    Ok(merge_terms(layers))
}
pub fn card(
    conn: &Connection,
    paper: &str,
    lang: &str,
    fingerprint: Option<&str>,
) -> Result<Option<ContextCard>, DbError> {
    let data:Option<String>=conn.query_row("SELECT data FROM research_cards WHERE paper_id=?1 AND lang=?2 AND (?3 IS NULL OR fingerprint=?3)",params![paper,lang,fingerprint],|r|r.get(0)).optional()?;
    data.map(|s| serde_json::from_str(&s).map_err(DbError::from))
        .transpose()
}
pub fn save_card(
    conn: &Connection,
    paper: &str,
    lang: &str,
    fingerprint: &str,
    card: &ContextCard,
) -> Result<(), DbError> {
    conn.execute("INSERT INTO research_cards(paper_id,lang,fingerprint,data) VALUES(?1,?2,?3,?4) ON CONFLICT(paper_id,lang) DO UPDATE SET fingerprint=excluded.fingerprint,data=excluded.data",params![paper,lang,fingerprint,serde_json::to_string(card)?])?;
    Ok(())
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingTerm {
    pub paper_id: String,
    pub lang: String,
    pub source: String,
    pub target: String,
}
pub fn add_pending(
    conn: &Connection,
    paper: &str,
    lang: &str,
    terms: &[Term],
) -> Result<(), DbError> {
    let tx = conn.unchecked_transaction()?;
    for term in terms.iter().filter(|t| t.valid()) {
        tx.execute("INSERT INTO research_pending(paper_id,lang,source,target,status) VALUES(?1,?2,?3,?4,'pending') ON CONFLICT(paper_id,lang,source) DO UPDATE SET target=excluded.target WHERE status='pending'",params![paper,lang,term.source,term.target_text()])?;
    }
    tx.commit()?;
    Ok(())
}
pub fn pending(conn: &Connection, paper: &str) -> Result<Vec<PendingTerm>, DbError> {
    let mut stmt=conn.prepare("SELECT paper_id,lang,source,target FROM research_pending WHERE paper_id=?1 AND status='pending' ORDER BY source")?;
    let rows = stmt
        .query_map([paper], |r| {
            Ok(PendingTerm {
                paper_id: r.get(0)?,
                lang: r.get(1)?,
                source: r.get(2)?,
                target: r.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
pub fn review_term(
    conn: &Connection,
    item: &PendingTerm,
    scope: Option<&str>,
    strategy: TermStrategy,
) -> Result<(), DbError> {
    if let Some(scope) = scope {
        valid_scope(conn, scope)?;
    }
    let tx = conn.unchecked_transaction()?;
    let target: String=tx.query_row("SELECT target FROM research_pending WHERE paper_id=?1 AND lang=?2 AND source=?3 AND status='pending'",params![item.paper_id,item.lang,item.source],|r|r.get(0))?;
    if let Some(scope) = scope {
        store_terms(
            &tx,
            scope,
            &item.lang,
            &[Term {
                source: item.source.clone(),
                target: if strategy == TermStrategy::Keep {
                    item.source.clone()
                } else {
                    target
                },
                strategy,
            }],
        )?;
    }
    tx.execute(
        "UPDATE research_pending SET status=?4 WHERE paper_id=?1 AND lang=?2 AND source=?3",
        params![
            item.paper_id,
            item.lang,
            item.source,
            if scope.is_some() {
                "adopted"
            } else {
                "ignored"
            }
        ],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn save_quality(
    conn: &Connection,
    id: &str,
    date: &str,
    warnings: &[String],
) -> Result<(), DbError> {
    conn.execute("INSERT INTO research_translation_quality(id,modified_date,warnings) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET modified_date=excluded.modified_date,warnings=excluded.warnings",params![id,date,serde_json::to_string(warnings)?])?;
    Ok(())
}
pub fn quality(conn: &Connection, id: &str, date: &str) -> Result<Vec<String>, DbError> {
    let data: Option<String> = conn
        .query_row(
            "SELECT warnings FROM research_translation_quality WHERE id=?1 AND modified_date=?2",
            params![id, date],
            |r| r.get(0),
        )
        .optional()?;
    data.map(|v| serde_json::from_str(&v).map_err(DbError::from))
        .transpose()
        .map(Option::unwrap_or_default)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_old_library_file_upgrade_preserves_existing_rows() {
        let path =
            std::env::temp_dir().join(format!("zoro-old-library-{}.db", uuid::Uuid::new_v4()));
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
            crate::schema::create_legacy_tables(&conn).unwrap();
            conn.execute("INSERT INTO papers(id,slug,title,dir_path,added_date,modified_date) VALUES('p','p','Legacy','papers/p','now','now')",[]).unwrap();
            super::super::attachments::insert_attachment(
                &conn,
                "p",
                "paper.zh.pdf",
                "pdf",
                Some("application/pdf"),
                Some(123),
                "paper.zh.pdf",
                "legacy",
            )
            .unwrap();
            super::super::notes::insert_note(&conn, "p", "legacy note").unwrap();
            super::super::translations::upsert_translation(
                &conn,
                "paper",
                "p",
                "title",
                "zh",
                "legacy translated title",
                None,
            )
            .unwrap();
            super::super::glossary::add_glossary_term(&conn, "VGS", "VGS", "zh", "manual").unwrap();
            super::super::annotations::insert_annotation(
                &conn,
                "p",
                "highlight",
                "#ff0000",
                None,
                Some("old text"),
                None,
                "{}",
                1,
                Some("paper.zh.pdf"),
            )
            .unwrap();
        }
        let db = crate::Database::open(&path).unwrap();
        assert_eq!(
            super::super::attachments::get_paper_attachments(&db.conn, "p").unwrap()[0].filename,
            "paper.zh.pdf"
        );
        assert_eq!(
            super::super::notes::list_notes(&db.conn, "p").unwrap()[0].content,
            "legacy note"
        );
        assert_eq!(
            super::super::translations::get_translations(&db.conn, "paper", "p", "zh").unwrap()[0]
                .translated_text,
            "legacy translated title"
        );
        assert_eq!(
            super::super::annotations::list_all_annotations(&db.conn, "p")
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            super::super::glossary::list_glossary(&db.conn, "zh").unwrap()[0].source_term,
            "VGS"
        );
        assert_eq!(profiles(&db.conn).unwrap().len(), 2);
        drop(db);
        let _ = std::fs::remove_file(path);
    }
    #[test]
    fn test_legacy_migration_and_three_layers() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::schema::create_legacy_tables(&conn).unwrap();
        conn.execute("INSERT INTO papers(id,slug,title,dir_path,added_date,modified_date) VALUES('p','p','Paper','p','now','now')",[]).unwrap();
        conn.execute("INSERT INTO notes(id,paper_id,content,created_date,modified_date) VALUES('n','p','old note','now','now')",[]).unwrap();
        conn.execute("INSERT INTO translations(id,entity_type,entity_id,field,target_lang,translated_text,created_date,modified_date) VALUES('t','paper','p','title','zh','old translation','now','now')",[]).unwrap();
        super::super::glossary::add_glossary_term(&conn, "gate", "旧", "zh", "manual").unwrap();
        crate::schema::create_tables(&conn).unwrap();
        assert_eq!(
            conn.query_row("SELECT content FROM notes WHERE id='n'", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "old note"
        );
        assert_eq!(
            conn.query_row(
                "SELECT translated_text FROM translations WHERE id='t'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "old translation"
        );
        let t = |target: &str| Term {
            source: "gate".into(),
            target: target.into(),
            strategy: TermStrategy::Translate,
        };
        save_terms(&conn, "global", "zh", &[t("global")]).unwrap();
        save_profile(
            &conn,
            &Profile {
                id: "ic".into(),
                name: "IC".into(),
                priority: 1,
                bindings: vec![Binding {
                    kind: "paper".into(),
                    target_id: "p".into(),
                }],
            },
        )
        .unwrap();
        save_terms(&conn, "profile:ic", "zh", &[t("profile")]).unwrap();
        assert_eq!(
            effective_terms(&conn, Some("p"), "zh", 5, true)
                .unwrap()
                .iter()
                .find(|t| t.source == "gate")
                .unwrap()
                .target,
            "profile"
        );
        save_terms(&conn, "paper:p", "zh", &[t("paper")]).unwrap();
        assert_eq!(
            effective_terms(&conn, Some("p"), "zh", 5, true)
                .unwrap()
                .iter()
                .find(|t| t.source == "gate")
                .unwrap()
                .target,
            "paper"
        );
        let card = ContextCard {
            topic: "test".into(),
            ..Default::default()
        };
        save_card(&conn, "p", "zh", "hash1", &card).unwrap();
        assert!(super::card(&conn, "p", "zh", Some("hash2"))
            .unwrap()
            .is_none());
        assert_eq!(
            super::card(&conn, "p", "zh", Some("hash1"))
                .unwrap()
                .unwrap()
                .topic,
            "test"
        );
        add_pending(&conn, "p", "zh", &[t("pending")]).unwrap();
        let p = pending(&conn, "p").unwrap().pop().unwrap();
        review_term(&conn, &p, Some("profile:ic"), TermStrategy::Keep).unwrap();
        add_pending(&conn, "p", "zh", &[t("new")]).unwrap();
        assert!(pending(&conn, "p").unwrap().is_empty());
        delete_profile(&conn, "ai").unwrap();
        crate::schema::create_tables(&conn).unwrap();
        assert!(!profiles(&conn).unwrap().iter().any(|p| p.id == "ai"));
        assert_eq!(
            super::super::glossary::list_glossary(&conn, "zh").unwrap()[0].translated_term,
            "旧"
        );
    }
}
