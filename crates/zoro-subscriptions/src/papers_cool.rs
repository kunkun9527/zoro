// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::error::SubscriptionError;
use scraper::{ElementRef, Html, Selector};
use serde::{Deserialize, Serialize};
use tracing::info;

const BASE_URL: &str = "https://papers.cool";
const USER_AGENT: &str = concat!("Zoro/", env!("CARGO_PKG_VERSION"));

// ── Public types ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PapersCoolPaper {
    pub external_id: String,
    pub title: String,
    pub authors: Vec<String>,
    pub abstract_text: Option<String>,
    pub categories: Vec<PapersCoolCategory>,
    pub published_date: Option<String>,
    pub pdf_url: Option<String>,
    pub abs_url: Option<String>,
    pub papers_cool_url: String,
    pub pdf_opens: i32,
    pub kimi_opens: i32,
    pub keywords: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PapersCoolCategory {
    pub code: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PapersCoolPage {
    pub title: String,
    pub total: i32,
    pub papers: Vec<PapersCoolPaper>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PapersCoolIndex {
    pub arxiv_groups: Vec<ArxivGroup>,
    pub venues: Vec<VenueConference>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArxivGroup {
    pub name: String,
    pub categories: Vec<ArxivCategory>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArxivCategory {
    pub code: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VenueConference {
    pub name: String,
    pub editions: Vec<VenueEdition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VenueEdition {
    pub key: String,
    pub year: String,
    pub groups: Vec<VenueGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VenueGroup {
    pub name: String,
    pub query: String,
}

// ── Client ──────────────────────────────────────────────────────────────────

pub struct PapersCool {
    client: reqwest::Client,
}

impl PapersCool {
    pub fn new(client: reqwest::Client) -> Self {
        Self { client }
    }

    pub async fn fetch_index(&self) -> Result<PapersCoolIndex, SubscriptionError> {
        info!("Fetching papers.cool index");
        let html = self.fetch_html(BASE_URL).await?;
        parse_index(&html)
    }

    pub async fn browse_arxiv(
        &self,
        category: &str,
        date: Option<&str>,
    ) -> Result<PapersCoolPage, SubscriptionError> {
        let mut url = format!("{}/arxiv/{}?show=200", BASE_URL, category);
        if let Some(d) = date {
            url = format!("{}/arxiv/{}?date={}&show=200", BASE_URL, category, d);
        }
        info!("Browsing papers.cool arXiv: {}", url);
        let html = self.fetch_html(&url).await?;
        parse_papers_page(&html)
    }

    pub async fn browse_venue(
        &self,
        venue_key: &str,
        group: Option<&str>,
    ) -> Result<PapersCoolPage, SubscriptionError> {
        let mut url = format!("{}/venue/{}", BASE_URL, venue_key);
        if let Some(g) = group {
            url = format!("{}?group={}", url, urlencoding::encode(g));
        }
        info!("Browsing papers.cool venue: {}", url);
        let html = self.fetch_html(&url).await?;
        parse_papers_page(&html)
    }

    pub async fn search(&self, query: &str) -> Result<PapersCoolPage, SubscriptionError> {
        let url = format!(
            "{}/arxiv/search?query={}&branch=arxiv",
            BASE_URL,
            urlencoding::encode(query)
        );
        info!("Searching papers.cool: {}", url);
        let html = self.fetch_html(&url).await?;
        parse_papers_page(&html)
    }

    async fn fetch_html(&self, url: &str) -> Result<String, SubscriptionError> {
        let response = self
            .client
            .get(url)
            .header("User-Agent", USER_AGENT)
            .send()
            .await?;
        let text = response.text().await?;
        Ok(text)
    }
}

impl Default for PapersCool {
    fn default() -> Self {
        Self::new(reqwest::Client::new())
    }
}

// ── HTML parsing — paper list pages ─────────────────────────────────────────

fn parse_papers_page(html: &str) -> Result<PapersCoolPage, SubscriptionError> {
    let document = Html::parse_document(html);

    let title = document
        .select(&sel("h1"))
        .next()
        .map(|el| el.text().collect::<String>().trim().to_string())
        .unwrap_or_default();

    let total = parse_total(&document);

    let selectors = PaperSelectors::new();
    let papers = document
        .select(&selectors.paper)
        .filter_map(|el| selectors.parse(el))
        .collect();
    Ok(PapersCoolPage {
        title,
        total,
        papers,
    })
}

// Compile constant selectors once per page, never for every result card.
struct PaperSelectors {
    paper: Selector,
    title: Selector,
    pdf: Selector,
    kimi: Selector,
    authors: Selector,
    author: Selector,
    summary: Selector,
    subjects: Selector,
    subject: Selector,
    date: Selector,
    date_data: Selector,
    sup: Selector,
}
impl PaperSelectors {
    fn new() -> Self {
        Self {
            paper: sel("div.panel.paper"),
            title: sel("a.title-link"),
            pdf: sel("a.title-pdf"),
            kimi: sel("a.title-kimi"),
            authors: sel("p.authors"),
            author: sel("a.author"),
            summary: sel("p.summary"),
            subjects: sel("p.subjects"),
            subject: sel("a[class^='subject-']"),
            date: sel("p.date"),
            date_data: sel("span.date-data"),
            sup: sel("sup"),
        }
    }
    fn parse(&self, el: ElementRef<'_>) -> Option<PapersCoolPaper> {
        let external_id = el.value().id().filter(|s| !s.is_empty())?.to_string();
        let title = el.select(&self.title).next();
        let pdf = el.select(&self.pdf).next();
        let pdf_url = pdf.and_then(|v| v.value().attr("data")).map(str::to_owned);
        let abs_url = derive_abs_url(&external_id, &pdf_url);
        let papers_cool_url = format!(
            "{BASE_URL}{}",
            title
                .and_then(|t| t.value().attr("href"))
                .unwrap_or_default()
        );
        Some(PapersCoolPaper {
            external_id,
            title: title.map(element_text).unwrap_or_default(),
            authors: self.parse_authors(el),
            abstract_text: optional_text(el.select(&self.summary).next()),
            categories: self.parse_categories(el),
            published_date: optional_text(
                el.select(&self.date)
                    .next()
                    .and_then(|d| d.select(&self.date_data).next()),
            ),
            pdf_url,
            abs_url,
            papers_cool_url,
            pdf_opens: self.counter(pdf),
            kimi_opens: self.counter(el.select(&self.kimi).next()),
            keywords: el
                .value()
                .attr("keywords")
                .unwrap_or_default()
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect(),
        })
    }
    fn parse_authors(&self, el: ElementRef<'_>) -> Vec<String> {
        el.select(&self.authors)
            .next()
            .map(|a| {
                a.select(&self.author)
                    .map(element_text)
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default()
    }
    fn parse_categories(&self, el: ElementRef<'_>) -> Vec<PapersCoolCategory> {
        el.select(&self.subjects)
            .next()
            .map(|p| {
                p.select(&self.subject)
                    .filter_map(|a| {
                        let code =
                            extract_category_code(a.value().attr("href").unwrap_or_default())?;
                        Some(PapersCoolCategory {
                            code,
                            name: element_text(a),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
    fn counter(&self, el: Option<ElementRef<'_>>) -> i32 {
        el.and_then(|a| a.select(&self.sup).next())
            .map(element_text)
            .and_then(|s| s.parse().ok())
            .unwrap_or(0)
    }
}
fn element_text(el: ElementRef<'_>) -> String {
    el.text().collect::<String>().trim().to_owned()
}
fn optional_text(el: Option<ElementRef<'_>>) -> Option<String> {
    el.map(element_text).filter(|s| !s.is_empty())
}

// ── HTML parsing — home page index ──────────────────────────────────────────

fn parse_index(html: &str) -> Result<PapersCoolIndex, SubscriptionError> {
    let document = Html::parse_document(html);
    let mut index = IndexBuilder::default();
    for element in document.select(&sel("a")) {
        let href = element.value().attr("href").unwrap_or_default();
        let text = element_text(element);
        if !text.is_empty() {
            index.add_link(href, text);
        }
    }
    let result = index.finish();
    info!(
        "Parsed papers.cool index: {} arXiv groups, {} venues",
        result.arxiv_groups.len(),
        result.venues.len()
    );
    Ok(result)
}

#[derive(Default)]
struct IndexBuilder {
    arxiv_groups: Vec<ArxivGroup>,
    venues: Vec<VenueConference>,
    // A group link can appear before its edition or after a different venue.
    // Resolve them once all edition identities have been read.
    venue_groups: Vec<(String, VenueGroup)>,
}
impl IndexBuilder {
    fn add_link(&mut self, href: &str, text: String) {
        if let Some(code) = href
            .strip_prefix("/arxiv/")
            .filter(|c| !c.is_empty() && !href.contains("search") && !c.contains('?'))
        {
            self.add_arxiv_category(code, text);
        } else if let Some(path) = href.strip_prefix("/venue/").filter(|p| !p.is_empty()) {
            self.add_venue(path);
        }
    }
    fn add_arxiv_category(&mut self, code: &str, name: String) {
        let group_name = detect_arxiv_group(code);
        let group = ordered_group(
            &mut self.arxiv_groups,
            |g| g.name == group_name,
            || ArxivGroup {
                name: group_name.into(),
                categories: Vec::new(),
            },
        );
        if !group.categories.iter().any(|c| c.code == code) {
            group.categories.push(ArxivCategory {
                code: code.into(),
                name,
            });
        }
    }
    fn add_venue(&mut self, path: &str) {
        if let Some((key, query)) = path.split_once('?') {
            let query = query.strip_prefix("group=").unwrap_or(query);
            self.venue_groups.push((
                key.into(),
                VenueGroup {
                    name: urlencoding::decode(query).unwrap_or_default().to_string(),
                    query: query.into(),
                },
            ));
            return;
        }
        let conference = extract_venue_conference_name(path);
        let venue = ordered_group(
            &mut self.venues,
            |v| v.name == conference,
            || VenueConference {
                name: conference.into(),
                editions: Vec::new(),
            },
        );
        if !venue.editions.iter().any(|e| e.key == path) {
            venue.editions.push(VenueEdition {
                key: path.into(),
                year: extract_venue_year(path).into(),
                groups: Vec::new(),
            });
        }
    }
    fn finish(mut self) -> PapersCoolIndex {
        for (key, group) in self.venue_groups {
            if let Some(edition) = self
                .venues
                .iter_mut()
                .flat_map(|v| &mut v.editions)
                .find(|e| e.key == key)
            {
                if !edition.groups.iter().any(|g| g.query == group.query) {
                    edition.groups.push(group);
                }
            }
        }
        PapersCoolIndex {
            arxiv_groups: self.arxiv_groups,
            venues: self.venues,
        }
    }
}
fn ordered_group<T>(
    groups: &mut Vec<T>,
    matches: impl Fn(&T) -> bool,
    create: impl FnOnce() -> T,
) -> &mut T {
    let index = groups.iter().position(matches).unwrap_or_else(|| {
        groups.push(create());
        groups.len() - 1
    });
    &mut groups[index]
}

// ── Helpers ─────────────────────────────────────────────────────────────────

fn sel(selector: &str) -> Selector {
    Selector::parse(selector).expect("invalid CSS selector")
}

fn parse_total(document: &Html) -> i32 {
    let info_sel = sel("p.info");
    document
        .select(&info_sel)
        .next()
        .map(|el| {
            let text = el.text().collect::<String>();
            // Look for "Total: 189" pattern
            text.split("Total:")
                .nth(1)
                .and_then(|s| s.split_whitespace().next())
                .and_then(|s| s.parse::<i32>().ok())
                .unwrap_or(0)
        })
        .unwrap_or(0)
}

/// Extract category code from href like "/arxiv/cs.AI" → "cs.AI"
/// or "/venue/ICLR.2025?group=Oral" → None (not an arXiv category)
fn extract_category_code(href: &str) -> Option<String> {
    if href.starts_with("/arxiv/") {
        let code = href.trim_start_matches("/arxiv/");
        if !code.is_empty() && !code.contains('?') {
            return Some(code.to_string());
        }
    }
    if href.starts_with("/venue/") {
        let path = href.trim_start_matches("/venue/");
        if let Some(q) = path.find('?') {
            let group_part = &path[q + 1..];
            if group_part.starts_with("group=") {
                let name = path[..q].to_string();
                return Some(name);
            }
        }
        return Some(path.to_string());
    }
    None
}

/// Determine the major arXiv group from a category code.
fn detect_arxiv_group(code: &str) -> &str {
    let prefix = code.split('.').next().unwrap_or(code);
    match prefix {
        "astro-ph" => "Astrophysics",
        "cond-mat" => "Condensed Matter",
        "gr-qc" => "General Relativity and Quantum Cosmology",
        "hep-ex" | "hep-lat" | "hep-ph" | "hep-th" => "High Energy Physics",
        "math-ph" => "Mathematical Physics",
        "nlin" => "Nonlinear Sciences",
        "nucl-ex" | "nucl-th" => "Nuclear Physics",
        "physics" => "Physics",
        "quant-ph" => "Quantum Physics",
        "math" => "Mathematics",
        "cs" => "Computer Science",
        "q-bio" => "Quantitative Biology",
        "q-fin" => "Quantitative Finance",
        "stat" => "Statistics",
        "eess" => "Electrical Engineering and Systems Science",
        "econ" => "Economics",
        _ => "Other",
    }
}

/// Derive the abstract/forum URL from external_id.
fn derive_abs_url(external_id: &str, pdf_url: &Option<String>) -> Option<String> {
    if external_id.contains("@OpenReview") {
        let review_id = external_id.split('@').next().unwrap_or_default();
        Some(format!("https://openreview.net/forum?id={}", review_id))
    } else if external_id.chars().any(|c| c.is_ascii_digit()) {
        Some(format!("https://arxiv.org/abs/{}", external_id))
    } else {
        pdf_url.as_ref().map(|u| u.replace("/pdf", "/abs"))
    }
}

/// Extract conference name from venue key like "AAAI.2025" → "AAAI"
fn extract_venue_conference_name(key: &str) -> &str {
    key.rsplit_once('.').map_or(key, |(name, _)| name)
}

/// Extract year from venue key like "AAAI.2025" → "2025"
fn extract_venue_year(key: &str) -> &str {
    key.rsplit_once('.').map_or("", |(_, year)| year)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_arxiv_group() {
        assert_eq!(detect_arxiv_group("cs.AI"), "Computer Science");
        assert_eq!(detect_arxiv_group("math.AG"), "Mathematics");
        assert_eq!(detect_arxiv_group("hep-th"), "High Energy Physics");
        assert_eq!(detect_arxiv_group("quant-ph"), "Quantum Physics");
    }

    #[test]
    fn test_extract_venue_parts() {
        assert_eq!(extract_venue_conference_name("AAAI.2025"), "AAAI");
        assert_eq!(extract_venue_year("AAAI.2025"), "2025");
        assert_eq!(extract_venue_conference_name("ICLR.2025"), "ICLR");
    }

    #[test]
    fn test_derive_abs_url() {
        assert_eq!(
            derive_abs_url("2603.09957", &None),
            Some("https://arxiv.org/abs/2603.09957".to_string())
        );
        assert_eq!(
            derive_abs_url("GMwRl2e9Y1@OpenReview", &None),
            Some("https://openreview.net/forum?id=GMwRl2e9Y1".to_string())
        );
    }

    #[test]
    fn test_paper_cards_keep_valid_metadata_and_skip_only_missing_identity() {
        let page = parse_papers_page(r#"
          <h1>Circuits &amp; AI</h1><p class="info">Today Total: 2 results</p>
          <div class="panel paper" id="2601.12345" keywords="power, , AI">
            <a class="title-link" href="/arxiv/2601.12345">Converter <b>design</b></a>
            <a class="title-pdf" data="https://arxiv.org/pdf/2601.12345"><sup>12</sup></a>
            <a class="title-kimi"><sup>n/a</sup></a>
            <p class="authors"><a class="author">A. Researcher</a><a class="author"> </a><a class="author">李</a></p>
            <p class="summary"> Useful &amp; valid </p>
            <p class="subjects"><a class="subject-main" href="/arxiv/cs.AI">AI</a><a class="subject-other" href="/bad">Other</a></p>
            <p class="date"><span class="date-data">2027-01-01</span></p>
          </div>
          <div class="panel paper">damaged card</div>
          <div class="panel paper" id="abc@OpenReview"><a class="title-link" href="/venue/abc">Review</a></div>
        "#).unwrap();
        assert_eq!(page.title, "Circuits & AI");
        assert_eq!(page.total, 2);
        assert_eq!(page.papers.len(), 2);
        let first = &page.papers[0];
        assert_eq!(first.external_id, "2601.12345");
        assert_eq!(first.title, "Converter design");
        assert_eq!(first.authors, ["A. Researcher", "李"]);
        assert_eq!(first.abstract_text.as_deref(), Some("Useful & valid"));
        assert_eq!(first.categories.len(), 1);
        assert_eq!(first.categories[0].code, "cs.AI");
        assert_eq!(first.published_date.as_deref(), Some("2027-01-01"));
        assert_eq!(
            first.pdf_url.as_deref(),
            Some("https://arxiv.org/pdf/2601.12345")
        );
        assert_eq!(
            first.abs_url.as_deref(),
            Some("https://arxiv.org/abs/2601.12345")
        );
        assert_eq!(
            first.papers_cool_url,
            "https://papers.cool/arxiv/2601.12345"
        );
        assert_eq!((first.pdf_opens, first.kimi_opens), (12, 0));
        assert_eq!(first.keywords, ["power", "AI"]);
        let second = &page.papers[1];
        assert_eq!(
            second.abs_url.as_deref(),
            Some("https://openreview.net/forum?id=abc")
        );
        assert!(second.authors.is_empty());
        assert!(second.pdf_url.is_none());
    }

    #[test]
    fn test_index_merges_interleaved_categories_and_deferred_venue_links() {
        let index = parse_index(
            r#"
          <a href="/arxiv/cs.AI">AI</a><a href="/arxiv/math.AG">Algebra</a>
          <a href="/arxiv/cs.AI">duplicate</a><a href="/arxiv/cs.CL">Language</a>
          <a href="/arxiv/search?query=x">Search</a>
          <a href="/venue/AAAI.2025?group=Computer%20Vision">Vision</a>
          <a href="/venue/ICLR.2025">ICLR 2025</a><a href="/venue/AAAI.2025">AAAI 2025</a>
          <a href="/venue/ICLR.2026">ICLR 2026</a>
          <a href="/venue/AAAI.2025?group=Computer%20Vision">Vision duplicate</a>
          <a href="/venue/AAAI.2025?group=Oral">Oral</a>
          <a href="/venue/Unlisted.2027?group=Unknown">No edition</a>
        "#,
        )
        .unwrap();
        assert_eq!(index.arxiv_groups.len(), 2);
        assert_eq!(index.arxiv_groups[0].name, "Computer Science");
        assert_eq!(
            index.arxiv_groups[0]
                .categories
                .iter()
                .map(|c| (&*c.code, &*c.name))
                .collect::<Vec<_>>(),
            [("cs.AI", "AI"), ("cs.CL", "Language")]
        );
        assert_eq!(
            index
                .venues
                .iter()
                .map(|v| v.name.as_str())
                .collect::<Vec<_>>(),
            ["ICLR", "AAAI"]
        );
        assert_eq!(index.venues[0].editions.len(), 2);
        let groups = &index.venues[1].editions[0].groups;
        assert_eq!(
            groups
                .iter()
                .map(|g| (&*g.name, &*g.query))
                .collect::<Vec<_>>(),
            [("Computer Vision", "Computer%20Vision"), ("Oral", "Oral")]
        );
    }

    #[tokio::test]
    #[ignore]
    async fn test_browse_arxiv() {
        let client = PapersCool::new(reqwest::Client::new());
        let page = client.browse_arxiv("cs.AI", None).await.unwrap();
        assert!(!page.papers.is_empty());
        assert!(!page.title.is_empty());
        let p = &page.papers[0];
        assert!(!p.external_id.is_empty());
        assert!(!p.title.is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn test_browse_venue() {
        let client = PapersCool::new(reqwest::Client::new());
        let page = client.browse_venue("ICLR.2025", None).await.unwrap();
        assert!(!page.papers.is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn test_search() {
        let client = PapersCool::new(reqwest::Client::new());
        let page = client.search("attention mechanism").await.unwrap();
        assert!(!page.papers.is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn test_fetch_index() {
        let client = PapersCool::new(reqwest::Client::new());
        let index = client.fetch_index().await.unwrap();
        assert!(!index.arxiv_groups.is_empty());
        assert!(!index.venues.is_empty());
        let cs = index
            .arxiv_groups
            .iter()
            .find(|g| g.name == "Computer Science");
        assert!(cs.is_some());
        assert!(cs.unwrap().categories.iter().any(|c| c.code == "cs.AI"));
    }
}
