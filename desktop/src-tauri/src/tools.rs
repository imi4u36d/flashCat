// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Built-in working-directory tools executed by the agent loop. Read-only
//! calls run automatically; anything that writes, moves or deletes first emits
//! an approval request and waits for the user. The fence lives in
//! `WorkspaceStore::fenced`, so a tool never receives a path outside the
//! selected directory.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use tokio_util::sync::CancellationToken;

use crate::chat::ToolCall;
use crate::state::AppState;

pub const TOOLBOX_PLUGIN: &str = "com.flashcat.toolbox";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub id: String,
    pub thread_id: String,
    pub turn_id: String,
    pub tool: String,
    pub title: String,
    pub detail: String,
    pub preview: String,
    pub danger: bool,
}

pub fn available(state: &Arc<AppState>, thread_id: &str) -> bool {
    if !state.plugins.is_enabled(TOOLBOX_PLUGIN) {
        return false;
    }
    state.chat.thread_workspace(thread_id).is_some()
}

pub fn definitions() -> Vec<Value> {
    vec![
        tool(
            "fs.list",
            "列出工作目录内一层文件与子目录。path 是相对路径，默认 .。",
            json!({
                "path": {"type": "string", "description": "相对路径，默认 ."}
            }),
            &[],
        ),
        tool(
            "fs.read",
            "读取工作目录内的 UTF-8 文本文件。",
            json!({"path": {"type": "string", "description": "相对路径"}}),
            &["path"],
        ),
        tool(
            "fs.search",
            "递归搜索工作目录内的文本，返回文件、行号与命中行。",
            json!({
                "query": {"type": "string", "description": "搜索词"},
                "path": {"type": "string", "description": "搜索起点，默认 ."}
            }),
            &["query"],
        ),
        tool(
            "fs.write",
            "覆盖或新建文本文件；执行前展示旧内容与新内容并等待用户批准。",
            json!({
                "path": {"type": "string", "description": "相对路径"},
                "content": {"type": "string", "description": "完整文件内容"}
            }),
            &["path", "content"],
        ),
        tool(
            "fs.mkdir",
            "在工作目录内新建目录；执行前等待用户批准。",
            json!({"path": {"type": "string", "description": "相对路径"}}),
            &["path"],
        ),
        tool(
            "fs.copy",
            "复制文件或目录到工作目录内的新路径；不覆盖已有目标。",
            json!({
                "source": {"type": "string", "description": "源相对路径"},
                "destination": {"type": "string", "description": "目标相对路径"}
            }),
            &["source", "destination"],
        ),
        tool(
            "fs.move",
            "移动或重命名文件/目录；执行前等待用户批准。",
            json!({
                "source": {"type": "string", "description": "源相对路径"},
                "destination": {"type": "string", "description": "目标相对路径"}
            }),
            &["source", "destination"],
        ),
        tool(
            "fs.delete",
            "删除文件或目录；删除默认拒绝，非空目录必须 recursive=true。",
            json!({
                "path": {"type": "string", "description": "相对路径"},
                "recursive": {"type": "boolean", "description": "递归删除目录"}
            }),
            &["path"],
        ),
    ]
}

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": properties,
                "required": required
            }
        }
    })
}

pub async fn execute(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace_id: &str,
    call: &ToolCall,
    cancel: &CancellationToken,
) -> String {
    let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
    let result = match call.name.as_str() {
        "fs.list" => do_list(state, workspace_id, &args),
        "fs.read" => do_read(state, workspace_id, &args),
        "fs.search" => do_search(state, workspace_id, &args),
        "fs.write" => do_write(state, thread_id, turn_id, workspace_id, &args, cancel).await,
        "fs.mkdir" => do_mkdir(state, thread_id, turn_id, workspace_id, &args, cancel).await,
        "fs.copy" => do_copy(state, thread_id, turn_id, workspace_id, &args, cancel).await,
        "fs.move" => do_move(state, thread_id, turn_id, workspace_id, &args, cancel).await,
        "fs.delete" => do_delete(state, thread_id, turn_id, workspace_id, &args, cancel).await,
        other => Err(format!("不支持的工具 {other}")),
    };
    let text = match result {
        Ok(text) => text,
        Err(error) => format!("错误：{error}"),
    };
    truncate(&text, 24_000)
}

pub fn pending(state: &Arc<AppState>) -> Vec<ApprovalRequest> {
    state
        .approval_requests
        .lock()
        .values()
        .cloned()
        .collect()
}

pub fn resolve(state: &Arc<AppState>, id: &str, approved: bool) -> bool {
    state.approval_requests.lock().remove(id);
    let sender = state.approvals.lock().remove(id);
    match sender {
        Some(sender) => sender.send(approved).is_ok(),
        None => false,
    }
}

async fn request_approval(
    state: &Arc<AppState>,
    request: ApprovalRequest,
    cancel: &CancellationToken,
) -> bool {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    state
        .approvals
        .lock()
        .insert(request.id.clone(), sender);
    state
        .approval_requests
        .lock()
        .insert(request.id.clone(), request.clone());
    state.emit("tool://approval", request.clone());
    tokio::select! {
        _ = cancel.cancelled() => {
            state.approvals.lock().remove(&request.id);
            state.approval_requests.lock().remove(&request.id);
            false
        }
        result = tokio::time::timeout(Duration::from_secs(300), receiver) => {
            match result {
                Ok(Ok(approved)) => approved,
                _ => {
                    state.approvals.lock().remove(&request.id);
                    state.approval_requests.lock().remove(&request.id);
                    false
                }
            }
        }
    }
}

fn arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str).filter(|value| !value.trim().is_empty())
}

fn arg_bool(args: &Value, key: &str) -> bool {
    args.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn do_list(state: &Arc<AppState>, workspace: &str, args: &Value) -> Result<String, String> {
    let relative = arg(args, "path").unwrap_or(".");
    let path = state.workspaces.fenced(workspace, relative)?;
    if !path.is_dir() {
        return Err(format!("{relative} 不是目录"));
    }
    let mut rows = Vec::new();
    for entry in std::fs::read_dir(&path).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let metadata = entry.metadata().map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if metadata.is_dir() {
            rows.push(format!("{name}/"));
        } else {
            rows.push(format!("{}  {} B", name, metadata.len()));
        }
    }
    rows.sort();
    if rows.is_empty() {
        Ok(format!("{} 是空目录", relative))
    } else {
        Ok(truncate(&rows.join("\n"), 24_000))
    }
}

fn do_read(state: &Arc<AppState>, workspace: &str, args: &Value) -> Result<String, String> {
    let relative = arg(args, "path").ok_or_else(|| "缺少 path".to_string())?;
    let path = state.workspaces.fenced(workspace, relative)?;
    let metadata = std::fs::metadata(&path).map_err(|error| error.to_string())?;
    if metadata.len() > 400_000 {
        return Err(format!("文件超过 400 KB（{} B），读取被拒绝", metadata.len()));
    }
    let bytes = std::fs::read(&path).map_err(|error| error.to_string())?;
    if bytes.iter().take(4096).any(|byte| *byte == 0) {
        return Err("这是二进制文件".into());
    }
    let text = String::from_utf8_lossy(&bytes).to_string();
    let lines = text.lines().count();
    Ok(format!("{text}\n\n[共 {lines} 行]"))
}

fn do_search(state: &Arc<AppState>, workspace: &str, args: &Value) -> Result<String, String> {
    let query = arg(args, "query").ok_or_else(|| "缺少 query".to_string())?;
    let relative = arg(args, "path").unwrap_or(".");
    let root = state.workspaces.fenced(workspace, relative)?;
    let needle = query.to_lowercase();
    let mut hits = Vec::new();
    search_dir(&root, &root, &needle, 0, &mut hits);
    if hits.is_empty() {
        Ok(format!("没有找到 {query}"))
    } else {
        Ok(truncate(&hits.join("\n"), 24_000))
    }
}

fn search_dir(root: &Path, dir: &Path, needle: &str, depth: usize, hits: &mut Vec<String>) {
    if depth > 8 || hits.len() >= 100 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
    children.sort();
    for child in children {
        if hits.len() >= 100 {
            return;
        }
        let name = child.file_name().map(|value| value.to_string_lossy().to_string()).unwrap_or_default();
        if name.starts_with('.')
            || matches!(name.as_str(), "node_modules" | "target" | "build" | "dist" | "__pycache__")
        {
            continue;
        }
        let Ok(metadata) = std::fs::symlink_metadata(&child) else {
            continue;
        };
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            search_dir(root, &child, needle, depth + 1, hits);
            continue;
        }
        if metadata.len() > 2_000_000 {
            continue;
        }
        let Ok(bytes) = std::fs::read(&child) else {
            continue;
        };
        if bytes.iter().take(1024).any(|byte| *byte == 0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (index, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(needle) {
                let relative = child.strip_prefix(root).unwrap_or(&child);
                hits.push(format!(
                    "{}:{}: {}",
                    relative.display(),
                    index + 1,
                    line.trim().chars().take(240).collect::<String>()
                ));
                if hits.len() >= 100 {
                    return;
                }
            }
        }
    }
}

async fn do_write(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let relative = arg(args, "path").ok_or_else(|| "缺少 path".to_string())?;
    let content = args.get("content").and_then(Value::as_str).ok_or_else(|| "缺少 content".to_string())?;
    let path = state.workspaces.fenced(workspace, relative)?;
    let old = std::fs::read_to_string(&path).unwrap_or_default();
    let preview = format!(
        "路径：{relative}\n旧内容 {} 行 · 新内容 {} 行\n\n--- 旧\n{}\n\n+++ 新\n{}",
        old.lines().count(),
        content.lines().count(),
        truncate(&old, 6000),
        truncate(content, 6000)
    );
    if !request_approval(
        state,
        ApprovalRequest {
            id: uuid::Uuid::new_v4().to_string(),
            thread_id: thread_id.to_string(),
            turn_id: turn_id.to_string(),
            tool: "fs.write".into(),
            title: "写入文件".into(),
            detail: relative.to_string(),
            preview,
            danger: false,
        },
        cancel,
    )
    .await
    {
        return Ok("用户拒绝了写入；文件未修改".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(&path, content).map_err(|error| error.to_string())?;
    Ok(format!("已写入 {relative}（{} 字节）", content.len()))
}

async fn do_mkdir(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let relative = arg(args, "path").ok_or_else(|| "缺少 path".to_string())?;
    let path = state.workspaces.fenced(workspace, relative)?;
    if !approve_simple(state, thread_id, turn_id, "fs.mkdir", "新建目录", relative, false, cancel).await {
        return Ok("用户拒绝了新建目录".into());
    }
    std::fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(format!("已创建目录 {relative}"))
}

async fn do_copy(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let source = arg(args, "source").ok_or_else(|| "缺少 source".to_string())?;
    let destination = arg(args, "destination").ok_or_else(|| "缺少 destination".to_string())?;
    let from = state.workspaces.fenced(workspace, source)?;
    let to = state.workspaces.fenced(workspace, destination)?;
    if to.exists() {
        return Err(format!("{destination} 已经存在，不覆盖"));
    }
    let preview = format!("从：{source}\n到：{destination}\n（不覆盖已有目标）");
    if !request_approval(
        state,
        ApprovalRequest {
            id: uuid::Uuid::new_v4().to_string(),
            thread_id: thread_id.to_string(),
            turn_id: turn_id.to_string(),
            tool: "fs.copy".into(),
            title: "复制".into(),
            detail: format!("{source} → {destination}"),
            preview,
            danger: false,
        },
        cancel,
    )
    .await
    {
        return Ok("用户拒绝了复制".into());
    }
    if from.is_dir() {
        copy_dir(&from, &to)?;
    } else {
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::copy(&from, &to).map_err(|error| error.to_string())?;
    }
    Ok(format!("已复制 {source} → {destination}"))
}

async fn do_move(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let source = arg(args, "source").ok_or_else(|| "缺少 source".to_string())?;
    let destination = arg(args, "destination").ok_or_else(|| "缺少 destination".to_string())?;
    let from = state.workspaces.fenced(workspace, source)?;
    let to = state.workspaces.fenced(workspace, destination)?;
    if to.exists() {
        return Err(format!("{destination} 已经存在，不覆盖"));
    }
    let preview = format!("从：{source}\n到：{destination}");
    if !request_approval(
        state,
        ApprovalRequest {
            id: uuid::Uuid::new_v4().to_string(),
            thread_id: thread_id.to_string(),
            turn_id: turn_id.to_string(),
            tool: "fs.move".into(),
            title: "移动".into(),
            detail: format!("{source} → {destination}"),
            preview,
            danger: false,
        },
        cancel,
    )
    .await
    {
        return Ok("用户拒绝了移动".into());
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    if std::fs::rename(&from, &to).is_err() {
        if from.is_dir() {
            copy_dir(&from, &to)?;
            std::fs::remove_dir_all(&from).map_err(|error| error.to_string())?;
        } else {
            std::fs::copy(&from, &to).map_err(|error| error.to_string())?;
            std::fs::remove_file(&from).map_err(|error| error.to_string())?;
        }
    }
    Ok(format!("已移动 {source} → {destination}"))
}

async fn do_delete(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let relative = arg(args, "path").ok_or_else(|| "缺少 path".to_string())?;
    let recursive = arg_bool(args, "recursive");
    let path = state.workspaces.fenced(workspace, relative)?;
    if path == state.workspaces.fenced(workspace, ".")? {
        return Err("不能删除工作目录本身".into());
    }
    if path.is_dir() && !recursive {
        let empty = std::fs::read_dir(&path).map(|mut rows| rows.next().is_none()).unwrap_or(false);
        if !empty {
            return Err("目录不是空的；递归删除需要 recursive=true".into());
        }
    }
    let preview = if path.is_dir() {
        let mut names = Vec::new();
        for entry in std::fs::read_dir(&path).into_iter().flatten().flatten().take(40) {
            names.push(entry.file_name().to_string_lossy().to_string());
        }
        format!("删除目录：{relative}\n包含：{}", names.join(" · "))
    } else {
        format!("删除文件：{relative}")
    };
    if !request_approval(
        state,
        ApprovalRequest {
            id: uuid::Uuid::new_v4().to_string(),
            thread_id: thread_id.to_string(),
            turn_id: turn_id.to_string(),
            tool: "fs.delete".into(),
            title: "删除".into(),
            detail: relative.to_string(),
            preview,
            danger: true,
        },
        cancel,
    )
    .await
    {
        return Ok("用户拒绝了删除；目标仍然存在".into());
    }
    if path.is_dir() {
        std::fs::remove_dir_all(&path).map_err(|error| error.to_string())?;
    } else {
        std::fs::remove_file(&path).map_err(|error| error.to_string())?;
    }
    Ok(format!("已删除 {relative}"))
}

async fn approve_simple(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    tool: &str,
    title: &str,
    relative: &str,
    danger: bool,
    cancel: &CancellationToken,
) -> bool {
    request_approval(
        state,
        ApprovalRequest {
            id: uuid::Uuid::new_v4().to_string(),
            thread_id: thread_id.to_string(),
            turn_id: turn_id.to_string(),
            tool: tool.to_string(),
            title: title.to_string(),
            detail: relative.to_string(),
            preview: format!("{title}：{relative}"),
            danger,
        },
        cancel,
    )
    .await
}

fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|error| error.to_string())?;
    for entry in std::fs::read_dir(from).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let source = entry.path();
        let target = to.join(entry.file_name());
        let metadata = entry.metadata().map_err(|error| error.to_string())?;
        if metadata.is_dir() {
            copy_dir(&source, &target)?;
        } else {
            std::fs::copy(&source, &target).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        text.to_string()
    } else {
        let mut result: String = text.chars().take(limit).collect();
        result.push_str("\n\n…（结果过长，已截断）");
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_definitions_are_openai_shaped() {
        let rows = definitions();
        assert_eq!(rows.len(), 8);
        for row in rows {
            assert_eq!(row["type"], "function");
            assert!(row["function"]["name"].as_str().unwrap().starts_with("fs."));
            assert_eq!(row["function"]["parameters"]["type"], "object");
        }
    }

    #[test]
    fn truncation_keeps_prefix() {
        let text = "x".repeat(100);
        let cut = truncate(&text, 10);
        assert!(cut.starts_with("xxxxxxxxxx"));
        assert!(cut.contains("截断"));
    }
}
