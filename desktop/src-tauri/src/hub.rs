// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Hugging Face model discovery for the model square. The app only lists what
//! the Hub reports; ownership/format decisions stay here so the UI never
//! guesses "this looks like GGUF" from a name alone.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HubItem {
    pub id: String,
    pub downloads: u64,
    pub likes: u64,
    pub last_modified: Option<String>,
    pub pipeline_tag: Option<String>,
    pub library: Option<String>,
    pub tags: Vec<String>,
    pub format: String,
    pub gated: bool,
    pub bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubPage {
    pub items: Vec<HubItem>,
    pub page: u32,
    pub has_more: bool,
    pub source: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubFile {
    pub name: String,
    pub bytes: u64,
    pub lfs: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubVariant {
    pub id: String,
    pub label: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubRepo {
    pub id: String,
    pub format: String,
    pub size: u64,
    pub files: Vec<HubFile>,
    pub variants: Vec<HubVariant>,
    pub requires_variant: bool,
    pub gated: bool,
    pub tags: Vec<String>,
    pub library: Option<String>,
    pub suggested_engines: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawSibling {
    #[serde(default)]
    rfilename: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    lfs: Option<RawLfs>,
}

#[derive(Debug, Deserialize)]
struct RawLfs {
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Deserialize)]
struct RawModel {
    #[serde(default)]
    id: String,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    likes: u64,
    #[serde(default, rename = "lastModified")]
    last_modified: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    pipeline_tag: Option<String>,
    #[serde(default)]
    library_name: Option<String>,
    #[serde(default)]
    gated: Value,
    #[serde(default)]
    private: bool,
    #[serde(default)]
    siblings: Vec<RawSibling>,
}

pub async fn search(
    state: &Arc<AppState>,
    query: &str,
    sort: &str,
    format: &str,
    page: u32,
    source: &str,
) -> HubPage {
    let source_label = match source {
        "hfMirror" => "HF-Mirror".to_string(),
        _ => "Hugging Face".to_string(),
    };
    let base = match source {
        "hfMirror" => "https://hf-mirror.com".to_string(),
        _ => state.settings.read().value.hf_base().to_string(),
    };
    let sort_key = match sort {
        "likes" => "likes",
        "modified" => "lastModified",
        _ => "downloads",
    };
    let mut request = state
        .http
        .get(format!("{base}/api/models"))
        .query(&[
            ("search", query.trim().to_string()),
            ("sort", sort_key.to_string()),
            ("direction", "-1".to_string()),
            ("limit", "20".to_string()),
            ("skip", (page * 20).to_string()),
            ("full", "true".to_string()),
        ]);
    if format == "gguf" || format == "mlx" {
        request = request.query(&[("filter", format.to_string())]);
    }
    let token = state.settings.read().value.hf_token.clone();
    if !token.is_empty() {
        request = request.header("Authorization", format!("Bearer {token}"));
    }
    let response = request
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            return HubPage {
                items: Vec::new(),
                page,
                has_more: false,
                source: source_label,
                error: Some(format!("搜索失败：{error}")),
            }
        }
    };
    if !response.status().is_success() {
        return HubPage {
            items: Vec::new(),
            page,
            has_more: false,
            source: source_label,
            error: Some(format!("搜索失败：HTTP {}", response.status().as_u16())),
        };
    }
    let raw: Vec<RawModel> = match response.json().await {
        Ok(rows) => rows,
        Err(error) => {
            return HubPage {
                items: Vec::new(),
                page,
                has_more: false,
                source: source_label,
                error: Some(format!("搜索响应无效：{error}")),
            }
        }
    };
    let items: Vec<HubItem> = raw
        .into_iter()
        .filter(|row| !row.private)
        .filter(|row| {
            let format = detect_format(&row.tags, row.library_name.as_deref(), &row.id);
            format != "unknown"
        })
        .map(|row| {
            let format = detect_format(&row.tags, row.library_name.as_deref(), &row.id);
            let bytes: u64 = row
                .siblings
                .iter()
                .map(|file| file.size.max(file.lfs.as_ref().map(|lfs| lfs.size).unwrap_or(0)))
                .sum();
            HubItem {
                id: row.id,
                downloads: row.downloads,
                likes: row.likes,
                last_modified: row.last_modified,
                pipeline_tag: row.pipeline_tag,
                library: row.library_name,
                tags: row.tags,
                format,
                gated: gated(&row.gated),
                bytes: (bytes > 0).then_some(bytes),
            }
        })
        .collect();
    let has_more = items.len() >= 20;
    HubPage {
        items,
        page,
        has_more,
        source: source_label,
        error: None,
    }
}

pub async fn repo(state: &Arc<AppState>, repo: &str) -> HubRepo {
    if !crate::paths::is_safe_repository(repo) {
        return HubRepo {
            id: repo.to_string(),
            format: "unknown".into(),
            size: 0,
            files: Vec::new(),
            variants: Vec::new(),
            requires_variant: false,
            gated: false,
            tags: Vec::new(),
            library: None,
            suggested_engines: Vec::new(),
            error: Some("仓库 id 必须是 owner/name".into()),
        };
    }
    let base = state.settings.read().value.hf_base().to_string();
    let mut request = state
        .http
        .get(format!("{base}/api/models/{repo}"))
        .query(&[("blobs", "true")]);
    let token = state.settings.read().value.hf_token.clone();
    if !token.is_empty() {
        request = request.header("Authorization", format!("Bearer {token}"));
    }
    let response = request
        .timeout(std::time::Duration::from_secs(40))
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            return empty_repo(repo, Some(format!("读取仓库失败：{error}")));
        }
    };
    if !response.status().is_success() {
        return empty_repo(
            repo,
            Some(format!("读取仓库失败：HTTP {}", response.status().as_u16())),
        );
    }
    let raw: RawModel = match response.json().await {
        Ok(row) => row,
        Err(error) => return empty_repo(repo, Some(format!("仓库响应无效：{error}"))),
    };
    let mut files: Vec<HubFile> = raw
        .siblings
        .iter()
        .filter(|file| !file.rfilename.is_empty())
        .map(|file| HubFile {
            name: file.rfilename.clone(),
            bytes: file.size.max(file.lfs.as_ref().map(|lfs| lfs.size).unwrap_or(0)),
            lfs: file.lfs.is_some(),
        })
        .collect();
    files.sort_by(|left, right| right.bytes.cmp(&left.bytes));
    let gguf_files: Vec<&HubFile> = files
        .iter()
        .filter(|file| {
            let lower = file.name.to_ascii_lowercase();
            lower.ends_with(".gguf") && !lower.contains("mmproj") && !lower.contains("projector")
        })
        .collect();
    let format = if !gguf_files.is_empty() {
        "gguf".to_string()
    } else {
        detect_format(&raw.tags, raw.library_name.as_deref(), repo)
    };
    let mut variants: Vec<HubVariant> = gguf_files
        .iter()
        .map(|file| {
            let label = file.name.rsplit('/').next().unwrap_or(&file.name).to_string();
            HubVariant {
                id: label.trim_end_matches(".gguf").to_string(),
                label,
                bytes: file.bytes,
            }
        })
        .collect();
    variants.sort_by(|left, right| left.label.cmp(&right.label));
    let size = files.iter().map(|file| file.bytes).sum();
    let suggested_engines = match format.as_str() {
        "gguf" => vec!["splash".into(), "mlx-serve".into()],
        "mlx" => vec!["omlx".into(), "mlx-serve".into()],
        _ => Vec::new(),
    };
    HubRepo {
        id: raw.id,
        format,
        size,
        files,
        requires_variant: variants.len() > 1,
        variants,
        gated: gated(&raw.gated),
        tags: raw.tags,
        library: raw.library_name,
        suggested_engines,
        error: None,
    }
}

fn empty_repo(id: &str, error: Option<String>) -> HubRepo {
    HubRepo {
        id: id.to_string(),
        format: "unknown".into(),
        size: 0,
        files: Vec::new(),
        variants: Vec::new(),
        requires_variant: false,
        gated: false,
        tags: Vec::new(),
        library: None,
        suggested_engines: Vec::new(),
        error,
    }
}

fn gated(value: &Value) -> bool {
    match value {
        Value::Bool(value) => *value,
        Value::String(value) => !value.is_empty() && value != "false",
        _ => false,
    }
}

fn detect_format(tags: &[String], library: Option<&str>, id: &str) -> String {
    let lower_tags: Vec<String> = tags.iter().map(|tag| tag.to_ascii_lowercase()).collect();
    let library = library.unwrap_or("").to_ascii_lowercase();
    if lower_tags.iter().any(|tag| tag == "gguf")
        || library == "gguf"
        || id.to_ascii_lowercase().contains("gguf")
    {
        return "gguf".into();
    }
    if lower_tags.iter().any(|tag| tag == "mlx")
        || library == "mlx"
        || id.to_ascii_lowercase().contains("-mlx")
    {
        return "mlx".into();
    }
    "unknown".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_detection_prefers_gguf_evidence() {
        assert_eq!(detect_format(&["gguf".into()], None, "owner/repo"), "gguf");
        assert_eq!(detect_format(&["mlx".into()], None, "owner/repo"), "mlx");
        assert_eq!(detect_format(&[], Some("mlx"), "owner/repo"), "mlx");
        assert_eq!(detect_format(&[], None, "owner/repo-GGUF"), "gguf");
        assert_eq!(detect_format(&[], None, "owner/repo"), "unknown");
    }

    #[test]
    fn gated_values_are_tolerant() {
        assert!(gated(&Value::Bool(true)));
        assert!(gated(&Value::String("auto".into())));
        assert!(!gated(&Value::String("false".into())));
        assert!(!gated(&Value::Null));
    }
}
