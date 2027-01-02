// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

pub mod crossref;
pub mod dblp;
pub mod doi_content_negotiation;
pub mod error;
pub mod openalex;
pub mod pdf_extract;
pub mod pdf_quality;
pub mod pdf_resolve;
pub mod semantic_scholar;
pub mod translation_job;
pub mod unpaywall;

pub use error::MetadataError;
use serde::{Deserialize, Serialize};

/// Result of enriching a paper's metadata from external APIs.
/// Fields are `Some` only when the API returned data.
#[derive(Debug, Clone, Default)]
pub struct EnrichmentResult {
    pub entry_type: Option<String>,
    pub journal: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub pages: Option<String>,
    pub publisher: Option<String>,
    pub issn: Option<String>,
    pub isbn: Option<String>,
    pub doi: Option<String>,
    pub arxiv_id: Option<String>,
    pub pdf_url: Option<String>,
    pub published_date: Option<String>,
    pub abstract_text: Option<String>,
    pub authors: Option<Vec<(String, Option<String>)>>, // (name, affiliation)
    pub fields_of_study: Option<Vec<String>>,           // e.g. ["Computer Science", "Mathematics"]
}

/// Main enrichment pipeline.
///
/// 1. Has DOI? → CrossRef (primary metadata source)
/// 2. Has arXiv ID? → Semantic Scholar (to discover DOI) → then CrossRef
/// 3. No identifiers but has title? → Semantic Scholar title search to discover DOI/arXiv
/// 4. Merge results (CrossRef preferred, Semantic Scholar fills gaps)
/// 5. Resolve OA PDF URL if not already known
pub async fn enrich_paper(
    client: &reqwest::Client,
    doi: Option<&str>,
    arxiv_id: Option<&str>,
) -> Result<EnrichmentResult, MetadataError> {
    enrich_paper_with_title(client, doi, arxiv_id, None).await
}

mod enrichment;
pub use enrichment::enrich_paper_with_title;

fn fill_missing<T>(target: &mut Option<T>, value: impl FnOnce() -> Option<T>) {
    if target.is_none() {
        *target = value();
    }
}
fn merge_crossref(result: &mut EnrichmentResult, cr: &crossref::CrossRefWork) {
    fill_missing(&mut result.entry_type, || {
        cr.work_type.as_ref().map(|t| crossref_type_to_entry(t))
    });
    fill_missing(&mut result.journal, || {
        cr.container_title.as_ref().and_then(|v| v.first()).cloned()
    });
    fill_missing(&mut result.volume, || cr.volume.clone());
    fill_missing(&mut result.issue, || cr.issue.clone());
    fill_missing(&mut result.pages, || cr.page.clone());
    fill_missing(&mut result.publisher, || cr.publisher.clone());
    fill_missing(&mut result.issn, || {
        cr.issn.as_ref().and_then(|v| v.first()).cloned()
    });
    fill_missing(&mut result.isbn, || {
        cr.isbn.as_ref().and_then(|v| v.first()).cloned()
    });
    fill_missing(&mut result.published_date, || cr.published_date());
    fill_missing(&mut result.abstract_text, || cr.abstract_text.clone());
}

fn merge_semantic_scholar(result: &mut EnrichmentResult, s2: &semantic_scholar::S2Paper) {
    if result.journal.is_none() {
        if let Some(ref j) = s2.journal {
            result.journal = j.name.clone();
            if result.volume.is_none() {
                result.volume = j.volume.clone();
            }
            if result.pages.is_none() {
                result.pages = j.pages.clone();
            }
        }
    }
    fill_missing(&mut result.published_date, || s2.publication_date.clone());
    fill_missing(&mut result.abstract_text, || s2.abstract_text.clone());
    // Derive entry_type from S2 publication types
    if result.entry_type.is_none() {
        if let Some(ref types) = s2.publication_types {
            result.entry_type = s2_types_to_entry(types);
        }
    }
    // OA PDF URL from S2
    if result.pdf_url.is_none() {
        if let Some(ref oa) = s2.open_access_pdf {
            if let Some(ref url) = oa.url {
                result.pdf_url = Some(url.clone());
            }
        }
    }
    // Extract fields of study (prefer s2-generated categories)
    if result.fields_of_study.is_none() {
        if let Some(ref fields) = s2.s2_fields_of_study {
            let categories: Vec<String> =
                fields.iter().filter_map(|f| f.category.clone()).collect();
            if !categories.is_empty() {
                result.fields_of_study = Some(categories);
            }
        }
    }
}

fn s2_types_to_entry(types: &[String]) -> Option<String> {
    for t in types {
        match t.as_str() {
            "JournalArticle" => return Some("article".to_string()),
            "Conference" => return Some("inproceedings".to_string()),
            "Book" => return Some("book".to_string()),
            "BookSection" => return Some("incollection".to_string()),
            "Review" => return Some("article".to_string()),
            "Dataset" => return Some("misc".to_string()),
            _ => {}
        }
    }
    None
}

fn merge_openalex(result: &mut EnrichmentResult, oa: &openalex::OpenAlexWork) {
    if result.entry_type.is_none() {
        result.entry_type = oa.work_type.as_ref().map(|t| openalex_type_to_entry(t));
    }
    if result.journal.is_none() {
        if let Some(ref src) = oa.primary_location {
            if let Some(ref source) = src.source {
                result.journal = source.display_name.clone();
                if result.issn.is_none() {
                    result.issn = source.issn_l.clone();
                }
            }
        }
    }
    if let Some(ref biblio) = oa.biblio {
        if result.volume.is_none() {
            result.volume = biblio.volume.clone();
        }
        if result.issue.is_none() {
            result.issue = biblio.issue.clone();
        }
        if result.pages.is_none() {
            match (&biblio.first_page, &biblio.last_page) {
                (Some(fp), Some(lp)) => result.pages = Some(format!("{}-{}", fp, lp)),
                (Some(fp), None) => result.pages = Some(fp.clone()),
                _ => {}
            }
        }
    }
    if result.published_date.is_none() {
        result.published_date = oa.publication_date.clone();
    }
}

fn crossref_type_to_entry(crossref_type: &str) -> String {
    match crossref_type {
        "journal-article" => "article".to_string(),
        "proceedings-article" => "inproceedings".to_string(),
        "book" | "monograph" => "book".to_string(),
        "book-chapter" => "incollection".to_string(),
        "dissertation" => "phdthesis".to_string(),
        "report" => "techreport".to_string(),
        "posted-content" => "misc".to_string(),
        other => other.to_string(),
    }
}

fn openalex_type_to_entry(openalex_type: &str) -> String {
    match openalex_type {
        "article" | "journal-article" => "article".to_string(),
        "proceedings-article" | "proceedings" => "inproceedings".to_string(),
        "book" => "book".to_string(),
        "book-chapter" => "incollection".to_string(),
        "dissertation" => "phdthesis".to_string(),
        "report" => "techreport".to_string(),
        other => other.to_string(),
    }
}

/// A single metadata search result returned to the UI for manual selection.
#[derive(Debug, Clone, serde::Serialize)]
pub struct MetadataCandidate {
    /// Which API returned this result ("Semantic Scholar" or "OpenAlex")
    pub source: String,
    pub title: Option<String>,
    pub authors: Option<Vec<String>>,
    pub year: Option<i32>,
    pub venue: Option<String>,
    pub doi: Option<String>,
    pub arxiv_id: Option<String>,
    pub abstract_text: Option<String>,
}

/// Structured search parameters for metadata search.
/// Each field is optional; the search combines non-empty fields to build
/// queries for Semantic Scholar and OpenAlex APIs, similar to Zotero's
/// advanced search.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct MetadataSearchParams {
    pub title: Option<String>,
    pub author: Option<String>,
    pub doi: Option<String>,
    pub arxiv_id: Option<String>,
    pub year: Option<String>,
    pub journal: Option<String>,
    pub isbn: Option<String>,
}

impl MetadataSearchParams {
    fn search_text(&self) -> String {
        [&self.title, &self.author]
            .into_iter()
            .filter_map(|value| value.as_deref().map(str::trim))
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn to_oa_filter(&self) -> Option<String> {
        let filters: Vec<_> = [
            ("publication_year:", &self.year),
            (
                "primary_location.source.display_name.search:",
                &self.journal,
            ),
            ("doi:https://doi.org/", &self.doi),
        ]
        .into_iter()
        .filter_map(|(prefix, value)| {
            let v = value.as_deref()?.trim();
            (!v.is_empty()).then(|| format!("{prefix}{v}"))
        })
        .collect();
        (!filters.is_empty()).then(|| filters.join(","))
    }

    /// Check if there is any usable search criterion.
    fn is_empty(&self) -> bool {
        let all_blank = |s: &Option<String>| s.as_ref().is_none_or(|v| v.trim().is_empty());
        all_blank(&self.title)
            && all_blank(&self.author)
            && all_blank(&self.doi)
            && all_blank(&self.arxiv_id)
            && all_blank(&self.year)
            && all_blank(&self.journal)
            && all_blank(&self.isbn)
    }
}

/// Search multiple APIs by query (title, DOI, arXiv ID, or free text) and
/// return a list of candidate results for the user to pick from.
///
/// Unlike the automatic enrichment pipeline which picks the best match,
/// this returns *all* candidates so the user can decide.
pub async fn search_metadata_candidates(
    client: &reqwest::Client,
    params: &MetadataSearchParams,
) -> Vec<MetadataCandidate> {
    if params.is_empty() {
        return Vec::new();
    }

    let mut candidates = Vec::new();

    // Direct identifiers maintain existing DOI then arXiv order.
    for (prefix, value) in [("DOI:", &params.doi), ("ArXiv:", &params.arxiv_id)] {
        if let Some(value) = value.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            if let Ok(paper) =
                semantic_scholar::fetch_semantic_scholar(client, &format!("{prefix}{value}")).await
            {
                candidates.push(s2_candidate(paper));
            }
        }
    }

    // Build free-text search query from title + author fields
    let s2_query = params.search_text();
    let oa_search = params.search_text();
    let oa_filter = params.to_oa_filter();

    // Only do text searches if there's a query to search for, or filters to apply
    let do_s2_search = !s2_query.is_empty();
    let do_oa_search = !oa_search.is_empty() || oa_filter.is_some();

    // Search Semantic Scholar
    let s2_future = async {
        if !do_s2_search {
            return None;
        }
        let mut req = client
            .get(format!(
                "https://api.semanticscholar.org/graph/v1/paper/search?fields={}&limit=5",
                "title,abstract,year,venue,externalIds,authors"
            ))
            .query(&[("query", s2_query.as_str())]);

        // S2 supports year range filter
        if let Some(ref y) = params.year {
            let y = y.trim();
            if !y.is_empty() {
                req = req.query(&[("year", y)]);
            }
        }

        let resp = req.header("User-Agent", "Zoro/0.1").send().await;

        match resp {
            Ok(r) if r.status().is_success() => {
                #[derive(Deserialize)]
                struct Resp {
                    data: Option<Vec<semantic_scholar::S2Paper>>,
                }
                r.json::<Resp>().await.ok().and_then(|b| b.data)
            }
            _ => None,
        }
    };

    // Search OpenAlex
    let oa_future = async {
        if !do_oa_search {
            return None;
        }
        let mut params_list: Vec<(&str, String)> = vec![
            ("mailto", "zoro@gmail.com".to_string()),
            ("per_page", "5".to_string()),
        ];

        if !oa_search.is_empty() {
            params_list.push(("search", oa_search.clone()));
        }

        if let Some(ref f) = oa_filter {
            params_list.push(("filter", f.clone()));
        }

        let resp = client
            .get("https://api.openalex.org/works")
            .query(&params_list)
            .header("User-Agent", "Zoro/0.1")
            .send()
            .await;

        match resp {
            Ok(r) if r.status().is_success() => {
                #[derive(Deserialize)]
                struct Resp {
                    results: Option<Vec<openalex::OpenAlexWork>>,
                }
                r.json::<Resp>().await.ok().and_then(|b| b.results)
            }
            _ => None,
        }
    };

    // Search CrossRef by query (bibliographic search)
    let cr_query = params.search_text(); // reuse title+author text
    let cr_future = async {
        if cr_query.is_empty() {
            return None;
        }
        let resp = client
            .get("https://api.crossref.org/works")
            .query(&[
                ("query.bibliographic", cr_query.as_str()),
                ("rows", "5"),
                ("sort", "relevance"),
                ("order", "desc"),
            ])
            .header(
                "User-Agent",
                "Zoro/0.1 (https://github.com/ruihanglix/zoro; mailto:zoro@gmail.com)",
            )
            .send()
            .await;

        match resp {
            Ok(r) if r.status().is_success() => {
                #[derive(Deserialize)]
                struct Resp {
                    message: Option<CrSearchMessage>,
                }
                #[derive(Deserialize)]
                struct CrSearchMessage {
                    items: Option<Vec<crossref::CrossRefWork>>,
                }
                r.json::<Resp>()
                    .await
                    .ok()
                    .and_then(|b| b.message)
                    .and_then(|m| m.items)
            }
            _ => None,
        }
    };

    // Search DBLP
    let dblp_query = params.search_text(); // reuse title+author text
    let dblp_future = async {
        if dblp_query.is_empty() {
            return Err(MetadataError::NotFound("empty query".into()));
        }
        dblp::search_by_query(client, &dblp_query, 5).await
    };

    // Run all four searches concurrently
    let (s2_results, oa_results, cr_results, dblp_results) =
        tokio::join!(s2_future, oa_future, cr_future, dblp_future);

    if let Some(papers) = s2_results {
        candidates.extend(papers.into_iter().map(s2_candidate));
    }

    // Convert OpenAlex results
    if let Some(works) = oa_results {
        for w in works {
            let doi = w.extracted_doi();
            let arxiv = doi.as_ref().and_then(|d| extract_arxiv_from_doi(d));
            let venue = w
                .primary_location
                .as_ref()
                .and_then(|l| l.source.as_ref())
                .and_then(|s| s.display_name.clone());
            let year = w
                .publication_date
                .as_ref()
                .and_then(|d| d.split('-').next())
                .and_then(|y| y.parse::<i32>().ok());
            candidates.push(MetadataCandidate {
                source: "OpenAlex".into(),
                title: w.title.clone(),
                authors: None, // OpenAlex basic search doesn't include authors inline
                year,
                venue,
                doi,
                arxiv_id: arxiv,
                abstract_text: None,
            });
        }
    }

    // Convert CrossRef results
    if let Some(works) = cr_results {
        for w in works {
            let doi = w.doi.clone();
            let arxiv = doi.as_ref().and_then(|d| extract_arxiv_from_doi(d));
            let title = w.title.as_ref().and_then(|v| v.first()).cloned();
            let authors = w.author.as_ref().map(|a| {
                a.iter()
                    .filter_map(|au| {
                        if let (Some(g), Some(f)) = (&au.given, &au.family) {
                            Some(format!("{} {}", g, f))
                        } else {
                            au.family.clone().or(au.name.clone())
                        }
                    })
                    .collect()
            });
            let venue = w.container_title.as_ref().and_then(|v| v.first()).cloned();
            let year = w
                .published_date()
                .and_then(|d| d.split('-').next().map(String::from))
                .and_then(|y| y.parse::<i32>().ok());
            candidates.push(MetadataCandidate {
                source: "CrossRef".into(),
                title,
                authors,
                year,
                venue,
                doi,
                arxiv_id: arxiv,
                abstract_text: w.abstract_text.clone(),
            });
        }
    }

    // Convert DBLP results
    if let Ok(hits) = dblp_results {
        for h in hits {
            let authors = if h.authors.is_empty() {
                None
            } else {
                Some(h.authors)
            };
            let year = h.year.and_then(|y| y.parse::<i32>().ok());
            let arxiv = h.doi.as_ref().and_then(|d| extract_arxiv_from_doi(d));
            candidates.push(MetadataCandidate {
                source: "DBLP".into(),
                title: h.title,
                authors,
                year,
                venue: h.venue,
                doi: h.doi,
                arxiv_id: arxiv,
                abstract_text: None,
            });
        }
    }

    candidates
}

fn s2_candidate(p: semantic_scholar::S2Paper) -> MetadataCandidate {
    let (doi, arxiv_id) = extract_s2_external_ids(&p);
    MetadataCandidate {
        source: "Semantic Scholar".into(),
        title: p.title,
        authors: p
            .authors
            .map(|authors| authors.into_iter().filter_map(|a| a.name).collect()),
        year: p.year,
        venue: p.venue.filter(|v| !v.is_empty()),
        doi,
        arxiv_id,
        abstract_text: p.abstract_text,
    }
}

/// Extract DOI and arXiv ID from S2 external IDs JSON value.
fn extract_s2_external_ids(paper: &semantic_scholar::S2Paper) -> (Option<String>, Option<String>) {
    let ext = match &paper.external_ids {
        Some(v) => v,
        None => return (None, None),
    };
    let doi = ext.get("DOI").and_then(|v| v.as_str()).map(String::from);
    let arxiv = ext.get("ArXiv").and_then(|v| v.as_str()).map(String::from);
    (doi, arxiv)
}

/// Extract arXiv ID from an arXiv-style DOI (e.g. "10.48550/arXiv.2509.05952").
fn extract_arxiv_from_doi(doi: &str) -> Option<String> {
    use regex::Regex;
    use std::sync::LazyLock;
    static RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)10\.48550/arXiv\.(\d{4}\.\d{4,5}(?:v\d+)?)").unwrap());
    RE.captures(doi)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

/// Fuzzy title comparison: normalize and check containment / high overlap.
pub(crate) fn titles_match(query: &str, candidate: &str) -> bool {
    let norm = |s: &str| {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric() || c.is_whitespace())
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    let q = norm(query);
    let c = norm(candidate);
    if q.is_empty() || c.is_empty() {
        return false;
    }
    q == c || c.contains(&q) || q.contains(&c)
}

#[cfg(test)]
mod enrichment_contract_tests {
    use super::*;

    #[test]
    fn test_query_projection_and_first_provider_fields_win() {
        let params = MetadataSearchParams {
            title: Some(" converter ".into()),
            author: Some(" Ada ".into()),
            year: Some("2024".into()),
            journal: Some(" Journal ".into()),
            doi: Some("10.1/test".into()),
            ..Default::default()
        };
        assert_eq!(params.search_text(), "converter Ada");
        assert!(titles_match(
            "Converter: an Approach",
            "converter an approach"
        ));
        assert!(!titles_match("!", "?"));
        assert!(!titles_match("converter", "antenna"));
        assert_eq!(params.to_oa_filter().as_deref(),Some("publication_year:2024,primary_location.source.display_name.search:Journal,doi:https://doi.org/10.1/test"));
        assert!(!params.is_empty());
        assert!(MetadataSearchParams {
            title: Some(" \t".into()),
            ..Default::default()
        }
        .is_empty());
        let mut result = EnrichmentResult {
            journal: Some("First venue".into()),
            ..Default::default()
        };
        let cr:crossref::CrossRefWork=serde_json::from_value(serde_json::json!({"type":"journal-article","container-title":["CrossRef"],"volume":"10","DOI":"10.1/test","published":{"date-parts":[[2024,2]]},"abstract":"abstract"})).unwrap();
        merge_crossref(&mut result, &cr);
        assert_eq!(result.journal.as_deref(), Some("First venue"));
        assert_eq!(result.volume.as_deref(), Some("10"));
        assert_eq!(result.published_date.as_deref(), Some("2024-02-01"));
        assert_eq!(result.entry_type.as_deref(), Some("article"));
        let s2:semantic_scholar::S2Paper=serde_json::from_value(serde_json::json!({"journal":{"name":"S2","volume":"999","pages":"9-11"},"abstract":"different","openAccessPdf":{"url":"https://example.invalid/pdf"},"s2FieldsOfStudy":[{"category":"Engineering"}]})).unwrap();
        merge_semantic_scholar(&mut result, &s2);
        assert_eq!(result.volume.as_deref(), Some("10"));
        assert_eq!(result.pages, None); // S2 journal branch only runs if no journal was found.
        assert_eq!(result.abstract_text.as_deref(), Some("abstract"));
        assert_eq!(
            result.pdf_url.as_deref(),
            Some("https://example.invalid/pdf")
        );
        assert_eq!(result.fields_of_study.unwrap(), ["Engineering"]);
    }
}
