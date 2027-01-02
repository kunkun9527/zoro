// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RegionKind {
    Figure,
    Equation,
    Table,
    Excerpt,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SourceType {
    OriginalData,
    ModelInference,
    UserNote,
}

/// Coordinates are [left,top,right,bottom] on the ORIGINAL PDF page at
/// rotation 0, normalized to [0,1]. Page numbering is one-based.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct Anchor {
    pub paper_id: String,
    pub attachment_id: String,
    pub source_hash: String,
    pub page: u32,
    pub bbox: Option<[f64; 4]>,
    pub kind: RegionKind,
    pub label: String,
    pub text_anchor: Option<String>,
    pub source_type: SourceType,
}
impl Anchor {
    pub fn valid(&self) -> bool {
        !self.paper_id.is_empty()
            && !self.attachment_id.is_empty()
            && self.page > 0
            && self.source_hash.len() == 64
            && self.source_hash.bytes().all(|b| b.is_ascii_hexdigit())
            && self.bbox.is_none_or(valid_bbox)
    }
}
pub fn valid_bbox(b: [f64; 4]) -> bool {
    b.iter().all(|v| v.is_finite() && (0.0..=1.0).contains(v)) && b[0] < b[2] && b[1] < b[3]
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct SavedAnchor {
    pub id: String,
    pub anchor: Anchor,
    pub pinned: bool,
    pub note_id: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct ComparisonRow {
    pub metric: String,
    pub value: Option<String>,
    pub unit: Option<String>,
    /// Missing conditions are deliberately nullable; do not invent defaults.
    #[serde(default)]
    pub conditions: BTreeMap<String, Option<String>>,
    pub evidence: Anchor,
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct Comparison {
    pub id: String,
    pub title: String,
    pub rows: Vec<ComparisonRow>,
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_bbox_finite_ordered_normalized() {
        assert!(valid_bbox([0.1, 0.2, 0.5, 1.0]));
        assert!(!valid_bbox([0.5, 0.0, 0.1, 1.0]));
        assert!(!valid_bbox([0.0, 0.0, f64::NAN, 1.0]));
        assert!(!valid_bbox([0.0, 0.0, 1.1, 1.0]));
    }
}
