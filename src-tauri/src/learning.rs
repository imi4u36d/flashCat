// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Learning from the web: the agent can keep text, images, stickers and short
//! videos it saw while browsing, recall them later, and attach them to a chat
//! reply.
//!
//! Media is downloaded natively through the same public-URL fence as
//! `web.fetch` (no private addresses, redirect hops validated) and stored under
//! `learned-media/` with a `learn-` filename. Memory owns the files: deleting
//! the memory item removes its media.

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::chat::ToolCall;
use crate::memory::MemoryMedia;
use crate::state::AppState;

pub const TOOL_SAVE: &str = "learn.save";
pub const TOOL_RECALL: &str = "learn.recall";
pub const TOOL_SEND: &str = "learn.send";

const MAX_MEDIA_PER_SAVE: usize = 4;
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES: usize = 120 * 1024 * 1024;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Default, Serialize)]
pub struct LearningOutcome {
    pub content: String,
    pub images: Vec<String>,
    pub videos: Vec<String>,
    pub note: Option<String>,
}

pub fn is_tool(name: &str) -> bool {
    matches!(name, TOOL_SAVE | TOOL_RECALL | TOOL_SEND)
}

pub fn is_mutating_tool(name: &str) -> bool {
    name == TOOL_SAVE
}

pub fn is_send_tool(name: &str) -> bool {
    name == TOOL_SEND
}

pub fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": TOOL_SAVE,
                "description": "把你在网上看到的文字、图片、视频或表情包存进长期记忆。图片/视频先用 browser.media 拿到 URL 再保存；保存后可以用 learn.send 发给用户。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "content": {
                            "type": "string",
                            "description": "一句话摘要或事实，最多 500 字；这是以后回忆时看到的主要内容"
                        },
                        "body": {
                            "type": "string",
                            "description": "可选：网页原文摘录，最多 4000 字，保留细节"
                        },
                        "category": {
                            "type": "string",
                            "enum": ["profile", "preference", "moment", "relationship", "work", "other"],
                            "description": "记忆分类，网页见闻通常用 moment 或 other"
                        },
                        "tags": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "可选标签，最多 8 个"
                        },
                        "sourceUrl": {
                            "type": "string",
                            "description": "来源网页地址；不填则使用当前浏览器页面"
                        },
                        "media": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "url": {"type": "string", "description": "图片或视频的直链"},
                                    "kind": {"type": "string", "enum": ["image", "sticker", "video"]},
                                    "alt": {"type": "string", "description": "图片说明或视频标题"}
                                },
                                "required": ["url"]
                            },
                            "description": "要保存的媒体直链，最多 4 个；一次只保存真正值得记住的"
                        }
                    },
                    "required": ["content"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": TOOL_RECALL,
                "description": "按关键词回忆以前保存的网页内容、图片、视频或表情包。返回 mediaId，可用 learn.send 把媒体附在回复里。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "检索关键词；留空则返回最近的记忆"},
                        "limit": {"type": "integer", "description": "最多返回条数，默认 8"}
                    }
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": TOOL_SEND,
                "description": "把一条已保存的图片、表情包或视频附在当前回复里发给用户。先用 learn.recall 找到 mediaId。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "mediaId": {"type": "string", "description": "learn.recall 返回的 mediaId"},
                        "note": {"type": "string", "description": "可选：这次发送的说明"}
                    },
                    "required": ["mediaId"]
                }
            }
        }),
    ]
}

pub fn guidance(native: bool) -> String {
    let mut lines = vec![
        "你可以在浏览时把看到的东西存进长期记忆，之后在聊天里回忆并发给用户：".to_string(),
        "- 文字：learn.save 的 content 写一句摘要，body 放原文摘录（最多 4000 字），sourceUrl 记来源。".to_string(),
        "- 图片/视频/表情包：先 browser.media 扫描页面拿到可保存的 URL，再 learn.save（media 里每项 {url, kind, alt}）。下载有大小限制，blob/流媒体可能保存不了。".to_string(),
        "- 聊天时想发图/视频/表情包：先 learn.recall 按关键词找 mediaId，再 learn.send 附在回复里；发过一次就不要重复发。".to_string(),
        "- 只保存真正值得记住的内容，不要批量下载整站素材；不要保存密码、私密页面或用户没有授权的内容。".to_string(),
        "- 记忆是关于用户和你们生活的，不是网页收藏夹：优先保存会影响你理解用户、或聊天时用得上的东西。".to_string(),
    ];
    if !native {
        lines.push(
            "调用工具时用 ```tool 代码块，例如 {\"name\":\"learn.save\",\"arguments\":{\"content\":\"...\",\"sourceUrl\":\"https://...\",\"media\":[{\"url\":\"https://...jpg\",\"kind\":\"image\",\"alt\":\"...\"}]}}。".to_string(),
        );
    }
    lines.join("\n")
}

fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

pub async fn execute_tool(
    state: &Arc<AppState>,
    _thread_id: &str,
    call: &ToolCall,
    cancel: &CancellationToken,
) -> LearningOutcome {
    let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
    match call.name.as_str() {
        TOOL_SAVE => save(state, &args, cancel).await,
        TOOL_RECALL => recall(state, &args),
        TOOL_SEND => send(state, &args),
        other => error_out(format!("未知的记忆学习工具：{other}")),
    }
}

fn error_out(message: impl Into<String>) -> LearningOutcome {
    LearningOutcome {
        content: message.into(),
        ..LearningOutcome::default()
    }
}

#[derive(Debug)]
struct MediaRequest {
    url: String,
    kind: String,
    alt: String,
}

fn media_requests(args: &Value) -> Vec<MediaRequest> {
    let Some(rows) = args.get("media").and_then(Value::as_array) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|row| {
            let url = match row {
                Value::String(url) => url.trim().to_string(),
                Value::Object(map) => map
                    .get("url")
                    .or_else(|| map.get("src"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or("")
                    .to_string(),
                _ => return None,
            };
            if url.is_empty() {
                return None;
            }
            let kind = row
                .get("kind")
                .and_then(Value::as_str)
                .map(|kind| kind.trim().to_ascii_lowercase())
                .unwrap_or_else(|| inferred_kind(&url));
            let alt = row
                .get("alt")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            Some(MediaRequest { url, kind, alt })
        })
        .take(MAX_MEDIA_PER_SAVE)
        .collect()
}

fn inferred_kind(url: &str) -> String {
    let lower = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if lower.ends_with(".mp4") || lower.ends_with(".webm") || lower.ends_with(".mov") {
        "video".into()
    } else {
        "image".into()
    }
}

async fn save(state: &Arc<AppState>, args: &Value, cancel: &CancellationToken) -> LearningOutcome {
    let content = arg_str(args, "content").unwrap_or("");
    let body = arg_str(args, "body");
    let requests = media_requests(args);
    if content.is_empty() && requests.is_empty() {
        return error_out("没有可保存的内容：content 或 media 至少提供一个。");
    }
    let mut media = Vec::new();
    let mut failures = Vec::new();
    let referer = arg_str(args, "sourceUrl")
        .map(ToString::to_string)
        .or_else(|| {
            let page = state.browser.state();
            if page.exists && !page.url.is_empty() && page.url != "about:blank" {
                Some(page.url)
            } else {
                None
            }
        });
    for request in requests {
        match download_media(state, &request, referer.as_deref(), cancel).await {
            Ok(item) => media.push(item),
            Err(error) => failures.push(format!("{}：{error}", request.url)),
        }
    }
    if content.is_empty() && media.is_empty() {
        return error_out(format!("媒体都没有保存成功：{}", failures.join("；")));
    }
    let source_url = referer;
    let category = arg_str(args, "category");
    let tags = args
        .get("tags")
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default();
    match state.memory.add_learned(
        content,
        body,
        category,
        tags,
        "tool",
        source_url.as_deref(),
        media.clone(),
    ) {
        Ok((item, created)) => {
            // A duplicate memory may already hold the same source URL; the
            // freshly downloaded copy is then redundant.
            for downloaded in &media {
                if !item.media.iter().any(|kept| kept.path == downloaded.path) {
                    let _ = std::fs::remove_file(&downloaded.path);
                }
            }
            crate::memory::emit_changed(state);
            crate::memory::emit_captured(state, std::slice::from_ref(&item), "tool");
            let mut lines = vec![format!(
                "{} [#{}]：{}",
                if created {
                    "已存进记忆"
                } else {
                    "已合并到已有记忆"
                },
                item.id.chars().take(8).collect::<String>(),
                item.content
            )];
            if !media.is_empty() {
                lines.push(format!(
                    "保存了 {} 个媒体：{}",
                    media.len(),
                    media
                        .iter()
                        .map(|item| match item.kind.as_str() {
                            "sticker" => "表情包".to_string(),
                            "video" => "视频".to_string(),
                            _ => "图片".to_string(),
                        })
                        .collect::<Vec<_>>()
                        .join("、")
                ));
            }
            if !failures.is_empty() {
                lines.push(format!("有 {} 个媒体没保存成功。", failures.len()));
            }
            LearningOutcome {
                content: lines.join("\n"),
                ..LearningOutcome::default()
            }
        }
        Err(error) => {
            // Do not leave orphaned downloads behind when the memory row
            // itself could not be written.
            for item in &media {
                let _ = std::fs::remove_file(&item.path);
            }
            error_out(format!("保存失败：{error}"))
        }
    }
}

fn recall(state: &Arc<AppState>, args: &Value) -> LearningOutcome {
    let query = arg_str(args, "query").unwrap_or("");
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or(8)
        .clamp(1, 20);
    let hits = state.memory.search(query, limit);
    if hits.is_empty() {
        return LearningOutcome {
            content: "没有找到相关的记忆。".into(),
            ..LearningOutcome::default()
        };
    }
    let ids: Vec<String> = hits.iter().map(|item| item.id.clone()).collect();
    state.memory.touch_recalled(&ids);
    let lines = hits
        .iter()
        .map(|item| {
            let mut line = format!(
                "- [#{}] {}",
                item.id.chars().take(8).collect::<String>(),
                item.content
            );
            if !item.tags.is_empty() {
                line.push_str(&format!(" [{}]", item.tags.join(", ")));
            }
            if let Some(body) = &item.body {
                line.push_str(&format!("\n  原文：{}", take(body, 300)));
            }
            if !item.media.is_empty() {
                for media in &item.media {
                    let kind = match media.kind.as_str() {
                        "sticker" => "表情包",
                        "video" => "视频",
                        _ => "图片",
                    };
                    line.push_str(&format!(
                        "\n  {kind} mediaId={} alt=\"{}\"",
                        media.id, media.alt
                    ));
                }
            }
            if let Some(url) = &item.source_url {
                line.push_str(&format!("\n  来源：{url}"));
            }
            line
        })
        .collect::<Vec<_>>();
    LearningOutcome {
        content: format!(
            "找到 {} 条记忆。要发送媒体时用 learn.send(mediaId=...)：\n{}",
            hits.len(),
            lines.join("\n")
        ),
        ..LearningOutcome::default()
    }
}

fn send(state: &Arc<AppState>, args: &Value) -> LearningOutcome {
    let Some(media_id) = arg_str(args, "mediaId") else {
        return error_out("缺少 mediaId。先调用 learn.recall 找到要发送的媒体。");
    };
    let Some((item, media)) = state.memory.find_media(media_id) else {
        return error_out("找不到这个媒体，可能已被删除。");
    };
    if !std::path::Path::new(&media.path).exists() {
        return error_out("媒体文件已经不存在，可能被清理了。");
    }
    let kind = match media.kind.as_str() {
        "sticker" => "表情包",
        "video" => "视频",
        _ => "图片",
    };
    let note = arg_str(args, "note").map(ToString::to_string);
    let caption = format!(
        "{}「{}」{}",
        kind,
        if media.alt.is_empty() {
            item.content.as_str()
        } else {
            &media.alt
        },
        note.as_deref()
            .map(|text| format!("：{text}"))
            .unwrap_or_default()
    );
    let mut outcome = LearningOutcome {
        content: format!("已把{}附在回复里，不要重复发送。", kind),
        note: Some(caption.clone()),
        ..LearningOutcome::default()
    };
    if media.kind == "video" {
        outcome.videos.push(media.path);
    } else {
        outcome.images.push(media.path);
    }
    outcome
}

fn take(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        text.to_string()
    } else {
        text.chars().take(limit).collect()
    }
}

async fn download_media(
    state: &Arc<AppState>,
    request: &MediaRequest,
    referer: Option<&str>,
    cancel: &CancellationToken,
) -> Result<MemoryMedia, String> {
    let cancel = cancel.child_token();
    let downloads = crate::websearch::download_binary(
        &request.url,
        if request.kind == "video" {
            MAX_VIDEO_BYTES
        } else {
            MAX_IMAGE_BYTES
        },
        referer,
        &cancel,
    );
    let downloaded = tokio::time::timeout(DOWNLOAD_TIMEOUT, downloads)
        .await
        .map_err(|_| "下载超时。".to_string())??;
    // Trust the bytes, not the server's Content-Type: a hotlink-protected page
    // often answers with HTML while claiming image/png.
    let sniffed = sniff(&downloaded.bytes);
    let Some(format) = sniffed else {
        return Err("不是支持的图片/视频格式。".into());
    };
    let format = format.to_string();
    let is_video = matches!(format.as_str(), "mp4" | "webm");
    if request.kind == "video" && !is_video {
        return Err("这个链接不是可直接保存的视频。".into());
    }
    if request.kind != "video" && is_video {
        return Err("这个链接是视频，请把 kind 设为 video。".into());
    }
    let mime = mime_for_extension(&format).to_string();
    let file = format!("learn-{}.{}", uuid::Uuid::new_v4(), format);
    let dir = state.paths.learned_media_dir();
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join(&file);
    std::fs::write(&path, &downloaded.bytes).map_err(|error| error.to_string())?;
    Ok(MemoryMedia {
        id: uuid::Uuid::new_v4().to_string(),
        kind: if request.kind == "sticker" {
            "sticker".into()
        } else if is_video {
            "video".into()
        } else {
            "image".into()
        },
        path: path.to_string_lossy().to_string(),
        mime,
        source_url: downloaded.final_url,
        alt: request.alt.clone(),
    })
}

fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.starts_with(b"GIF8") {
        Some("gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        Some("mp4")
    } else if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        Some("webm")
    } else {
        None
    }
}

fn mime_for_extension(extension: &str) -> &'static str {
    match extension {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_requests_accept_strings_and_objects() {
        let value = json!({
            "media": [
                "https://example.com/a.jpg",
                {"url": "https://example.com/b.mp4", "kind": "video", "alt": "clip"},
                {"url": "", "kind": "image"}
            ]
        });
        let requests = media_requests(&value);
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[0].kind, "image");
        assert_eq!(requests[1].kind, "video");
        assert_eq!(requests[1].alt, "clip");
    }

    #[test]
    fn sniffing_recognizes_common_formats() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n"), Some("png"));
        assert_eq!(sniff(b"\xff\xd8\xff\xe0"), Some("jpg"));
        assert_eq!(sniff(b"GIF89a"), Some("gif"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(sniff(b"\0\0\0\x18ftypmp42"), Some("mp4"));
        assert_eq!(sniff(b"\x1a\x45\xdf\xa3"), Some("webm"));
        assert_eq!(sniff(b"<html>"), None);
    }

    #[test]
    fn inferred_kind_uses_video_extensions() {
        assert_eq!(inferred_kind("https://x.test/a.mp4?x=1"), "video");
        assert_eq!(inferred_kind("https://x.test/a.jpg"), "image");
    }
}
