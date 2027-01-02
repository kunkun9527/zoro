// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use super::{
    crossref, dblp, extract_arxiv_from_doi, fill_missing, merge_crossref, merge_openalex,
    merge_semantic_scholar, openalex, semantic_scholar, unpaywall, EnrichmentResult, MetadataError,
};
use serde::Deserialize;

/// Identifier discovery and first-provider-wins metadata are distinct: an
/// input identifier is usable for lookups even when no service returns it.
struct Enrichment {
    result: EnrichmentResult,
    doi: Option<String>,
    arxiv: Option<String>,
}
impl Enrichment {
    fn new(doi: Option<&str>, arxiv: Option<&str>) -> Self {
        let mut state = Self {
            result: EnrichmentResult::default(),
            doi: doi.map(str::to_owned),
            arxiv: arxiv.map(str::to_owned),
        };
        if let Some(id) = arxiv.map(str::trim).filter(|id| !id.is_empty()) {
            state.result.pdf_url = Some(format!("https://arxiv.org/pdf/{id}"));
        }
        state
    }
    fn unresolved(&self) -> bool {
        self.doi.is_none() && self.arxiv.is_none()
    }
    fn discover_arxiv(&mut self, id: &str) {
        self.arxiv = Some(id.to_owned());
        fill_missing(&mut self.result.pdf_url, || {
            Some(format!("https://arxiv.org/pdf/{id}"))
        });
    }
    fn discover_doi(&mut self, doi: &str) {
        self.doi = Some(doi.to_owned());
        self.result.doi = Some(doi.to_owned());
    }
    fn discover_reference_doi(&mut self, doi: &str) {
        if let Some(arxiv) = extract_arxiv_from_doi(doi) {
            self.discover_arxiv(&arxiv);
        }
        self.discover_doi(doi);
    }

    async fn discover_by_title(&mut self, client: &reqwest::Client, title: &str) {
        self.discover_openalex(client, title).await;
        if self.unresolved() {
            self.discover_dblp(client, title).await;
        }
        if self.unresolved() {
            self.discover_s2(client, title).await;
        }
        if self.unresolved() {
            self.discover_crossref(client, title).await;
        }
    }
    async fn discover_openalex(&mut self, client: &reqwest::Client, title: &str) {
        match openalex::search_by_title(client, title).await {
            Ok(Some(work)) => {
                if let Some(doi) = work.extracted_doi() {
                    self.discover_reference_doi(&doi);
                }
                merge_openalex(&mut self.result, &work);
                tracing::debug!("OpenAlex title search found match for: {title}");
            }
            Ok(None) => tracing::debug!("No OpenAlex title match for: {title}"),
            Err(error) => tracing::debug!("OpenAlex title search failed for \"{title}\": {error}"),
        }
    }
    async fn discover_dblp(&mut self, client: &reqwest::Client, title: &str) {
        match dblp::search_by_query(client, title, 1).await {
            Ok(hits) => {
                if let Some(hit) = hits.into_iter().next() {
                    if let Some(doi) = &hit.doi {
                        self.discover_reference_doi(doi);
                    }
                    fill_missing(&mut self.result.published_date, || {
                        hit.year.as_ref().map(|year| format!("{year}-01-01"))
                    });
                    fill_missing(&mut self.result.journal, || hit.venue.clone());
                    if self.result.authors.is_none() && !hit.authors.is_empty() {
                        self.result.authors =
                            Some(hit.authors.into_iter().map(|name| (name, None)).collect());
                    }
                    tracing::debug!("DBLP title search found match for: {title}");
                }
            }
            Err(error) => tracing::debug!("DBLP title search failed for \"{title}\": {error}"),
        }
    }
    async fn discover_s2(&mut self, client: &reqwest::Client, title: &str) {
        match semantic_scholar::search_by_title(client, title).await {
            Ok(Some(paper)) => {
                let (doi, arxiv) = super::extract_s2_external_ids(&paper);
                if let Some(doi) = doi {
                    self.discover_doi(&doi);
                }
                if let Some(arxiv) = arxiv {
                    self.discover_arxiv(&arxiv);
                }
                merge_semantic_scholar(&mut self.result, &paper);
                tracing::debug!("S2 title search found match for: {title}");
            }
            Ok(None) => tracing::debug!("No S2 title match for: {title}"),
            Err(error) => tracing::debug!("S2 title search failed for \"{title}\": {error}"),
        }
    }
    async fn discover_crossref(&mut self, client: &reqwest::Client, title: &str) {
        let response = client
            .get("https://api.crossref.org/works")
            .query(&[
                ("query.bibliographic", title),
                ("rows", "1"),
                ("sort", "relevance"),
                ("order", "desc"),
            ])
            .header(
                "User-Agent",
                "Zoro/0.1 (https://github.com/ruihanglix/zoro; mailto:zoro@gmail.com)",
            )
            .send()
            .await;
        match response {
            Ok(r) if r.status().is_success() => {
                #[derive(Deserialize)]
                struct Resp {
                    message: Option<CrMsg>,
                }
                #[derive(Deserialize)]
                struct CrMsg {
                    items: Option<Vec<crossref::CrossRefWork>>,
                }
                if let Some(work) = r
                    .json::<Resp>()
                    .await
                    .ok()
                    .and_then(|b| b.message)
                    .and_then(|m| m.items)
                    .and_then(|v| v.into_iter().next())
                {
                    if let Some(doi) = &work.doi {
                        self.discover_reference_doi(doi);
                        merge_crossref(&mut self.result, &work);
                        tracing::debug!("CrossRef bibliographic search found match for: {title}");
                    }
                }
            }
            _ => tracing::debug!("CrossRef bibliographic search failed for: {title}"),
        }
    }

    async fn lookup_s2(&mut self, client: &reqwest::Client) {
        // DOI queries enrich fields; only the arXiv fallback may discover a DOI.
        if let Some(doi) = self.doi.as_deref() {
            match semantic_scholar::fetch_semantic_scholar(client, &format!("DOI:{doi}")).await {
                Ok(paper) => merge_semantic_scholar(&mut self.result, &paper),
                Err(error) => tracing::debug!("Semantic Scholar lookup (DOI) failed: {error}"),
            }
        } else if let Some(arxiv) = self.arxiv.as_deref() {
            match semantic_scholar::fetch_semantic_scholar(client, &format!("ArXiv:{arxiv}")).await
            {
                Ok(paper) => {
                    if let (Some(doi), _) = super::extract_s2_external_ids(&paper) {
                        self.discover_doi(&doi);
                    }
                    merge_semantic_scholar(&mut self.result, &paper);
                }
                Err(error) => {
                    tracing::debug!("Semantic Scholar lookup failed for {arxiv}: {error}")
                }
            }
        }
    }
    async fn lookup_doi(&mut self, client: &reqwest::Client) {
        let Some(doi) = self.doi.as_deref() else {
            return;
        };
        match crossref::fetch_crossref_metadata(client, doi).await {
            Ok(work) => merge_crossref(&mut self.result, &work),
            Err(error) => {
                tracing::debug!("CrossRef lookup failed for {doi}: {error}");
                match openalex::fetch_openalex(client, doi).await {
                    Ok(work) => merge_openalex(&mut self.result, &work),
                    Err(error) => tracing::debug!("OpenAlex lookup failed for {doi}: {error}"),
                }
            }
        }
    }
    async fn lookup_pdf(&mut self, client: &reqwest::Client) {
        let Some(doi) = self.doi.as_deref() else {
            return;
        };
        if self.result.pdf_url.is_none() {
            match unpaywall::fetch_unpaywall(client, doi).await {
                Ok(response) => self.result.pdf_url = response.pdf_url().map(str::to_owned),
                Err(error) => tracing::debug!("Unpaywall lookup failed: {error}"),
            }
        }
        if self.result.pdf_url.is_none() {
            match openalex::fetch_openalex(client, doi).await {
                Ok(work) => self.result.pdf_url = work.oa_pdf_url().map(str::to_owned),
                Err(error) => tracing::debug!("OpenAlex OA PDF lookup failed: {error}"),
            }
        }
    }
    fn finish(mut self) -> EnrichmentResult {
        fill_missing(&mut self.result.arxiv_id, || self.arxiv);
        self.result
    }
}

/// Like enrich_paper, with optional title-based identifier discovery. The
/// provider pipeline remains ordered and optional failures are local.
pub async fn enrich_paper_with_title(
    client: &reqwest::Client,
    doi: Option<&str>,
    arxiv_id: Option<&str>,
    title: Option<&str>,
) -> Result<EnrichmentResult, MetadataError> {
    let mut state = Enrichment::new(doi, arxiv_id);
    if state.unresolved() {
        if let Some(title) = title.map(str::trim).filter(|t| !t.is_empty()) {
            state.discover_by_title(client, title).await;
        }
    }
    state.lookup_s2(client).await;
    state.lookup_doi(client).await;
    state.lookup_pdf(client).await;
    Ok(state.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_identifier_discovery_preserves_first_pdf_and_supplied_identity() {
        let mut state = Enrichment::new(None, Some(" 2401.12345 "));
        assert!(!state.unresolved());
        assert_eq!(
            state.result.pdf_url.as_deref(),
            Some("https://arxiv.org/pdf/2401.12345")
        );
        state.discover_doi("10.1/test");
        state.discover_arxiv("2401.67890");
        let result = state.finish();
        assert_eq!(result.doi.as_deref(), Some("10.1/test"));
        assert_eq!(result.arxiv_id.as_deref(), Some("2401.67890"));
        assert_eq!(
            result.pdf_url.as_deref(),
            Some("https://arxiv.org/pdf/2401.12345")
        );
    }
}
