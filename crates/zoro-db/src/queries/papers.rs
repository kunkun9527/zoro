// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::error::DbError;
use rusqlite::{params, Connection};
use uuid::Uuid;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PaperRow {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub short_title: Option<String>,
    pub abstract_text: Option<String>,
    pub doi: Option<String>,
    pub arxiv_id: Option<String>,
    pub url: Option<String>,
    pub pdf_url: Option<String>,
    pub html_url: Option<String>,
    pub thumbnail_url: Option<String>,
    pub published_date: Option<String>,
    pub added_date: String,
    pub modified_date: String,
    pub source: Option<String>,
    pub read_status: String,
    pub rating: Option<i32>,
    pub extra_json: Option<String>,
    pub dir_path: String,
    pub entry_type: Option<String>,
    pub journal: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub pages: Option<String>,
    pub publisher: Option<String>,
    pub issn: Option<String>,
    pub isbn: Option<String>,
    #[serde(default = "default_downloaded")]
    pub pdf_downloaded: bool,
    #[serde(default = "default_downloaded")]
    pub html_downloaded: bool,
}

fn default_downloaded() -> bool {
    true
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct CreatePaperInput {
    pub slug: String,
    pub title: String,
    pub short_title: Option<String>,
    pub abstract_text: Option<String>,
    pub doi: Option<String>,
    pub arxiv_id: Option<String>,
    pub url: Option<String>,
    pub pdf_url: Option<String>,
    pub html_url: Option<String>,
    pub thumbnail_url: Option<String>,
    pub published_date: Option<String>,
    pub added_date: Option<String>,
    pub source: Option<String>,
    pub dir_path: String,
    pub extra_json: Option<String>,
    pub entry_type: Option<String>,
    pub journal: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub pages: Option<String>,
    pub publisher: Option<String>,
    pub issn: Option<String>,
    pub isbn: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PaperFilter {
    pub collection_id: Option<String>,
    pub tag_name: Option<String>,
    pub read_status: Option<String>,
    pub search_query: Option<String>,
    pub uncategorized: Option<bool>,
    pub sort_by: Option<String>, // "added_date", "title", "published_date"
    pub sort_order: Option<String>, // "asc", "desc"
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

pub fn insert_paper(conn: &Connection, input: &CreatePaperInput) -> Result<PaperRow, DbError> {
    insert_paper_with_id(conn, input, &Uuid::new_v4().to_string())
}

/// Remote sync must keep the originating stable ID so subsequent changes
/// and associations address exactly the same paper.
pub fn insert_paper_with_id(
    conn: &Connection,
    input: &CreatePaperInput,
    id: &str,
) -> Result<PaperRow, DbError> {
    let now = chrono::Utc::now().to_rfc3339();
    let added = input.added_date.as_deref().unwrap_or(&now);

    // Generate a unique slug — if the base slug already exists, append -2, -3, etc.
    let slug = unique_paper_slug(conn, &input.slug);
    // Update dir_path to use the actual (possibly suffixed) slug
    // Slug is a final path component, never a substring of a parent.
    // Preserve the caller's slash spelling and any unrelated custom path.
    let dir_path = input
        .dir_path
        .strip_suffix(&input.slug)
        .filter(|prefix| prefix.is_empty() || prefix.ends_with(['/', '\\']))
        .map_or_else(
            || input.dir_path.clone(),
            |prefix| format!("{prefix}{slug}"),
        );

    conn.execute(
        "INSERT INTO papers (id, slug, title, short_title, abstract_text, doi, arxiv_id, url, pdf_url, html_url, thumbnail_url, published_date, added_date, modified_date, source, read_status, extra_json, dir_path, entry_type, journal, volume, issue, pages, publisher, issn, isbn)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 'unread', ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)",
        params![
            id, slug, input.title, input.short_title, input.abstract_text, input.doi, input.arxiv_id,
            input.url, input.pdf_url, input.html_url, input.thumbnail_url, input.published_date,
            added, now, input.source, input.extra_json, dir_path,
            input.entry_type, input.journal, input.volume, input.issue,
            input.pages, input.publisher, input.issn, input.isbn
        ],
    )?;

    get_paper(conn, id)
}

/// Generate a unique slug for a paper. If `base_slug` already exists, try
/// `base_slug-2`, `base_slug-3`, etc. until a free one is found.
fn unique_paper_slug(conn: &Connection, base_slug: &str) -> String {
    let exists = |s: &str| -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM papers WHERE slug = ?1",
            params![s],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0)
            > 0
    };

    if !exists(base_slug) {
        return base_slug.to_string();
    }

    let mut counter = 2u32;
    loop {
        let candidate = format!("{}-{}", base_slug, counter);
        if !exists(&candidate) {
            return candidate;
        }
        counter += 1;
    }
}

pub(super) const PAPER_SELECT_COLS: &str =
    "p.id, p.slug, p.title, p.short_title, p.abstract_text, p.doi, p.arxiv_id, p.url, \
     p.pdf_url, p.html_url, p.thumbnail_url, p.published_date, p.added_date, p.modified_date, \
     p.source, p.read_status, p.rating, p.extra_json, p.dir_path, \
     p.entry_type, p.journal, p.volume, p.issue, p.pages, p.publisher, p.issn, p.isbn, \
     COALESCE(p.pdf_downloaded, 1), COALESCE(p.html_downloaded, 1)";

pub(super) fn row_to_paper(row: &rusqlite::Row) -> rusqlite::Result<PaperRow> {
    Ok(PaperRow {
        id: row.get(0)?,
        slug: row.get(1)?,
        title: row.get(2)?,
        short_title: row.get(3)?,
        abstract_text: row.get(4)?,
        doi: row.get(5)?,
        arxiv_id: row.get(6)?,
        url: row.get(7)?,
        pdf_url: row.get(8)?,
        html_url: row.get(9)?,
        thumbnail_url: row.get(10)?,
        published_date: row.get(11)?,
        added_date: row.get(12)?,
        modified_date: row.get(13)?,
        source: row.get(14)?,
        read_status: row.get(15)?,
        rating: row.get(16)?,
        extra_json: row.get(17)?,
        dir_path: row.get(18)?,
        entry_type: row.get(19)?,
        journal: row.get(20)?,
        volume: row.get(21)?,
        issue: row.get(22)?,
        pages: row.get(23)?,
        publisher: row.get(24)?,
        issn: row.get(25)?,
        isbn: row.get(26)?,
        pdf_downloaded: row.get::<_, i32>(27)? != 0,
        html_downloaded: row.get::<_, i32>(28)? != 0,
    })
}

fn lookup_paper(conn: &Connection, column: &str, value: &str) -> Result<PaperRow, DbError> {
    // column is selected exclusively by the two typed public lookups below.
    let sql = format!("SELECT {PAPER_SELECT_COLS} FROM papers p WHERE {column} = ?1");
    conn.query_row(&sql, params![value], row_to_paper)
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => {
                DbError::NotFound(format!("Paper not found: {value}"))
            }
            other => DbError::Sqlite(other),
        })
}

pub fn get_paper(conn: &Connection, id: &str) -> Result<PaperRow, DbError> {
    lookup_paper(conn, "p.id", id)
}

/// Compose the same SQL projection for all list and exact lookup paths.
pub fn list_papers(conn: &Connection, filter: &PaperFilter) -> Result<Vec<PaperRow>, DbError> {
    use rusqlite::types::ToSql;
    let mut sql = format!("SELECT {PAPER_SELECT_COLS} FROM papers p");
    let mut conditions = Vec::new();
    let mut values: Vec<&dyn ToSql> = Vec::new();
    for (value, join, predicate) in [
        (
            filter.collection_id.as_ref(),
            " JOIN paper_collections pc ON p.id = pc.paper_id",
            "pc.collection_id = ?",
        ),
        (
            filter.tag_name.as_ref(),
            " JOIN paper_tags pt ON p.id = pt.paper_id JOIN tags t ON pt.tag_id = t.id",
            "t.name = ?",
        ),
        (filter.read_status.as_ref(), "", "p.read_status = ?"),
    ] {
        if let Some(value) = value {
            sql.push_str(join);
            conditions.push(predicate);
            values.push(value);
        }
    }
    if filter.uncategorized == Some(true) {
        conditions
            .push("NOT EXISTS (SELECT 1 FROM paper_collections pc2 WHERE pc2.paper_id = p.id)");
    }
    if !conditions.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&conditions.join(" AND "));
    }

    let sort_col = match filter.sort_by.as_deref() {
        Some("title") => "p.title",
        Some("published_date") => "p.published_date",
        Some("modified_date") => "p.modified_date",
        _ => "p.added_date",
    };
    let order = if filter.sort_order.as_deref() == Some("asc") {
        "ASC"
    } else {
        "DESC"
    };
    sql.push_str(&format!(" ORDER BY {sort_col} {order} LIMIT ? OFFSET ?"));
    let limit = filter.limit.unwrap_or(50);
    let offset = filter.offset.unwrap_or(0);
    values.extend([&limit as &dyn ToSql, &offset]);

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(values.as_slice(), row_to_paper)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct UpdatePaperInput {
    pub title: Option<String>,
    pub short_title: Option<Option<String>>,
    pub abstract_text: Option<Option<String>>,
    pub doi: Option<Option<String>>,
    pub arxiv_id: Option<Option<String>>,
    pub url: Option<Option<String>>,
    pub pdf_url: Option<Option<String>>,
    pub html_url: Option<Option<String>>,
    pub thumbnail_url: Option<Option<String>>,
    pub published_date: Option<Option<String>>,
    pub source: Option<Option<String>>,
    pub extra_json: Option<Option<String>>,
    pub entry_type: Option<Option<String>>,
    pub journal: Option<Option<String>>,
    pub volume: Option<Option<String>>,
    pub issue: Option<Option<String>>,
    pub pages: Option<Option<String>>,
    pub publisher: Option<Option<String>>,
    pub issn: Option<Option<String>>,
    pub isbn: Option<Option<String>>,
}

/// A missing field means no change; a present nullable field can explicitly
/// set NULL. Each column and its binding is declared once.
pub fn update_paper(conn: &Connection, id: &str, input: &UpdatePaperInput) -> Result<(), DbError> {
    use rusqlite::types::ToSql;
    fn bound<T: ToSql>(value: &Option<T>) -> Option<&dyn ToSql> {
        value.as_ref().map(|value| value as &dyn ToSql)
    }
    let fields = [
        ("title", bound(&input.title)),
        ("short_title", bound(&input.short_title)),
        ("abstract_text", bound(&input.abstract_text)),
        ("doi", bound(&input.doi)),
        ("arxiv_id", bound(&input.arxiv_id)),
        ("url", bound(&input.url)),
        ("pdf_url", bound(&input.pdf_url)),
        ("html_url", bound(&input.html_url)),
        ("thumbnail_url", bound(&input.thumbnail_url)),
        ("published_date", bound(&input.published_date)),
        ("source", bound(&input.source)),
        ("extra_json", bound(&input.extra_json)),
        ("entry_type", bound(&input.entry_type)),
        ("journal", bound(&input.journal)),
        ("volume", bound(&input.volume)),
        ("issue", bound(&input.issue)),
        ("pages", bound(&input.pages)),
        ("publisher", bound(&input.publisher)),
        ("issn", bound(&input.issn)),
        ("isbn", bound(&input.isbn)),
    ];
    let mut sets = Vec::new();
    let mut values: Vec<&dyn ToSql> = Vec::new();
    for (column, value) in fields {
        if let Some(value) = value {
            sets.push(format!("{column} = ?"));
            values.push(value);
        }
    }
    if sets.is_empty() {
        return Ok(());
    }
    let now = chrono::Utc::now().to_rfc3339();
    sets.push("modified_date = ?".to_string());
    values.extend([&now as &dyn ToSql, &id]);
    let sql = format!("UPDATE papers SET {} WHERE id = ?", sets.join(", "));
    require_changed(conn.execute(&sql, values.as_slice())?, id)
}

fn require_changed(changed: usize, id: &str) -> Result<(), DbError> {
    if changed == 0 {
        Err(DbError::NotFound(format!("Paper not found: {id}")))
    } else {
        Ok(())
    }
}

pub fn update_paper_status(conn: &Connection, id: &str, read_status: &str) -> Result<(), DbError> {
    let now = chrono::Utc::now().to_rfc3339();
    let updated = conn.execute(
        "UPDATE papers SET read_status = ?1, modified_date = ?2 WHERE id = ?3",
        params![read_status, now, id],
    )?;
    require_changed(updated, id)
}

pub fn update_paper_rating(
    conn: &Connection,
    id: &str,
    rating: Option<i32>,
) -> Result<(), DbError> {
    let now = chrono::Utc::now().to_rfc3339();
    let updated = conn.execute(
        "UPDATE papers SET rating = ?1, modified_date = ?2 WHERE id = ?3",
        params![rating, now, id],
    )?;
    require_changed(updated, id)
}

pub fn delete_paper(conn: &Connection, id: &str) -> Result<(), DbError> {
    let deleted = conn.execute("DELETE FROM papers WHERE id = ?1", params![id])?;
    require_changed(deleted, id)
}

pub fn count_papers(conn: &Connection) -> Result<i64, DbError> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM papers", [], |row| row.get(0))?;
    Ok(count)
}

// Author operations for a paper
pub fn set_paper_authors(
    conn: &Connection,
    paper_id: &str,
    authors: &[(String, Option<String>, Option<String>)],
) -> Result<(), DbError> {
    // Delete existing
    conn.execute(
        "DELETE FROM paper_authors WHERE paper_id = ?1",
        params![paper_id],
    )?;

    for (position, (name, affiliation, orcid)) in authors.iter().enumerate() {
        // Find or create author
        let author_id = match conn.query_row(
            "SELECT id FROM authors WHERE name = ?1",
            params![name],
            |row| row.get::<_, String>(0),
        ) {
            Ok(id) => id,
            Err(_) => {
                let id = Uuid::new_v4().to_string();
                conn.execute(
                    "INSERT INTO authors (id, name, affiliation, orcid) VALUES (?1, ?2, ?3, ?4)",
                    params![id, name, affiliation, orcid],
                )?;
                id
            }
        };

        conn.execute(
            "INSERT INTO paper_authors (paper_id, author_id, position) VALUES (?1, ?2, ?3)",
            params![paper_id, author_id, position as i32],
        )?;
    }

    Ok(())
}

#[allow(clippy::type_complexity)]
pub fn get_paper_authors(
    conn: &Connection,
    paper_id: &str,
) -> Result<Vec<(String, Option<String>, Option<String>)>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT a.name, a.affiliation, a.orcid
         FROM authors a
         JOIN paper_authors pa ON a.id = pa.author_id
         WHERE pa.paper_id = ?1
         ORDER BY pa.position",
    )?;

    let rows = stmt.query_map(params![paper_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
        ))
    })?;

    let mut authors = Vec::new();
    for row in rows {
        authors.push(row?);
    }
    Ok(authors)
}

/// Update the pdf_downloaded flag for a paper.
pub fn set_pdf_downloaded(conn: &Connection, id: &str, downloaded: bool) -> Result<(), DbError> {
    let val: i32 = if downloaded { 1 } else { 0 };
    let updated = conn.execute(
        "UPDATE papers SET pdf_downloaded = ?1 WHERE id = ?2",
        params![val, id],
    )?;
    require_changed(updated, id)
}

/// Update the html_downloaded flag for a paper.
pub fn set_html_downloaded(conn: &Connection, id: &str, downloaded: bool) -> Result<(), DbError> {
    let val: i32 = if downloaded { 1 } else { 0 };
    let updated = conn.execute(
        "UPDATE papers SET html_downloaded = ?1 WHERE id = ?2",
        params![val, id],
    )?;
    require_changed(updated, id)
}

/// Get a paper by its slug.
pub fn get_paper_by_slug(conn: &Connection, slug: &str) -> Result<PaperRow, DbError> {
    lookup_paper(conn, "p.slug", slug)
}

#[cfg(test)]
mod projection_tests {
    use super::*;
    use crate::queries::{annotations, collections, search, tags};

    fn fixture() -> (crate::Database, PaperRow) {
        let db = crate::Database::open_in_memory().unwrap();
        let input: CreatePaperInput = serde_json::from_value(serde_json::json!({
            "slug": "projection", "title": "Projection converter", "short_title": "Short",
            "abstract_text": "Distinct abstract", "doi": "10.1/projection", "arxiv_id": "2401.12345",
            "url": "https://example.invalid/source", "pdf_url": "https://example.invalid/pdf",
            "html_url": "https://example.invalid/html", "thumbnail_url": "https://example.invalid/thumb",
            "published_date": "2024-05-06", "added_date": "2024-06-07", "source": "test",
            "dir_path": "projection", "extra_json": "{}", "entry_type": "article", "journal": "Journal",
            "volume": "12", "issue": "3", "pages": "77-82", "publisher": "Publisher",
            "issn": "1234-5678", "isbn": "978-1-2345"
        })).unwrap();
        let paper = insert_paper(&db.conn, &input).unwrap();
        (db, paper)
    }

    fn filter() -> PaperFilter {
        serde_json::from_str("{}").unwrap()
    }

    #[test]
    fn test_all_paper_projections_and_partial_updates_agree() {
        let (db, inserted) = fixture();
        let c = &db.conn;
        update_paper_status(c, &inserted.id, "reading").unwrap();
        update_paper_rating(c, &inserted.id, Some(4)).unwrap();
        set_pdf_downloaded(c, &inserted.id, false).unwrap();
        set_html_downloaded(c, &inserted.id, true).unwrap();
        let mut patch: UpdatePaperInput = serde_json::from_str("{}").unwrap();
        patch.short_title = Some(None);
        patch.volume = Some(Some("42".into()));
        patch.publisher = Some(Some("Other Publisher".into()));
        update_paper(c, &inserted.id, &patch).unwrap();
        let expected = get_paper(c, &inserted.id).unwrap();
        assert_eq!(expected.short_title, None);
        assert_eq!(expected.volume.as_deref(), Some("42"));
        assert_eq!(expected.publisher.as_deref(), Some("Other Publisher"));
        assert_eq!(expected.title, "Projection converter");
        assert_eq!(expected.doi.as_deref(), Some("10.1/projection"));
        assert_eq!(expected.read_status, "reading");
        assert_eq!(expected.rating, Some(4));
        assert!(!expected.pdf_downloaded);
        assert!(expected.html_downloaded);
        let expected = serde_json::to_value(expected).unwrap();
        for actual in [
            get_paper_by_slug(c, "projection").unwrap(),
            list_papers(c, &filter()).unwrap().remove(0),
            search::search_papers(c, "Projection", 50)
                .unwrap()
                .remove(0),
        ] {
            assert_eq!(serde_json::to_value(actual).unwrap(), expected);
        }
        let empty: UpdatePaperInput = serde_json::from_str("{}").unwrap();
        update_paper(c, &inserted.id, &empty).unwrap();
        assert_eq!(
            serde_json::to_value(get_paper(c, &inserted.id).unwrap()).unwrap(),
            expected
        );
        assert!(matches!(get_paper(c, "missing"), Err(DbError::NotFound(_))));
        assert!(matches!(
            get_paper_by_slug(c, "missing"),
            Err(DbError::NotFound(_))
        ));
        assert!(matches!(
            update_paper(c, "missing", &patch),
            Err(DbError::NotFound(_))
        ));
    }

    #[test]
    fn test_filter_combinations_and_annotation_source_contract() {
        let (db, p) = fixture();
        let c = &db.conn;
        let col = collections::create_collection(c, "Selected", None, None).unwrap();
        collections::add_paper_to_collection(c, &p.id, &col.id).unwrap();
        tags::add_tag_to_paper(c, &p.id, "Circuit", "manual").unwrap();
        let mut f = filter();
        f.collection_id = Some(col.id);
        f.tag_name = Some("Circuit".into());
        f.read_status = Some("unread".into());
        assert_eq!(list_papers(c, &f).unwrap()[0].id, p.id);
        f.uncategorized = Some(true);
        assert!(list_papers(c, &f).unwrap().is_empty());
        f.uncategorized = None;
        f.offset = Some(1);
        assert!(list_papers(c, &f).unwrap().is_empty());
        f.offset = None;
        f.tag_name = Some("not found".into());
        assert!(list_papers(c, &f).unwrap().is_empty());
        let a = annotations::insert_annotation(
            c,
            &p.id,
            "highlight",
            "yellow",
            Some("note"),
            Some("text"),
            None,
            "{}",
            2,
            None,
        )
        .unwrap();
        let b = annotations::insert_annotation(
            c,
            &p.id,
            "text",
            "red",
            None,
            None,
            Some("image"),
            "{}",
            1,
            Some("attachments/a.pdf"),
        )
        .unwrap();
        assert_eq!(
            annotations::list_annotations(c, &p.id, None).unwrap()[0].id,
            a.id
        );
        assert_eq!(
            annotations::list_annotations(c, &p.id, Some("attachments/a.pdf")).unwrap()[0].id,
            b.id
        );
        let all = annotations::list_all_annotations(c, &p.id).unwrap();
        assert_eq!(
            all.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
            [b.id.as_str(), a.id.as_str()]
        );
        let updated = annotations::update_annotation(c, &a.id, Some("blue"), Some(None)).unwrap();
        assert_eq!(updated.comment, None);
        assert_eq!(updated.color, "blue");
        assert_eq!(
            serde_json::to_value(updated).unwrap(),
            serde_json::to_value(annotations::get_annotation(c, &a.id).unwrap()).unwrap()
        );
        assert!(matches!(
            annotations::get_annotation(c, "missing"),
            Err(DbError::NotFound(_))
        ));
    }
}

#[cfg(test)]
mod slug_path_tests {
    use super::*;
    #[test]
    fn test_duplicate_slug_does_not_rename_ancestor_directories() {
        let db = crate::Database::open_in_memory().unwrap();
        let input: CreatePaperInput = serde_json::from_value(
            serde_json::json!({"slug":"paper","title":"Paper","dir_path":"papers/paper"}),
        )
        .unwrap();
        let first = insert_paper(&db.conn, &input).unwrap();
        let second = insert_paper(&db.conn, &input).unwrap();
        assert_eq!(first.dir_path, "papers/paper");
        assert_eq!(second.slug, "paper-2");
        assert_eq!(second.dir_path, "papers/paper-2");
    }
}
