// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Persistent long-term memory for flashCat.
//!
//! Stores user facts, preferences, moments, relationships and goals in
//! `memories.json`, injects a stable, KV-prefix-cache-friendly memory block into
//! chat turns, exposes `memory.*` tools during conversations, and silently
//! distills memorable details after completed turns using the already-loaded
//! local model.

use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Datelike, Local, Weekday};
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::chat::{ChatMessage, ToolCall};
use crate::logs::now_seconds;
use crate::paths::Paths;
use crate::state::AppState;

pub const TOOL_SAVE: &str = "memory.save";
pub const TOOL_UPDATE: &str = "memory.update";
pub const TOOL_DELETE: &str = "memory.delete";
pub const TOOL_SEARCH: &str = "memory.search";

const MAX_MEMORIES: usize = 2000;
const MAX_CONTENT_CHARS: usize = 500;
const MAX_BODY_CHARS: usize = 4000;
const MAX_MEDIA_PER_ITEM: usize = 12;
const MAX_TAGS: usize = 8;
const MAX_TAG_CHARS: usize = 24;
const EXTRACT_DELAY: Duration = Duration::from_millis(1500);
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(45);

/// A file the agent kept while browsing: a photo, a sticker or a short video.
/// Paths are absolute so the asset protocol can render them in chat and on the
/// memory page; `source_url` keeps the attribution.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct MemoryMedia {
    pub id: String,
    /// `image`, `sticker` or `video`.
    pub kind: String,
    pub path: String,
    pub mime: String,
    pub source_url: String,
    pub alt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MemoryItem {
    pub id: String,
    pub content: String,
    pub category: String,
    pub tags: Vec<String>,
    pub pinned: bool,
    pub enabled: bool,
    pub source: String,
    pub source_thread_id: Option<String>,
    pub source_thread_title: Option<String>,
    /// The page a saved quote or media came from. Kept separately from the
    /// memory text so the memory page can attribute and reopen it.
    pub source_url: Option<String>,
    /// Longer original text (a quote from a page) behind the short `content`
    /// summary. Optional because ordinary extracted memories have no body.
    pub body: Option<String>,
    pub media: Vec<MemoryMedia>,
    pub created_at: f64,
    pub updated_at: f64,
    pub last_recalled_at: Option<f64>,
    pub recall_count: u64,
}

impl Default for MemoryItem {
    fn default() -> Self {
        let now = now_seconds();
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            content: String::new(),
            category: "other".into(),
            tags: Vec::new(),
            pinned: false,
            enabled: true,
            source: "manual".into(),
            source_thread_id: None,
            source_thread_title: None,
            source_url: None,
            body: None,
            media: Vec::new(),
            created_at: now,
            updated_at: now,
            last_recalled_at: None,
            recall_count: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemoryImportResult {
    pub added: usize,
    pub updated: usize,
    pub skipped: usize,
    pub total: usize,
}

#[derive(Debug, Clone)]
pub struct PromptSelection {
    pub items: Vec<MemoryItem>,
    pub omitted: usize,
}

#[derive(Debug, Clone, Default)]
pub struct MemoryPatch {
    pub content: Option<String>,
    pub category: Option<String>,
    pub tags: Option<Vec<String>>,
    pub pinned: Option<bool>,
    pub enabled: Option<bool>,
}

pub struct MemoryStore {
    items: Mutex<Vec<MemoryItem>>,
    path: PathBuf,
    extract_cancel: Mutex<Option<CancellationToken>>,
    last_extracted: Mutex<HashMap<String, String>>,
}

impl MemoryStore {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.memories_file();
        let mut items: Vec<MemoryItem> = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let now = now_seconds();
        items.retain(|item| !item.content.trim().is_empty());
        for item in &mut items {
            normalize_item(item, now);
        }
        items.truncate(MAX_MEMORIES);
        sort_storage(&mut items);
        Self {
            items: Mutex::new(items),
            path,
            extract_cancel: Mutex::new(None),
            last_extracted: Mutex::new(HashMap::new()),
        }
    }

    pub fn list(&self) -> Vec<MemoryItem> {
        let mut items = self.items.lock().clone();
        items.sort_by(|left, right| {
            right
                .pinned
                .cmp(&left.pinned)
                .then_with(|| cmp_f64_desc(left.created_at, right.created_at))
                .then_with(|| left.id.cmp(&right.id))
        });
        items
    }

    #[allow(clippy::too_many_arguments)]
    pub fn add_or_merge(
        &self,
        content: &str,
        category: Option<&str>,
        tags: Vec<String>,
        pinned: bool,
        source: &str,
        source_thread_id: Option<String>,
        source_thread_title: Option<String>,
    ) -> Result<(MemoryItem, bool), String> {
        let content = clean_content(content);
        if content.is_empty() {
            return Err("记忆内容不能为空".into());
        }
        let category = normalize_category(category.unwrap_or("other")).to_string();
        let tags = clean_tags(tags);
        let source = normalize_source(source).to_string();
        let now = now_seconds();

        let mut items = self.items.lock();
        if let Some(existing) = find_duplicate_mut(&mut items, &content, &category, now) {
            merge_tags(&mut existing.tags, &tags);
            if existing.category == "other" && category != "other" {
                existing.category = category;
            }
            if pinned {
                existing.pinned = true;
            }
            existing.enabled = true;
            existing.updated_at = now;
            if existing.source_thread_id.is_none() {
                existing.source_thread_id = source_thread_id;
            }
            if existing.source_thread_title.is_none() {
                existing.source_thread_title = source_thread_title;
            }
            let updated = existing.clone();
            sort_storage(&mut items);
            let snapshot = items.clone();
            drop(items);
            write_json(&self.path, &snapshot)?;
            return Ok((updated, false));
        }

        let item = MemoryItem {
            id: uuid::Uuid::new_v4().to_string(),
            content,
            category,
            tags,
            pinned,
            enabled: true,
            source,
            source_thread_id,
            source_thread_title,
            source_url: None,
            body: None,
            media: Vec::new(),
            created_at: now,
            updated_at: now,
            last_recalled_at: None,
            recall_count: 0,
        };
        items.push(item.clone());
        trim_capacity(&mut items);
        sort_storage(&mut items);
        let snapshot = items.clone();
        drop(items);
        write_json(&self.path, &snapshot)?;
        Ok((item, true))
    }

    /// Save something the agent found on the web. Unlike auto-extracted
    /// memories this can carry a longer original quote and local media files.
    /// Saving the same summary twice merges tags/media instead of duplicating.
    #[allow(clippy::too_many_arguments)]
    pub fn add_learned(
        &self,
        content: &str,
        body: Option<&str>,
        category: Option<&str>,
        tags: Vec<String>,
        source: &str,
        source_url: Option<&str>,
        media: Vec<MemoryMedia>,
    ) -> Result<(MemoryItem, bool), String> {
        let mut content = clean_content(content);
        let media = normalize_media(media);
        if content.is_empty() {
            if media.is_empty() {
                return Err("没有可保存的文字或媒体。".into());
            }
            content = format!(
                "从网页保存的{}",
                if media.iter().all(|item| item.kind == "video") {
                    "视频"
                } else {
                    "图片"
                }
            );
        }
        let category = normalize_category(category.unwrap_or("other")).to_string();
        let tags = clean_tags(tags);
        let source = normalize_source(source).to_string();
        let source_url = source_url
            .map(str::trim)
            .filter(|url| !url.is_empty())
            .map(|url| truncate_chars(url, 500));
        let body = body.map(clean_body).filter(|body| !body.is_empty());
        let now = now_seconds();

        let mut items = self.items.lock();
        if let Some(existing) = find_duplicate_mut(&mut items, &content, &category, now) {
            merge_tags(&mut existing.tags, &tags);
            if existing.source_url.is_none() {
                existing.source_url = source_url;
            }
            if existing.body.is_none() {
                existing.body = body;
            }
            merge_media(&mut existing.media, media);
            existing.updated_at = now;
            let updated = existing.clone();
            sort_storage(&mut items);
            let snapshot = items.clone();
            drop(items);
            write_json(&self.path, &snapshot)?;
            return Ok((updated, false));
        }

        let item = MemoryItem {
            id: uuid::Uuid::new_v4().to_string(),
            content,
            category,
            tags,
            pinned: false,
            enabled: true,
            source,
            source_thread_id: None,
            source_thread_title: None,
            source_url,
            body,
            media,
            created_at: now,
            updated_at: now,
            last_recalled_at: None,
            recall_count: 0,
        };
        items.push(item.clone());
        trim_capacity(&mut items);
        sort_storage(&mut items);
        let snapshot = items.clone();
        drop(items);
        write_json(&self.path, &snapshot)?;
        Ok((item, true))
    }

    /// Find a media attachment by its full id or the 8-character short id.
    pub fn find_media(&self, id: &str) -> Option<(MemoryItem, MemoryMedia)> {
        let needle = id.trim().trim_start_matches('#').to_ascii_lowercase();
        if needle.is_empty() {
            return None;
        }
        let items = self.items.lock();
        items.iter().filter(|item| item.enabled).find_map(|item| {
            item.media
                .iter()
                .find(|media| {
                    let short: String = media.id.chars().take(8).collect();
                    media.id.eq_ignore_ascii_case(&needle) || short.eq_ignore_ascii_case(&needle)
                })
                .map(|media| (item.clone(), media.clone()))
        })
    }

    pub fn update(&self, id: &str, patch: MemoryPatch) -> Result<MemoryItem, String> {
        let mut items = self.items.lock();
        let index = resolve_index(&items, id)?;
        let item = &mut items[index];
        if let Some(content) = patch.content {
            let cleaned = clean_content(&content);
            if cleaned.is_empty() {
                return Err("记忆内容不能为空".into());
            }
            item.content = cleaned;
        }
        if let Some(category) = patch.category {
            item.category = normalize_category(&category).to_string();
        }
        if let Some(tags) = patch.tags {
            item.tags = clean_tags(tags);
        }
        if let Some(pinned) = patch.pinned {
            item.pinned = pinned;
        }
        if let Some(enabled) = patch.enabled {
            item.enabled = enabled;
        }
        item.updated_at = now_seconds();
        let updated = item.clone();
        sort_storage(&mut items);
        let snapshot = items.clone();
        drop(items);
        write_json(&self.path, &snapshot)?;
        Ok(updated)
    }

    pub fn delete(&self, id: &str) -> Result<MemoryItem, String> {
        let mut items = self.items.lock();
        let index = resolve_index(&items, id)?;
        let removed = items.remove(index);
        let snapshot = items.clone();
        drop(items);
        write_json(&self.path, &snapshot)?;
        remove_learned_files(&removed.media);
        Ok(removed)
    }

    pub fn clear(&self) -> Result<(), String> {
        let mut items = self.items.lock();
        let media = items
            .iter()
            .flat_map(|item| item.media.iter().cloned())
            .collect::<Vec<_>>();
        items.clear();
        drop(items);
        write_json(&self.path, &Vec::<MemoryItem>::new())?;
        remove_learned_files(&media);
        Ok(())
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<MemoryItem> {
        let items = self.items.lock();
        let limit = limit.clamp(1, 50);
        let query_tokens = tokenize(query);
        let needle = query.trim().to_lowercase();
        if query_tokens.is_empty() && needle.is_empty() {
            let mut recent: Vec<MemoryItem> = items.iter().cloned().collect();
            recent.sort_by(|left, right| {
                right
                    .pinned
                    .cmp(&left.pinned)
                    .then_with(|| cmp_f64_desc(left.updated_at, right.updated_at))
            });
            recent.truncate(limit);
            return recent;
        }
        let mut scored: Vec<(f64, MemoryItem)> = items
            .iter()
            .filter_map(|item| {
                let score = score_item(item, &query_tokens, &needle);
                (score > 0.0).then(|| (score, item.clone()))
            })
            .collect();
        scored.sort_by(|left, right| {
            cmp_f64_desc(left.0, right.0)
                .then_with(|| right.1.pinned.cmp(&left.1.pinned))
                .then_with(|| cmp_f64_desc(left.1.updated_at, right.1.updated_at))
        });
        scored
            .into_iter()
            .take(limit)
            .map(|(_, item)| item)
            .collect()
    }

    /// Select memories for the current turn's system prompt.
    ///
    /// When the total number of enabled memories fits within `max_items`, all
    /// of them are returned in a deterministic `pinned desc, created_at asc`
    /// order so the system prompt prefix remains byte-identical across turns and
    /// preserves the local engine's KV prefix cache.
    pub fn select_for_prompt(
        &self,
        recent_user_messages: &[String],
        max_items: usize,
    ) -> PromptSelection {
        let max_items = max_items.clamp(1, 100);
        let items = self.items.lock();
        let mut enabled: Vec<MemoryItem> =
            items.iter().filter(|item| item.enabled).cloned().collect();
        let total = enabled.len();
        if total == 0 {
            return PromptSelection {
                items: Vec::new(),
                omitted: 0,
            };
        }
        if total <= max_items {
            sort_prompt_stable(&mut enabled);
            return PromptSelection {
                items: enabled,
                omitted: 0,
            };
        }

        let mut pinned: Vec<MemoryItem> =
            enabled.iter().filter(|item| item.pinned).cloned().collect();
        pinned.sort_by(|left, right| {
            cmp_f64_asc(left.created_at, right.created_at).then_with(|| left.id.cmp(&right.id))
        });
        pinned.truncate(max_items);

        let remaining = max_items.saturating_sub(pinned.len());
        let mut selected = pinned;
        if remaining > 0 {
            let query = recent_user_messages
                .iter()
                .rev()
                .take(4)
                .cloned()
                .collect::<Vec<_>>()
                .join(" ");
            let query_tokens = tokenize(&query);
            let needle = query.trim().to_lowercase();
            let now = now_seconds();

            let mut candidates: Vec<(f64, MemoryItem)> = enabled
                .into_iter()
                .filter(|item| !item.pinned)
                .map(|item| {
                    let relevance = if query_tokens.is_empty() {
                        0.0
                    } else {
                        score_item(&item, &query_tokens, &needle)
                    };
                    let age_days = ((now - item.updated_at).max(0.0)) / 86_400.0;
                    let recency = 1.0 / (1.0 + age_days / 14.0);
                    (relevance * 3.0 + recency, item)
                })
                .collect();
            candidates.sort_by(|left, right| {
                cmp_f64_desc(left.0, right.0)
                    .then_with(|| cmp_f64_desc(left.1.updated_at, right.1.updated_at))
            });
            selected.extend(candidates.into_iter().take(remaining).map(|(_, item)| item));
        }
        sort_prompt_stable(&mut selected);
        let omitted = total.saturating_sub(selected.len());
        PromptSelection {
            items: selected,
            omitted,
        }
    }

    pub fn touch_recalled(&self, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let id_set: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
        let now = now_seconds();
        let mut items = self.items.lock();
        let mut touched = false;
        for item in items.iter_mut() {
            if id_set.contains(item.id.as_str()) {
                item.recall_count = item.recall_count.saturating_add(1);
                item.last_recalled_at = Some(now);
                touched = true;
            }
        }
        if !touched {
            return;
        }
        let snapshot = items.clone();
        drop(items);
        let _ = write_json(&self.path, &snapshot);
    }

    pub fn export_json(&self) -> Result<String, String> {
        let memories = self.list();
        let payload = json!({
            "version": 1,
            "exportedAt": now_seconds(),
            "memories": memories,
        });
        serde_json::to_string_pretty(&payload).map_err(|error| error.to_string())
    }

    pub fn import_json(&self, raw: &str) -> Result<MemoryImportResult, String> {
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("无法解析记忆 JSON：{error}"))?;
        let rows: Vec<MemoryItem> = if value.is_array() {
            serde_json::from_value(value).map_err(|error| format!("记忆列表格式无效：{error}"))?
        } else if let Some(list) = value.get("memories").filter(|row| row.is_array()) {
            serde_json::from_value(list.clone())
                .map_err(|error| format!("memories 字段格式无效：{error}"))?
        } else {
            return Err("JSON 必须是记忆数组或包含 memories 数组的对象".into());
        };

        let mut result = MemoryImportResult::default();
        let mut items = self.items.lock();
        let now = now_seconds();
        for mut incoming in rows {
            normalize_item(&mut incoming, now);
            if incoming.content.is_empty() {
                result.skipped += 1;
                continue;
            }
            if let Some(existing) = find_duplicate_mut(
                &mut items,
                &incoming.content,
                &incoming.category,
                incoming.created_at,
            ) {
                merge_tags(&mut existing.tags, &incoming.tags);
                if existing.category == "other" && incoming.category != "other" {
                    existing.category = incoming.category;
                }
                if incoming.pinned {
                    existing.pinned = true;
                }
                existing.updated_at = existing.updated_at.max(incoming.updated_at);
                result.updated += 1;
                continue;
            }
            if items.iter().any(|item| item.id == incoming.id) {
                incoming.id = uuid::Uuid::new_v4().to_string();
            }
            items.push(incoming);
            result.added += 1;
        }
        trim_capacity(&mut items);
        sort_storage(&mut items);
        result.total = items.len();
        let snapshot = items.clone();
        drop(items);
        write_json(&self.path, &snapshot)?;
        Ok(result)
    }

    pub fn cancel_extract(&self) {
        if let Some(token) = self.extract_cancel.lock().take() {
            token.cancel();
        }
    }

    pub fn begin_extract(&self) -> CancellationToken {
        let next = CancellationToken::new();
        if let Some(previous) = self.extract_cancel.lock().replace(next.clone()) {
            previous.cancel();
        }
        next
    }

    pub fn mark_thread_extracted(&self, thread_id: &str, message_id: &str) {
        if thread_id.trim().is_empty() || message_id.trim().is_empty() {
            return;
        }
        self.last_extracted
            .lock()
            .insert(thread_id.to_string(), message_id.to_string());
    }

    fn last_extracted_id(&self, thread_id: &str) -> Option<String> {
        self.last_extracted.lock().get(thread_id).cloned()
    }

    fn recent_candidates_for_extract(&self, context_hint: &str, limit: usize) -> Vec<MemoryItem> {
        let items = self.items.lock();
        if items.is_empty() {
            return Vec::new();
        }
        let tokens = tokenize(context_hint);
        let needle = context_hint.trim().to_lowercase();
        let mut ranked: Vec<(f64, MemoryItem)> = items
            .iter()
            .filter(|item| item.enabled)
            .map(|item| {
                let relevance = if tokens.is_empty() {
                    0.0
                } else {
                    score_item(item, &tokens, &needle)
                };
                let pin_bonus = if item.pinned { 0.5 } else { 0.0 };
                (relevance + pin_bonus, item.clone())
            })
            .collect();
        ranked.sort_by(|left, right| {
            cmp_f64_desc(left.0, right.0)
                .then_with(|| cmp_f64_desc(left.1.updated_at, right.1.updated_at))
        });
        ranked
            .into_iter()
            .take(limit)
            .map(|(_, item)| item)
            .collect()
    }
}

pub fn is_memory_tool(name: &str) -> bool {
    matches!(name, TOOL_SAVE | TOOL_UPDATE | TOOL_DELETE | TOOL_SEARCH)
}

pub fn is_mutating_tool(name: &str) -> bool {
    matches!(name, TOOL_SAVE | TOOL_UPDATE | TOOL_DELETE)
}

pub fn category_label(category: &str) -> &'static str {
    match normalize_category(category) {
        "profile" => "个人画像",
        "preference" => "偏好习惯",
        "moment" => "点滴回忆",
        "relationship" => "重要的人与事",
        "work" => "工作与目标",
        _ => "其他",
    }
}

pub fn normalize_category(raw: &str) -> &'static str {
    let lower = raw.trim().to_ascii_lowercase();
    match lower.as_str() {
        "profile" | "identity" | "bio" => "profile",
        "preference" | "preferences" | "habit" | "habits" | "like" => "preference",
        "moment" | "moments" | "memory" | "life" | "diary" | "event" => "moment",
        "relationship" | "relationships" | "people" | "family" | "friend" | "pet" => "relationship",
        "work" | "project" | "projects" | "study" | "goal" | "goals" | "career" => "work",
        "other" => "other",
        _ => {
            let trimmed = raw.trim();
            if trimmed.contains("画像")
                || trimmed.contains("个人")
                || trimmed.contains("身份")
                || trimmed.contains("信息")
            {
                "profile"
            } else if trimmed.contains("偏好")
                || trimmed.contains("习惯")
                || trimmed.contains("喜欢")
                || trimmed.contains("讨厌")
            {
                "preference"
            } else if trimmed.contains("点滴")
                || trimmed.contains("回忆")
                || trimmed.contains("瞬间")
                || trimmed.contains("经历")
                || trimmed.contains("日常")
            {
                "moment"
            } else if trimmed.contains("关系")
                || trimmed.contains("亲友")
                || trimmed.contains("家人")
                || trimmed.contains("朋友")
                || trimmed.contains("宠物")
            {
                "relationship"
            } else if trimmed.contains("工作")
                || trimmed.contains("项目")
                || trimmed.contains("学习")
                || trimmed.contains("目标")
            {
                "work"
            } else {
                "other"
            }
        }
    }
}

pub fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": TOOL_SAVE,
                "description": "保存一条长期记忆，用于跨对话持续记住用户的个人情况、偏好习惯、重要的人与事、工作目标或值得珍惜的生活点滴。不要记录一次性的寒暄或临时问题。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "content": {
                            "type": "string",
                            "description": "简洁完整的一句事实描述，例如：用户养了一只叫咪咪的橘猫；或者：用户偏爱简洁直接的中文技术回答"
                        },
                        "category": {
                            "type": "string",
                            "enum": ["profile", "preference", "moment", "relationship", "work", "other"],
                            "description": "记忆分类：profile(个人画像)、preference(偏好习惯)、moment(点滴回忆)、relationship(重要的人与事)、work(工作与目标)、other(其他)"
                        },
                        "tags": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "可选标签，最多 8 个短词"
                        },
                        "pinned": {
                            "type": "boolean",
                            "description": "是否设为常驻记忆（重要核心事实或用户明确要求永远记住时设为 true）"
                        }
                    },
                    "required": ["content"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": TOOL_UPDATE,
                "description": "当用户的某项长期情况或偏好发生变化时，按 id 更新已有记忆的内容、分类或标签。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "description": "已有记忆的完整 id 或前 8 位短 id（例如 a1b2c3d4）"
                        },
                        "content": {
                            "type": "string",
                            "description": "更新后的完整描述"
                        },
                        "category": {
                            "type": "string",
                            "enum": ["profile", "preference", "moment", "relationship", "work", "other"]
                        },
                        "tags": {
                            "type": "array",
                            "items": {"type": "string"}
                        },
                        "pinned": {
                            "type": "boolean"
                        }
                    },
                    "required": ["id", "content"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": TOOL_DELETE,
                "description": "当用户明确要求忘记或删除某条记忆时，按 id 删除对应记录。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "description": "要忘记的记忆 id 或前 8 位短 id"
                        }
                    },
                    "required": ["id"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": TOOL_SEARCH,
                "description": "当用户提起过往经历、之前说过的事情，或当前系统提示中未列出完整记忆时，按关键词检索历史记忆。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "检索关键词"
                        },
                        "limit": {
                            "type": "integer",
                            "description": "最多返回条数，默认 10"
                        }
                    },
                    "required": ["query"]
                }
            }
        }),
    ]
}

pub fn prompt_block(selection: &PromptSelection) -> Option<String> {
    if selection.items.is_empty() {
        return None;
    }
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut lines = vec![
        format!("【关于用户的长期记忆（今天是 {today}）】"),
        "以下是你在过往相处中记住的关于用户的点点滴滴与重要情况（包含最近聊过的计划、生活日常和长期偏好），请在合适的时候像熟悉的朋友一样自然接话，不要生硬复述或刻意强调「我记得」：".to_string(),
    ];

    let pinned: Vec<&MemoryItem> = selection.items.iter().filter(|item| item.pinned).collect();
    let regular: Vec<&MemoryItem> = selection.items.iter().filter(|item| !item.pinned).collect();

    if !pinned.is_empty() {
        lines.push("常驻记忆：".into());
        for item in pinned {
            lines.push(format_prompt_line(item));
        }
    }
    if !regular.is_empty() {
        lines.push("过往点滴：".into());
        for item in regular {
            lines.push(format_prompt_line(item));
        }
    }
    if selection.omitted > 0 {
        lines.push(format!(
            "（还有 {} 条更早的记忆未在此列出，需要回忆过往细节时请调用 memory.search 搜索。）",
            selection.omitted
        ));
    }
    Some(lines.join("\n"))
}

pub fn guidance(native: bool, capture_mode: &str) -> String {
    let mut lines = if capture_mode == "key" {
        vec![
            "长期记忆能力（memory.save / memory.update / memory.delete / memory.search）：".to_string(),
            "- 当用户分享值得长久记住的个人情况、偏好习惯、重要的人与事、目标或生活点滴，或明确说「记住这个」时，主动调用 memory.save 保存；若已有旧记忆需要修正，优先调用 memory.update；若用户要求忘记某事，调用 memory.delete；需要翻找未列出的往事时调用 memory.search。".to_string(),
            "- 不要记录一次性的寒暄、临时算题或无关紧要的琐碎问答。".to_string(),
        ]
    } else {
        vec![
            "长期记忆能力（memory.save / memory.update / memory.delete / memory.search）：".to_string(),
            "- 记下你们相处中的点点滴滴，不只是关键档案：包括个人偏好、习惯、重要的人与事，也包括日常计划与邀约（例如「等下去吃火锅」「周末看电影」）、当下的心情与想吃/想去的东西、随口的小约定或对话里提到的小细节（category 优先选 moment 或 preference）。".to_string(),
            "- 若已有旧记忆需要修正，调用 memory.update；若用户要求忘记某事，调用 memory.delete；需要翻找未列出的往事时调用 memory.search。".to_string(),
            "- 仅跳过纯机械问答、纯算题或毫无内容的一句应答（如「好的」「嗯嗯」）。".to_string(),
        ]
    };
    if !native {
        lines.push(
            "需要保存记忆时输出一个 ```tool 代码块：\n```tool\n{\"name\":\"memory.save\",\"arguments\":{\"content\":\"...\",\"category\":\"moment\"}}\n```"
                .to_string(),
        );
    }
    lines.join("\n")
}

pub fn execute_tool(state: &Arc<AppState>, thread_id: &str, call: &ToolCall) -> String {
    let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
    match call.name.as_str() {
        TOOL_SAVE => {
            let Some(content) = str_arg(&args, "content") else {
                return "错误：缺少记忆内容 content。".into();
            };
            let category = str_arg(&args, "category");
            let tags = tags_arg(&args).unwrap_or_default();
            let pinned = args.get("pinned").and_then(Value::as_bool).unwrap_or(false);
            let thread_title = state.chat.thread_title(thread_id);
            match state.memory.add_or_merge(
                &content,
                category.as_deref(),
                tags,
                pinned,
                "tool",
                Some(thread_id.to_string()),
                thread_title,
            ) {
                Ok((item, created)) => {
                    emit_changed(state);
                    if created {
                        emit_captured(state, std::slice::from_ref(&item), "tool");
                    }
                    let short = short_id(&item.id);
                    if created {
                        format!("已记住 [#{short}]：{}", item.content)
                    } else {
                        format!("已有相近记忆 [#{short}]，已合并更新：{}", item.content)
                    }
                }
                Err(error) => format!("记录失败：{error}"),
            }
        }
        TOOL_UPDATE => {
            let Some(id) = str_arg(&args, "id") else {
                return "错误：缺少要更新的记忆 id。".into();
            };
            let patch = MemoryPatch {
                content: str_arg(&args, "content"),
                category: str_arg(&args, "category"),
                tags: tags_arg(&args),
                pinned: args.get("pinned").and_then(Value::as_bool),
                enabled: None,
            };
            match state.memory.update(&id, patch) {
                Ok(item) => {
                    emit_changed(state);
                    emit_captured(state, std::slice::from_ref(&item), "tool");
                    format!("已更新记忆 [#{}]：{}", short_id(&item.id), item.content)
                }
                Err(error) => format!("更新失败：{error}"),
            }
        }
        TOOL_DELETE => {
            let Some(id) = str_arg(&args, "id") else {
                return "错误：缺少要删除的记忆 id。".into();
            };
            match state.memory.delete(&id) {
                Ok(removed) => {
                    emit_changed(state);
                    format!("已忘记 [#{}]：{}", short_id(&removed.id), removed.content)
                }
                Err(error) => format!("删除失败：{error}"),
            }
        }
        TOOL_SEARCH => {
            let query = str_arg(&args, "query").unwrap_or_default();
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .map(|value| value as usize)
                .unwrap_or(10);
            let hits = state.memory.search(&query, limit);
            if hits.is_empty() {
                return "没有找到相关的历史记忆。".into();
            }
            let ids: Vec<String> = hits.iter().map(|item| item.id.clone()).collect();
            state.memory.touch_recalled(&ids);
            hits.iter()
                .map(format_prompt_line)
                .collect::<Vec<_>>()
                .join("\n")
        }
        other => format!("不支持的记忆工具：{other}"),
    }
}

pub fn spawn_auto_extract(
    state: Arc<AppState>,
    engine: String,
    model: String,
    thread_id: String,
    user_text: String,
    assistant_text: String,
) {
    let settings = state.settings.read().value.clone();
    if !settings.memory_enabled || !settings.memory_auto_extract {
        return;
    }
    if assistant_text.trim().is_empty() {
        return;
    }
    let capture_mode = settings.memory_capture_mode.clone();
    let thread_messages = state.chat.thread_messages(&thread_id);
    let last_id = state.memory.last_extracted_id(&thread_id);
    let unextracted_user_count =
        count_unextracted_user_messages(&thread_messages, last_id.as_deref());
    let min_chars = if capture_mode == "key" { 4 } else { 2 };
    if unextracted_user_count <= 1 && user_text.trim().chars().count() < min_chars {
        return;
    }
    let cancel = state.memory.begin_extract();
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(EXTRACT_DELAY) => {}
        }
        if cancel.is_cancelled() || state.chat.has_active_turns() {
            return;
        }
        let Some(view) = state.runtime.view(&engine) else {
            return;
        };
        if view.state != "ready" {
            return;
        }
        if view.model.as_deref() != Some(model.as_str()) {
            return;
        }
        let Some(port) = view.port else {
            return;
        };

        let fresh_messages = state.chat.thread_messages(&thread_id);
        let latest_last_id = state.memory.last_extracted_id(&thread_id);
        let (dialogue, cursor_id) = build_auto_extract_dialogue(
            &fresh_messages,
            latest_last_id.as_deref(),
            &user_text,
            &assistant_text,
        );
        let existing = state.memory.recent_candidates_for_extract(&dialogue, 20);
        let thread_title = state.chat.thread_title(&thread_id);
        let prompt = build_extract_prompt(&existing, &dialogue, &capture_mode);
        let request = call_extract_model(&state.http, port, &model, &prompt, &capture_mode);
        let response = tokio::select! {
            _ = cancel.cancelled() => return,
            res = request => res,
        };
        let raw = match response {
            Ok(text) => text,
            Err(error) => {
                state.log_line("memory", "debug", &format!("后台提取记忆跳过：{error}"));
                return;
            }
        };
        if cancel.is_cancelled() {
            return;
        }
        if let Some(cursor) = cursor_id.as_deref() {
            state.memory.mark_thread_extracted(&thread_id, cursor);
        }
        let actions = parse_extract_actions(&raw);
        if actions.is_empty() {
            return;
        }
        let touched = apply_extract_actions(
            &state.memory,
            actions,
            "auto",
            Some(thread_id),
            thread_title,
        );
        if !touched.is_empty() {
            emit_changed(&state);
            emit_captured(&state, &touched, "auto");
            state.log_line(
                "memory",
                "info",
                &format!("静默沉淀 {} 条长期记忆", touched.len()),
            );
        }
    });
}

pub async fn extract_from_thread(
    state: &Arc<AppState>,
    engine: &str,
    model: &str,
    thread_id: &str,
) -> Result<Vec<MemoryItem>, String> {
    if engine.trim().is_empty() || model.trim().is_empty() {
        return Err("请先选择一个本地模型".into());
    }
    let capture_mode = state.settings.read().value.memory_capture_mode.clone();
    let messages = state.chat.thread_messages(thread_id);
    let mut lines = Vec::new();
    let mut total_chars = 0usize;
    let mut latest_id: Option<String> = None;
    for message in messages
        .iter()
        .filter(|message| message.role == "user" || message.role == "assistant")
        .rev()
        .take(20)
    {
        let text = message.content.trim();
        if text.is_empty() {
            continue;
        }
        if latest_id.is_none() && !message.id.is_empty() {
            latest_id = Some(message.id.clone());
        }
        let speaker = if message.role == "user" {
            "用户"
        } else {
            "助手"
        };
        let piece = format_dialogue_line(speaker, message.created_at, text, 800);
        let len = piece.chars().count();
        if total_chars + len > 8000 && !lines.is_empty() {
            break;
        }
        total_chars += len;
        lines.push(piece);
    }
    if lines.is_empty() {
        return Err("当前对话还没有可以提取的内容".into());
    }
    lines.reverse();
    let transcript = lines.join("\n\n");

    let view = state.runtime.prepare_model(state, engine, model).await?;
    let port = view.port.ok_or_else(|| "引擎没有可用端口".to_string())?;
    let existing = state.memory.recent_candidates_for_extract(&transcript, 20);
    let prompt = build_extract_prompt(&existing, &transcript, &capture_mode);
    let raw = call_extract_model(&state.http, port, model, &prompt, &capture_mode).await?;
    if let Some(cursor) = latest_id.as_deref() {
        state.memory.mark_thread_extracted(thread_id, cursor);
    }
    let actions = parse_extract_actions(&raw);
    let thread_title = state.chat.thread_title(thread_id);
    let touched = apply_extract_actions(
        &state.memory,
        actions,
        "auto",
        Some(thread_id.to_string()),
        thread_title,
    );
    if !touched.is_empty() {
        emit_changed(state);
        emit_captured(state, &touched, "auto");
    }
    Ok(touched)
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "lowercase")]
enum ExtractAction {
    Add {
        content: String,
        #[serde(default)]
        category: Option<String>,
        #[serde(default)]
        tags: Vec<String>,
        #[serde(default)]
        pinned: bool,
    },
    Update {
        id: String,
        content: String,
        #[serde(default)]
        category: Option<String>,
        #[serde(default)]
        tags: Option<Vec<String>>,
    },
}

#[derive(Debug, Deserialize)]
struct ExtractEnvelope {
    #[serde(default)]
    actions: Vec<ExtractAction>,
}

fn weekday_zh(day: Weekday) -> &'static str {
    match day {
        Weekday::Mon => "周一",
        Weekday::Tue => "周二",
        Weekday::Wed => "周三",
        Weekday::Thu => "周四",
        Weekday::Fri => "周五",
        Weekday::Sat => "周六",
        Weekday::Sun => "周日",
    }
}

fn format_short_time(created_at: Option<f64>) -> Option<String> {
    let ts = created_at.filter(|value| value.is_finite() && *value > 0.0)?;
    let dt = DateTime::from_timestamp(ts as i64, 0)?.with_timezone(&Local);
    Some(dt.format("%m-%d %H:%M").to_string())
}

fn format_dialogue_line(
    speaker: &str,
    created_at: Option<f64>,
    text: &str,
    max_chars: usize,
) -> String {
    match format_short_time(created_at) {
        Some(stamp) => format!("[{stamp}] {speaker}：{}", truncate_chars(text, max_chars)),
        None => format!("{speaker}：{}", truncate_chars(text, max_chars)),
    }
}

fn count_unextracted_user_messages(
    messages: &[ChatMessage],
    last_extracted_id: Option<&str>,
) -> usize {
    let filtered: Vec<&ChatMessage> = messages
        .iter()
        .filter(|message| {
            (message.role == "user" || message.role == "assistant")
                && !message.content.trim().is_empty()
        })
        .collect();
    let start = last_extracted_id
        .and_then(|id| filtered.iter().position(|message| message.id == id))
        .map(|pos| pos + 1)
        .unwrap_or(0);
    filtered[start..]
        .iter()
        .filter(|message| message.role == "user")
        .count()
}

fn build_auto_extract_dialogue(
    messages: &[ChatMessage],
    last_extracted_id: Option<&str>,
    fallback_user: &str,
    fallback_assistant: &str,
) -> (String, Option<String>) {
    let filtered: Vec<&ChatMessage> = messages
        .iter()
        .filter(|message| {
            (message.role == "user" || message.role == "assistant")
                && !message.content.trim().is_empty()
        })
        .collect();
    let cursor_id = filtered
        .last()
        .map(|message| message.id.clone())
        .filter(|id| !id.is_empty());
    let start = last_extracted_id
        .and_then(|id| filtered.iter().position(|message| message.id == id))
        .map(|pos| pos + 1)
        .unwrap_or(0);

    if filtered.len() > start {
        let unextracted_start = start.max(filtered.len().saturating_sub(6));
        let context_start = unextracted_start.saturating_sub(2);
        let mut sections = Vec::new();
        if context_start < unextracted_start {
            let ctx_lines: Vec<String> = filtered[context_start..unextracted_start]
                .iter()
                .map(|message| {
                    let speaker = if message.role == "user" {
                        "用户"
                    } else {
                        "助手"
                    };
                    format_dialogue_line(speaker, message.created_at, &message.content, 600)
                })
                .collect();
            sections.push(format!(
                "【前文参考（仅用于理解代词和上下文，不要重复提取）】\n{}",
                ctx_lines.join("\n")
            ));
        }
        let target_lines: Vec<String> = filtered[unextracted_start..]
            .iter()
            .map(|message| {
                let speaker = if message.role == "user" {
                    "用户"
                } else {
                    "助手"
                };
                format_dialogue_line(speaker, message.created_at, &message.content, 1200)
            })
            .collect();
        sections.push(format!(
            "【最新对话（请从中提取值得记住的信息与点滴）】\n{}",
            target_lines.join("\n")
        ));
        (sections.join("\n\n"), cursor_id)
    } else {
        let fallback = format!(
            "【最新对话（请从中提取值得记住的信息与点滴）】\n用户：{}\n助手：{}",
            truncate_chars(fallback_user, 1600),
            truncate_chars(fallback_assistant, 1200)
        );
        (fallback, cursor_id)
    }
}

fn build_extract_prompt(existing: &[MemoryItem], dialogue: &str, capture_mode: &str) -> String {
    let now = Local::now();
    let today_with_time = format!(
        "{}（{} {}）",
        now.format("%Y-%m-%d"),
        weekday_zh(now.weekday()),
        now.format("%H:%M")
    );
    let existing_block = if existing.is_empty() {
        "（暂无已有记忆）".to_string()
    } else {
        existing
            .iter()
            .map(format_prompt_line)
            .collect::<Vec<_>>()
            .join("\n")
    };
    if capture_mode == "key" {
        format!(
            "现在是 {today_with_time}。请判断下面这段对话中是否包含值得跨对话长期记住的关于用户的稳定事实、偏好习惯、重要的人与事、工作学习目标或珍贵的生活点滴。\n\
            不要记录一次性问答、普通代码调试细节、临时计算或寒暄。\n\
            如果与已有记忆语义重复则忽略；如果修正了已有记忆则用 update；如果完全没有需要记住的新信息，返回 {{\"actions\":[]}}。\n\
            仅返回严格 JSON，不要解释或附加其它文字。格式示例：\n\
            {{\"actions\":[{{\"op\":\"add\",\"content\":\"养了一只叫咪咪的橘猫\",\"category\":\"relationship\",\"tags\":[\"宠物\",\"猫\"]}},{{\"op\":\"update\",\"id\":\"a1b2c3d4\",\"content\":\"搬到了上海工作\"}}]}}\n\n\
            已有记忆：\n{existing_block}\n\n\
            对话内容：\n{dialogue}"
        )
    } else {
        let example_date = now.format("%Y-%m-%d").to_string();
        format!(
            "现在是 {today_with_time}。请整理下面这段对话里值得记住的内容——不仅包括重要个人档案与长期偏好，也要记下你们相处中的日常点点滴滴：\n\
            应当记录（尤其是 category=\"moment\" 与 \"preference\"）：\n\
            1. 一起聊到的日常计划、邀约或正在做的事（例如「等下去吃火锅」「周末想去看电影」「今天写了一天代码」）；\n\
            2. 当下的心情、状态、想吃的东西、去过或想去的地方、随口的小约定；\n\
            3. 双方互动中透露的小细节或偏好（例如「提到吃太辣会难受」「今晚想点微辣锅底」）；\n\
            4. 个人画像、重要的人与事、长期目标与习惯。\n\
            记录日常事件/点滴时，请在 content 中自然带上时间线索（如「{example_date} 傍晚……」）。\n\
            仅跳过纯粹的机械问答、数学计算、无生活/情绪信息的纯代码报错，或仅「嗯/哦/好的」这种单句应答。\n\
            如果已有记忆已完全覆盖同一件事则忽略；如果同一件事有了后续补充或修正则用 update；如果完全没有值得记的新内容，返回 {{\"actions\":[]}}。\n\
            仅返回严格 JSON，不要解释或附加其它文字。格式示例：\n\
            {{\"actions\":[{{\"op\":\"add\",\"content\":\"{example_date} 傍晚约好等下一起去吃火锅，用户写了一天代码想犒劳自己\",\"category\":\"moment\",\"tags\":[\"火锅\",\"日常\"]}},{{\"op\":\"add\",\"content\":\"养了一只叫咪咪的橘猫\",\"category\":\"relationship\",\"tags\":[\"宠物\",\"猫\"]}},{{\"op\":\"update\",\"id\":\"a1b2c3d4\",\"content\":\"搬到了上海工作\"}}]}}\n\n\
            已有记忆：\n{existing_block}\n\n\
            对话内容：\n{dialogue}"
        )
    }
}

async fn call_extract_model(
    http: &reqwest::Client,
    port: u16,
    model: &str,
    prompt: &str,
    capture_mode: &str,
) -> Result<String, String> {
    let system_instruction = if capture_mode == "key" {
        "你是严谨的长期记忆整理助手。只输出合法 JSON 对象 {\"actions\":[...]}，不要输出 Markdown 说明。"
    } else {
        "你是细腻温暖的陪伴记忆整理助手，擅长帮朋友/伴侣记下相处中的点点滴滴与重要信息。只输出合法 JSON 对象 {\"actions\":[...]}，不要输出 Markdown 说明。"
    };
    let body = json!({
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": system_instruction
            },
            {
                "role": "user",
                "content": prompt
            }
        ],
        "stream": false,
        "temperature": 0.1,
        "max_tokens": 768,
        "reasoning_effort": "none"
    });
    let response = http
        .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
        .header("Content-Type", "application/json")
        .json(&body)
        .timeout(EXTRACT_TIMEOUT)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            truncate_chars(&text, 200)
        ));
    }
    let value: Value = response.json().await.map_err(|error| error.to_string())?;
    Ok(value
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|rows| rows.first())
        .and_then(|row| row.get("message"))
        .and_then(|msg| msg.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string())
}

fn parse_extract_actions(raw: &str) -> Vec<ExtractAction> {
    let stripped = strip_reasoning_and_fences(raw);
    let Some(json_text) = extract_json_slice(&stripped) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<Value>(json_text) else {
        return Vec::new();
    };
    if let Ok(envelope) = serde_json::from_value::<ExtractEnvelope>(value.clone()) {
        return filter_valid_actions(envelope.actions);
    }
    if let Ok(list) = serde_json::from_value::<Vec<ExtractAction>>(value) {
        return filter_valid_actions(list);
    }
    Vec::new()
}

fn filter_valid_actions(actions: Vec<ExtractAction>) -> Vec<ExtractAction> {
    actions
        .into_iter()
        .filter(|action| match action {
            ExtractAction::Add { content, .. } => !clean_content(content).is_empty(),
            ExtractAction::Update { id, content, .. } => {
                !id.trim().is_empty() && !clean_content(content).is_empty()
            }
        })
        .take(6)
        .collect()
}

fn apply_extract_actions(
    store: &MemoryStore,
    actions: Vec<ExtractAction>,
    source: &str,
    thread_id: Option<String>,
    thread_title: Option<String>,
) -> Vec<MemoryItem> {
    let mut touched = Vec::new();
    for action in actions {
        match action {
            ExtractAction::Add {
                content,
                category,
                tags,
                pinned,
            } => {
                if let Ok((item, true)) = store.add_or_merge(
                    &content,
                    category.as_deref(),
                    tags,
                    pinned,
                    source,
                    thread_id.clone(),
                    thread_title.clone(),
                ) {
                    touched.push(item);
                }
            }
            ExtractAction::Update {
                id,
                content,
                category,
                tags,
            } => {
                if let Ok(item) = store.update(
                    &id,
                    MemoryPatch {
                        content: Some(content),
                        category,
                        tags,
                        pinned: None,
                        enabled: Some(true),
                    },
                ) {
                    touched.push(item);
                }
            }
        }
    }
    touched
}

fn strip_reasoning_and_fences(raw: &str) -> String {
    let mut text = raw.trim().to_string();
    if let Ok(re) = Regex::new(r"(?s)<think>.*?</think>") {
        text = re.replace_all(&text, "").to_string();
    }
    if let Some(open_idx) = text.find("<think>") {
        text = text[..open_idx].to_string();
    }
    let trimmed = text.trim();
    if trimmed.starts_with("```") {
        let without_open = trimmed
            .trim_start_matches('`')
            .strip_prefix("json")
            .unwrap_or_else(|| trimmed.trim_start_matches('`'))
            .trim_start_matches(['\r', '\n']);
        if let Some(close_idx) = without_open.rfind("```") {
            return without_open[..close_idx].trim().to_string();
        }
    }
    trimmed.to_string()
}

fn extract_json_slice(text: &str) -> Option<&str> {
    let start_obj = text.find('{');
    let start_arr = text.find('[');
    let (start, open, close) = match (start_obj, start_arr) {
        (Some(o), Some(a)) if a < o => (a, '[', ']'),
        (Some(o), _) => (o, '{', '}'),
        (None, Some(a)) => (a, '[', ']'),
        (None, None) => return None,
    };
    let slice = &text[start..];
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escaped = false;
    for (idx, ch) in slice.char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
        } else if ch == open {
            depth += 1;
        } else if ch == close {
            depth -= 1;
            if depth == 0 {
                return Some(&slice[..idx + ch.len_utf8()]);
            }
        }
    }
    None
}

pub(crate) fn emit_changed(state: &AppState) {
    state.emit("memory://changed", state.memory.list());
}

pub(crate) fn emit_captured(state: &AppState, items: &[MemoryItem], source: &str) {
    if items.is_empty() {
        return;
    }
    state.emit(
        "memory://captured",
        json!({
            "items": items,
            "source": source,
        }),
    );
}

fn format_prompt_line(item: &MemoryItem) -> String {
    let date = DateTime::from_timestamp(item.created_at as i64, 0)
        .map(|dt| dt.with_timezone(&Local).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "未知日期".into());
    let tags_suffix = if item.tags.is_empty() {
        String::new()
    } else {
        format!(" [{}]", item.tags.join(", "))
    };
    let media_suffix = item
        .media
        .iter()
        .take(3)
        .map(|media| {
            let kind = match media.kind.as_str() {
                "sticker" => "表情包",
                "video" => "视频",
                _ => "图片",
            };
            if media.alt.is_empty() {
                format!(" [{kind}]")
            } else {
                format!(" [{kind}：{}]", media.alt)
            }
        })
        .collect::<String>();
    let media_suffix = if item.media.len() > 3 {
        format!("{media_suffix} [共 {} 个媒体]", item.media.len())
    } else {
        media_suffix
    };
    format!(
        "- [#{}] ({} · {}) {}{}{}",
        short_id(&item.id),
        category_label(&item.category),
        date,
        item.content,
        media_suffix,
        tags_suffix
    )
}

fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

fn str_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn tags_arg(args: &Value) -> Option<Vec<String>> {
    let array = args.get("tags")?.as_array()?;
    Some(
        array
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
    )
}

fn clean_content(raw: &str) -> String {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(collapsed.trim(), MAX_CONTENT_CHARS)
}

fn clean_body(raw: &str) -> String {
    // Keep paragraph breaks: this is the original quote, not a one-line fact.
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut paragraphs: Vec<String> = Vec::new();
    let mut current = String::new();
    for line in normalized.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            if !current.trim().is_empty() {
                paragraphs.push(current.trim().to_string());
                current.clear();
            }
        } else {
            if !current.is_empty() {
                current.push('\n');
            }
            current.push_str(line);
        }
    }
    if !current.trim().is_empty() {
        paragraphs.push(current.trim().to_string());
    }
    truncate_chars(&paragraphs.join("\n\n"), MAX_BODY_CHARS)
}

fn normalize_media(media: Vec<MemoryMedia>) -> Vec<MemoryMedia> {
    let mut out = Vec::new();
    for mut media in media {
        media.id = if media.id.trim().is_empty() {
            uuid::Uuid::new_v4().to_string()
        } else {
            media.id.trim().to_string()
        };
        media.kind = match media.kind.trim().to_ascii_lowercase().as_str() {
            "sticker" => "sticker",
            "video" => "video",
            _ => "image",
        }
        .to_string();
        media.path = media.path.trim().to_string();
        if media.path.is_empty() {
            continue;
        }
        media.mime = truncate_chars(media.mime.trim(), 100);
        media.source_url = truncate_chars(media.source_url.trim(), 500);
        media.alt = truncate_chars(media.alt.trim(), 200);
        if out.iter().any(|existing: &MemoryMedia| {
            existing.id == media.id
                || (!media.source_url.is_empty() && existing.source_url == media.source_url)
        }) {
            continue;
        }
        out.push(media);
        if out.len() >= MAX_MEDIA_PER_ITEM {
            break;
        }
    }
    out
}

fn merge_media(existing: &mut Vec<MemoryMedia>, incoming: Vec<MemoryMedia>) {
    for media in incoming {
        if existing.iter().any(|current| {
            current.id == media.id
                || (!media.source_url.is_empty() && current.source_url == media.source_url)
        }) {
            continue;
        }
        existing.push(media);
        if existing.len() >= MAX_MEDIA_PER_ITEM {
            existing.truncate(MAX_MEDIA_PER_ITEM);
            break;
        }
    }
}

fn clean_tags(tags: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for tag in tags {
        let cleaned = truncate_chars(tag.trim(), MAX_TAG_CHARS);
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_lowercase();
        if seen.insert(key) {
            out.push(cleaned);
            if out.len() >= MAX_TAGS {
                break;
            }
        }
    }
    out
}

fn normalize_source(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "tool" => "tool",
        "auto" => "auto",
        _ => "manual",
    }
}

fn normalize_item(item: &mut MemoryItem, fallback_now: f64) {
    if item.id.trim().is_empty() {
        item.id = uuid::Uuid::new_v4().to_string();
    }
    item.content = clean_content(&item.content);
    item.category = normalize_category(&item.category).to_string();
    item.tags = clean_tags(std::mem::take(&mut item.tags));
    item.source = normalize_source(&item.source).to_string();
    item.source_url = item
        .source_url
        .take()
        .map(|url| truncate_chars(url.trim(), 500))
        .filter(|url| !url.is_empty());
    item.body = item
        .body
        .take()
        .map(|body| clean_body(&body))
        .filter(|body| !body.is_empty());
    item.media = normalize_media(std::mem::take(&mut item.media));
    if item.created_at <= 0.0 {
        item.created_at = fallback_now;
    }
    if item.updated_at <= 0.0 {
        item.updated_at = item.created_at;
    }
}

fn remove_learned_files(media: &[MemoryMedia]) {
    for item in media {
        let path = Path::new(&item.path);
        let ours = path
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| name.starts_with("learn-"))
            .unwrap_or(false);
        if ours {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn resolve_index(items: &[MemoryItem], raw_id: &str) -> Result<usize, String> {
    let needle = raw_id.trim().trim_start_matches('#').to_ascii_lowercase();
    if needle.is_empty() {
        return Err("记忆 id 不能为空".into());
    }
    if let Some(exact) = items
        .iter()
        .position(|item| item.id.eq_ignore_ascii_case(&needle))
    {
        return Ok(exact);
    }
    if needle.chars().count() < 6 {
        return Err(format!("找不到记忆 {raw_id}"));
    }
    let matches: Vec<usize> = items
        .iter()
        .enumerate()
        .filter(|(_, item)| item.id.to_ascii_lowercase().starts_with(&needle))
        .map(|(index, _)| index)
        .collect();
    match matches.len() {
        1 => Ok(matches[0]),
        0 => Err(format!("找不到记忆 {raw_id}")),
        _ => Err(format!("记忆前缀 {raw_id} 匹配到多条记录，请提供完整 id")),
    }
}

fn find_duplicate_mut<'a>(
    items: &'a mut [MemoryItem],
    content: &str,
    category: &str,
    now: f64,
) -> Option<&'a mut MemoryItem> {
    let target = normalize_for_dedup(content);
    if target.is_empty() {
        return None;
    }
    let target_len = target.chars().count();
    let target_bigrams = if target_len >= 8 {
        Some(char_bigrams(&target))
    } else {
        None
    };
    let mut best: Option<(usize, f64)> = None;
    for (index, item) in items.iter().enumerate() {
        let candidate = normalize_for_dedup(&item.content);
        if candidate == target {
            best = Some((index, 1.0));
            break;
        }
        if category == "moment"
            && (item.category != "moment" || (now - item.created_at).abs() > 18.0 * 3600.0)
        {
            continue;
        }
        if let Some(ref target_bg) = target_bigrams {
            if candidate.chars().count() >= 8 {
                let sim = dice_similarity(target_bg, &char_bigrams(&candidate));
                if sim >= 0.85 && best.map(|(_, s)| sim > s).unwrap_or(true) {
                    best = Some((index, sim));
                }
            }
        }
    }
    best.map(move |(index, _)| &mut items[index])
}

fn normalize_for_dedup(text: &str) -> String {
    text.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(|ch| ch.to_lowercase())
        .collect()
}

fn char_bigrams(text: &str) -> HashMap<(char, char), usize> {
    let chars: Vec<char> = text.chars().collect();
    let mut map = HashMap::new();
    for pair in chars.windows(2) {
        *map.entry((pair[0], pair[1])).or_insert(0) += 1;
    }
    map
}

fn dice_similarity(a: &HashMap<(char, char), usize>, b: &HashMap<(char, char), usize>) -> f64 {
    let total_a: usize = a.values().sum();
    let total_b: usize = b.values().sum();
    if total_a == 0 || total_b == 0 {
        return 0.0;
    }
    let mut overlap = 0usize;
    for (bigram, count_a) in a {
        if let Some(count_b) = b.get(bigram) {
            overlap += (*count_a).min(*count_b);
        }
    }
    (2.0 * overlap as f64) / (total_a + total_b) as f64
}

fn merge_tags(target: &mut Vec<String>, extra: &[String]) {
    let mut combined = target.clone();
    combined.extend(extra.iter().cloned());
    *target = clean_tags(combined);
}

fn trim_capacity(items: &mut Vec<MemoryItem>) {
    if items.len() <= MAX_MEMORIES {
        return;
    }
    items.sort_by(|left, right| {
        right
            .pinned
            .cmp(&left.pinned)
            .then_with(|| cmp_f64_desc(left.updated_at, right.updated_at))
    });
    items.truncate(MAX_MEMORIES);
}

fn sort_storage(items: &mut [MemoryItem]) {
    items.sort_by(|left, right| {
        right
            .pinned
            .cmp(&left.pinned)
            .then_with(|| cmp_f64_desc(left.updated_at, right.updated_at))
            .then_with(|| left.id.cmp(&right.id))
    });
}

fn sort_prompt_stable(items: &mut [MemoryItem]) {
    items.sort_by(|left, right| {
        right
            .pinned
            .cmp(&left.pinned)
            .then_with(|| cmp_f64_asc(left.created_at, right.created_at))
            .then_with(|| left.id.cmp(&right.id))
    });
}

fn tokenize(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if buf.len() >= 2 {
            out.push(buf.to_lowercase());
        }
        buf.clear();
    };
    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        for ch in run.iter() {
            out.push(ch.to_string());
        }
        for pair in run.windows(2) {
            out.push(pair.iter().collect());
        }
        run.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_run, &mut tokens);
            ascii_buf.push(ch);
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut tokens);
            cjk_run.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut tokens);
            flush_cjk(&mut cjk_run, &mut tokens);
        }
    }
    flush_ascii(&mut ascii_buf, &mut tokens);
    flush_cjk(&mut cjk_run, &mut tokens);

    let mut seen = BTreeSet::new();
    tokens.retain(|token| seen.insert(token.clone()));
    tokens
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0xF900..=0xFAFF
    )
}

fn score_item(item: &MemoryItem, query_tokens: &[String], needle: &str) -> f64 {
    let content_lower = item.content.to_lowercase();
    let tags_lower = item.tags.join(" ").to_lowercase();
    let cat_lower = category_label(&item.category).to_lowercase();

    let mut score = 0.0;
    if !needle.is_empty() {
        if content_lower.contains(needle) {
            score += 4.0;
        }
        if tags_lower.contains(needle) {
            score += 3.0;
        }
        if cat_lower.contains(needle) {
            score += 1.5;
        }
    }
    for token in query_tokens {
        let weight = if token.chars().count() >= 2 {
            1.4
        } else {
            0.45
        };
        if content_lower.contains(token.as_str()) {
            score += weight;
        }
        if tags_lower.contains(token.as_str()) {
            score += weight * 1.3;
        }
        if cat_lower.contains(token.as_str()) {
            score += weight * 0.6;
        }
    }
    score
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    text.chars().take(max_chars).collect()
}

fn cmp_f64_asc(left: f64, right: f64) -> Ordering {
    left.partial_cmp(&right).unwrap_or(Ordering::Equal)
}

fn cmp_f64_desc(left: f64, right: f64) -> Ordering {
    right.partial_cmp(&left).unwrap_or(Ordering::Equal)
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    let temp = path.with_extension("tmp");
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temp, path).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_paths() -> Paths {
        let root =
            std::env::temp_dir().join(format!("flashcat-memory-test-{}", uuid::Uuid::new_v4()));
        Paths {
            home: root.clone(),
            support: root.clone(),
            logs: root,
        }
    }

    #[test]
    fn persists_and_reloads_memories() {
        let paths = temp_paths();
        {
            let store = MemoryStore::load(&paths);
            let (item, created) = store
                .add_or_merge(
                    "养了一只叫咪咪的橘猫",
                    Some("relationship"),
                    vec!["宠物".into(), "猫".into()],
                    true,
                    "manual",
                    None,
                    None,
                )
                .unwrap();
            assert!(created);
            assert_eq!(item.category, "relationship");
            assert!(item.pinned);
        }

        let reloaded = MemoryStore::load(&paths);
        let rows = reloaded.list();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].content, "养了一只叫咪咪的橘猫");
        assert_eq!(rows[0].tags, vec!["宠物", "猫"]);
        assert!(rows[0].pinned);
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn deduplicates_exact_and_similar_chinese_memories() {
        let paths = temp_paths();
        let store = MemoryStore::load(&paths);

        let (first, created1) = store
            .add_or_merge(
                "用户每天早上喜欢喝一杯冰美式咖啡！",
                Some("偏好习惯"),
                vec!["咖啡".into()],
                false,
                "auto",
                None,
                None,
            )
            .unwrap();
        assert!(created1);
        assert_eq!(first.category, "preference");

        // Exact normalized match (punctuation/whitespace ignored)
        let (dup1, created2) = store
            .add_or_merge(
                "用户每天早上喜欢喝一杯冰美式咖啡",
                None,
                vec!["饮品".into()],
                false,
                "tool",
                None,
                None,
            )
            .unwrap();
        assert!(!created2);
        assert_eq!(dup1.id, first.id);
        assert_eq!(dup1.tags, vec!["咖啡", "饮品"]);

        // High bigram similarity match
        let (dup2, created3) = store
            .add_or_merge(
                "用户每天早上喜欢喝冰美式咖啡",
                None,
                vec!["早上".into()],
                true,
                "auto",
                None,
                None,
            )
            .unwrap();
        assert!(!created3);
        assert_eq!(dup2.id, first.id);
        assert!(dup2.pinned);
        assert_eq!(store.list().len(), 1);
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn supports_full_uuid_and_short_prefix_update_and_delete() {
        let paths = temp_paths();
        let store = MemoryStore::load(&paths);
        let (item, _) = store
            .add_or_merge(
                "住在杭州西湖区",
                Some("profile"),
                vec![],
                false,
                "manual",
                None,
                None,
            )
            .unwrap();
        let prefix = format!("#{}", &item.id[..8]);

        let updated = store
            .update(
                &prefix,
                MemoryPatch {
                    content: Some("搬到了上海徐汇区".into()),
                    category: None,
                    tags: Some(vec!["城市".into()]),
                    pinned: Some(true),
                    enabled: None,
                },
            )
            .unwrap();
        assert_eq!(updated.id, item.id);
        assert_eq!(updated.content, "搬到了上海徐汇区");
        assert!(updated.pinned);

        let deleted = store.delete(&item.id).unwrap();
        assert_eq!(deleted.id, item.id);
        assert!(store.list().is_empty());
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn searches_cjk_and_ascii_tokens() {
        let paths = temp_paths();
        let store = MemoryStore::load(&paths);
        store
            .add_or_merge(
                "主力后端语言是 Rust 和 Tauri",
                Some("work"),
                vec!["技术栈".into()],
                false,
                "manual",
                None,
                None,
            )
            .unwrap();
        store
            .add_or_merge(
                "周末喜欢去西湖边散步拍照",
                Some("moment"),
                vec!["周末".into()],
                false,
                "manual",
                None,
                None,
            )
            .unwrap();

        let rust_hits = store.search("rust", 5);
        assert_eq!(rust_hits.len(), 1);
        assert!(rust_hits[0].content.contains("Rust"));

        let lake_hits = store.search("西湖拍照", 5);
        assert_eq!(lake_hits.len(), 1);
        assert!(lake_hits[0].content.contains("西湖"));
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn select_for_prompt_keeps_deterministic_order_and_prioritizes_pinned() {
        let paths = temp_paths();
        let store = MemoryStore::load(&paths);
        for i in 0..4 {
            store
                .add_or_merge(
                    &format!("普通点滴记录第 {i} 条关于日常"),
                    Some("moment"),
                    vec![],
                    false,
                    "manual",
                    None,
                    None,
                )
                .unwrap();
        }
        let (pinned, _) = store
            .add_or_merge(
                "叫小王，习惯简洁中文回答",
                Some("profile"),
                vec![],
                true,
                "manual",
                None,
                None,
            )
            .unwrap();
        let (rust_mem, _) = store
            .add_or_merge(
                "正在开发 flashCat 的 Rust 桌面端",
                Some("work"),
                vec!["flashCat".into()],
                false,
                "manual",
                None,
                None,
            )
            .unwrap();

        // Under limit: all items returned in deterministic order regardless of query
        let under_a = store.select_for_prompt(&["你好".into()], 20);
        let under_b = store.select_for_prompt(&["聊聊天气".into()], 20);
        assert_eq!(under_a.omitted, 0);
        assert_eq!(under_a.items.len(), 6);
        assert_eq!(
            prompt_block(&under_a),
            prompt_block(&under_b),
            "under limit must preserve KV prefix stability"
        );
        assert_eq!(under_a.items[0].id, pinned.id);

        // Over limit: pinned stays, relevant item picked
        let over = store.select_for_prompt(&["flashCat Rust 开发遇到问题".into()], 2);
        assert_eq!(over.items.len(), 2);
        assert_eq!(over.omitted, 4);
        assert!(over.items.iter().any(|item| item.id == pinned.id));
        assert!(over.items.iter().any(|item| item.id == rust_mem.id));
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn parses_tolerant_extract_json() {
        let think_wrapped = "<think>我先想想用户说了什么...</think>\n```json\n{\"actions\":[{\"op\":\"add\",\"content\":\"喜欢听周杰伦的歌\",\"category\":\"preference\",\"tags\":[\"音乐\"]},{\"op\":\"add\",\"content\":\"   \"},{\"op\":\"update\",\"id\":\"12345678\",\"content\":\"改成了喜欢黑咖啡\"}]}\n```";
        let actions = parse_extract_actions(think_wrapped);
        assert_eq!(actions.len(), 2);
        match &actions[0] {
            ExtractAction::Add {
                content,
                category,
                tags,
                ..
            } => {
                assert_eq!(content, "喜欢听周杰伦的歌");
                assert_eq!(category.as_deref(), Some("preference"));
                assert_eq!(tags, &vec!["音乐".to_string()]);
            }
            _ => panic!("expected Add"),
        }
        match &actions[1] {
            ExtractAction::Update { id, content, .. } => {
                assert_eq!(id, "12345678");
                assert_eq!(content, "改成了喜欢黑咖啡");
            }
            _ => panic!("expected Update"),
        }

        let bare_array = "[{\"op\":\"add\",\"content\":\"四月要去日本旅行\"}]";
        let arr_actions = parse_extract_actions(bare_array);
        assert_eq!(arr_actions.len(), 1);
    }

    #[test]
    fn export_and_import_round_trip() {
        let paths_a = temp_paths();
        let store_a = MemoryStore::load(&paths_a);
        store_a
            .add_or_merge(
                "喜欢用 Mechanical Keyboard 写代码",
                Some("preference"),
                vec!["外设".into()],
                true,
                "manual",
                None,
                None,
            )
            .unwrap();
        let exported = store_a.export_json().unwrap();

        let paths_b = temp_paths();
        let store_b = MemoryStore::load(&paths_b);
        let first_import = store_b.import_json(&exported).unwrap();
        assert_eq!(first_import.added, 1);
        assert_eq!(first_import.updated, 0);
        assert_eq!(first_import.total, 1);

        let second_import = store_b.import_json(&exported).unwrap();
        assert_eq!(second_import.added, 0);
        assert_eq!(second_import.updated, 1);
        assert_eq!(second_import.total, 1);

        let _ = std::fs::remove_dir_all(&paths_a.support);
        let _ = std::fs::remove_dir_all(&paths_b.support);
    }

    #[test]
    fn build_extract_prompt_switches_between_rich_and_key_modes() {
        let rich = build_extract_prompt(&[], "用户：我们等下去吃火锅吧", "rich");
        assert!(rich.contains("点点滴滴"));
        assert!(rich.contains("吃火锅"));

        let key = build_extract_prompt(&[], "用户：我们等下去吃火锅吧", "key");
        assert!(key.contains("稳定事实"));
        assert!(!key.contains("点点滴滴"));
    }

    #[test]
    fn moment_dedup_preserves_similar_events_on_different_days() {
        let paths = temp_paths();
        let store = MemoryStore::load(&paths);
        let (first, created1) = store
            .add_or_merge(
                "晚上一起去吃了麻辣火锅，还点了毛肚和鸭血",
                Some("moment"),
                vec!["火锅".into()],
                false,
                "auto",
                None,
                None,
            )
            .unwrap();
        assert!(created1);

        {
            let mut items = store.items.lock();
            items[0].created_at -= 3.0 * 86_400.0;
            items[0].updated_at = items[0].created_at;
        }

        let (second, created2) = store
            .add_or_merge(
                "晚上一起去吃了麻辣火锅，点了毛肚和鸭血",
                Some("moment"),
                vec!["火锅".into()],
                false,
                "auto",
                None,
                None,
            )
            .unwrap();
        assert!(
            created2,
            "similar moment on a different day should be kept separately"
        );
        assert_ne!(first.id, second.id);
        assert_eq!(store.list().len(), 2);

        let (third, created3) = store
            .add_or_merge(
                "今晚一起去吃了麻辣火锅，点了毛肚和鸭血",
                Some("moment"),
                vec!["晚餐".into()],
                false,
                "auto",
                None,
                None,
            )
            .unwrap();
        assert!(!created3);
        assert_eq!(third.id, second.id);

        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn build_auto_extract_dialogue_carries_unextracted_turns_and_context() {
        let msg = |id: &str, role: &str, content: &str| ChatMessage {
            id: id.into(),
            role: role.into(),
            content: content.into(),
            created_at: Some(1_764_839_100.0),
            ..ChatMessage::default()
        };
        let thread = vec![
            msg("u1", "user", "我们等下去吃火锅吧"),
            msg("a1", "assistant", "好呀，吃辣的还是不辣的？"),
            msg("u2", "user", "微辣鸳鸯锅"),
            msg("a2", "assistant", "太棒了，那就定微辣鸳鸯锅"),
        ];

        let (incremental, cursor) =
            build_auto_extract_dialogue(&thread, Some("a1"), "微辣鸳鸯锅", "太棒了");
        assert_eq!(cursor.as_deref(), Some("a2"));
        assert!(incremental.contains("【前文参考"));
        assert!(incremental.contains("吃火锅"));
        assert!(incremental.contains("【最新对话"));
        assert!(incremental.contains("微辣鸳鸯锅"));

        let (combined, _) = build_auto_extract_dialogue(&thread, None, "微辣鸳鸯锅", "太棒了");
        assert!(!combined.contains("【前文参考"));
        assert!(combined.contains("我们等下去吃火锅吧"));
        assert!(combined.contains("微辣鸳鸯锅"));
    }

    #[test]
    fn body_keeps_paragraph_breaks() {
        assert_eq!(
            clean_body("  第一段\n\n第二段  \n\n\n第三段  "),
            "第一段\n\n第二段\n\n第三段"
        );
    }

    #[test]
    fn learned_media_round_trips_and_delete_removes_files() {
        let root = std::env::temp_dir().join(format!("flashcat-mem-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let paths = Paths {
            home: root.clone(),
            support: root.clone(),
            logs: root.join("logs"),
        };
        let store = MemoryStore::load(&paths);
        let file = root.join("learn-test.png");
        std::fs::write(&file, b"\x89PNG\r\n\x1a\n").unwrap();
        let (item, created) = store
            .add_learned(
                "一张测试图",
                Some("原文摘录"),
                Some("moment"),
                vec!["测试".into()],
                "tool",
                Some("https://example.com"),
                vec![MemoryMedia {
                    id: "m1".into(),
                    kind: "image".into(),
                    path: file.to_string_lossy().to_string(),
                    mime: "image/png".into(),
                    source_url: "https://example.com/a.png".into(),
                    alt: "test".into(),
                }],
            )
            .unwrap();
        assert!(created);
        assert_eq!(item.body.as_deref(), Some("原文摘录"));
        assert_eq!(item.media.len(), 1);
        assert!(store.find_media("m1").is_some());
        let removed = store.delete(&item.id).unwrap();
        assert_eq!(removed.media.len(), 1);
        assert!(!file.exists());
        assert!(store.find_media("m1").is_none());
        let _ = std::fs::remove_dir_all(&root);
    }
}
