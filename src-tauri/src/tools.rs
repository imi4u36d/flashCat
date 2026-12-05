// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Built-in working-directory tools executed by the agent loop. Read-only
//! calls run automatically; anything that writes, moves or deletes first emits
//! an approval request and waits for the user, unless the conversation's
//! permission mode covers it (`permissions.rs`). The fence lives in
//! `WorkspaceStore::fenced`, so a tool never receives a path outside the
//! selected directory.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use regex::Regex;
use serde::Serialize;
use serde_json::{json, Map, Value};

use tokio_util::sync::CancellationToken;

use crate::chat::ToolCall;
use crate::permissions::PermissionMode;
use crate::state::AppState;
use crate::toolbox::{ToolDefinition, ToolStep};

#[allow(dead_code)]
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

/// The toolbox is usable when an agent-tools plugin is enabled. Filesystem
/// recipes additionally need a bound workspace; `web.*` recipes do not, so
/// plain conversations still get search and page reading.
pub fn available(state: &AppState) -> bool {
    state.plugins.has_enabled_agent_tools() && state.toolbox.available()
}

pub fn definitions(state: &AppState, workspace: bool) -> Vec<Value> {
    let tools: Vec<ToolDefinition> = state
        .toolbox
        .enabled_tools()
        .into_iter()
        .filter(|tool| workspace || crate::toolbox::workspace_free(tool))
        .collect();
    definitions_for(&tools)
}

pub fn definitions_for(tools: &[crate::toolbox::ToolDefinition]) -> Vec<Value> {
    tools
        .iter()
        .map(|definition| {
            let mut properties = serde_json::Map::new();
            let mut required = Vec::new();
            for parameter in &definition.parameters {
                let mut schema = json!({
                    "type": parameter.kind,
                    "description": parameter.detail,
                });
                if parameter.kind == "object" {
                    schema["additionalProperties"] = json!(true);
                }
                if let Some(default) = parameter.default_value.as_ref() {
                    schema["default"] = match parameter.kind.as_str() {
                        "integer" => default
                            .parse::<i64>()
                            .map(|value| json!(value))
                            .unwrap_or_else(|_| json!(default)),
                        "boolean" => json!(default.eq_ignore_ascii_case("true")),
                        _ => json!(default),
                    };
                }
                properties.insert(parameter.name.clone(), schema);
                if parameter.required {
                    required.push(parameter.name.clone());
                }
            }
            json!({
                "type": "function",
                "function": {
                    "name": definition.id,
                    "description": definition.summary,
                    "parameters": {
                        "type": "object",
                        "properties": properties,
                        "required": required
                    }
                }
            })
        })
        .collect()
}

/// The one system-prompt block that tells an agent what it may do. It is always
/// injected while tools are allowed: `native` only decides whether the engine
/// also receives a `tools` schema, so an engine without `tool-use` still gets
/// the catalog and the ```tool wire format (see `text_tools::parse`).
pub fn guidance(
    state: &AppState,
    workspace: Option<&str>,
    native: bool,
    mode: PermissionMode,
) -> String {
    let tools: Vec<ToolDefinition> = state
        .toolbox
        .enabled_tools()
        .into_iter()
        .filter(|tool| workspace.is_some() || crate::toolbox::workspace_free(tool))
        .collect();
    guidance_inner(&tools, workspace, native, mode)
}

#[cfg(test)]
pub fn guidance_for(
    tools: &[ToolDefinition],
    workspace: &str,
    native: bool,
    mode: PermissionMode,
) -> String {
    guidance_inner(tools, Some(workspace), native, mode)
}

fn guidance_inner(
    tools: &[ToolDefinition],
    workspace: Option<&str>,
    native: bool,
    mode: PermissionMode,
) -> String {
    let mut lines = match workspace {
        Some(workspace) => vec![
            format!("你正在工作目录「{workspace}」里工作。文件工具只能访问这个目录。"),
            approval_line(mode),
        ],
        None => vec![
            "当前对话没有绑定工作目录，只有联网工具可用。".to_string(),
            "联网搜索和读取网页是只读操作；搜索词和网页地址会发送到外部服务。".to_string(),
        ],
    };
    if !native {
        lines.push("每次只输出一个 ```tool 代码块，JSON 使用双引号：".to_string());
        let example = if workspace.is_some() {
            "{\"name\":\"fs.list\",\"arguments\":{\"path\":\".\"}}"
        } else {
            "{\"name\":\"web.search\",\"arguments\":{\"query\":\"今天的新闻\"}}"
        };
        lines.push(format!("```tool\n{example}\n```"));
    }
    lines.push("可用工具：".to_string());
    for tool in tools {
        let inputs = tool
            .parameters
            .iter()
            .map(|parameter| {
                format!(
                    "{}:{}{}",
                    parameter.name,
                    parameter.kind,
                    if parameter.required { "" } else { "?" }
                )
            })
            .collect::<Vec<_>>()
            .join(", ");
        lines.push(format!(
            "- {} — {}{}",
            tool.id,
            tool.summary,
            if inputs.is_empty() {
                String::new()
            } else {
                format!("（{inputs}）")
            }
        ));
    }
    if tools.iter().any(|tool| tool.meta_action.is_some()) {
        lines.push(
            "用户要求新建、修改或删除工具时，使用 tool.create / tool.update / tool.delete。工具定义是 JSON；steps 只允许 fs.list/read/search/write/copy/move/mkdir/delete、filter.extensions、template，不能把 tool.* 写进 steps。修改要提交完整定义，并等待用户批准。".to_string(),
        );
        lines.push(
            "工具定义示例：{\"id\":\"todo\",\"title\":\"找 TODO\",\"summary\":\"在当前目录搜索 TODO。\",\"parameters\":[{\"name\":\"path\",\"type\":\"string\"}],\"steps\":[{\"operation\":\"fs.search\",\"arguments\":{\"query\":\"TODO\",\"path\":\"{{path}}\"},\"output\":\"hits\"}]}".to_string(),
        );
    }
    lines.join("\n")
}

/// The one line that tells the model when a tool call pauses for the user. It
/// has to match `request_approval`, or the model stops to ask for permission
/// the app would never request (or the other way round).
fn approval_line(mode: PermissionMode) -> String {
    match mode {
        PermissionMode::Default => {
            "写入、移动、删除文件前会请用户确认；被拒绝后不要重复请求。".to_string()
        }
        PermissionMode::Autonomous => "本对话是自主模式：写入、新建、复制、移动文件会直接执行，不必先征求同意；删除文件或工具前仍会请用户确认，被拒绝后不要重复请求。".to_string(),
        PermissionMode::Full => "本对话是完全权限模式：写入、移动、删除文件都会直接执行，不必先征求同意。删除不可恢复，只在用户明确要求时删除。".to_string(),
    }
}

pub async fn execute(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: Option<&str>,
    call: &ToolCall,
    cancel: &CancellationToken,
) -> String {
    let Some(definition) = state.toolbox.tool(&call.name) else {
        return crate::toolbox::refusal(state, &call.name);
    };
    if !definition.enabled || !state.plugins.has_enabled_agent_tools() {
        return crate::toolbox::refusal(state, &call.name);
    }
    if workspace.is_none() && !crate::toolbox::workspace_free(&definition) {
        return "当前对话没有绑定工作目录，文件工具不可用。".into();
    }
    let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
    let text = if let Some(action) = definition.meta_action.as_deref() {
        execute_meta(state, thread_id, turn_id, call, action, &args, cancel).await
    } else {
        execute_recipe(
            state,
            thread_id,
            turn_id,
            workspace.unwrap_or_default(),
            call,
            &definition,
            &args,
            cancel,
        )
        .await
    };
    match text {
        Ok(text) => truncate(&text, 24_000),
        Err(error) => format!("错误：{error}"),
    }
}

async fn execute_builtin(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    name: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    match name {
        "fs.list" => do_list(state, workspace, args),
        "fs.read" => do_read(state, workspace, args),
        "fs.search" => do_search(state, workspace, args),
        "fs.stat" => do_stat(state, workspace, args),
        "fs.write" => do_write(state, thread_id, turn_id, workspace, args, cancel).await,
        "fs.mkdir" => do_mkdir(state, thread_id, turn_id, workspace, args, cancel).await,
        "fs.copy" => do_copy(state, thread_id, turn_id, workspace, args, cancel).await,
        "fs.move" => do_move(state, thread_id, turn_id, workspace, args, cancel).await,
        "fs.delete" => do_delete(state, thread_id, turn_id, workspace, args, cancel).await,
        "web.search" => {
            let query = arg(args, "query").ok_or_else(|| "缺少搜索词。".to_string())?;
            let count = arg_usize(args, "count", 6);
            crate::websearch::search(query, count, cancel).await
        }
        "web.fetch" => {
            let url = arg(args, "url").ok_or_else(|| "缺少网址。".to_string())?;
            crate::websearch::fetch(url, cancel).await
        }
        other => Err(format!("不支持的工具 {other}")),
    }
}

async fn execute_meta(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    call: &ToolCall,
    action: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    match action {
        "list" => {
            let rows: Vec<String> = state
                .toolbox
                .tools()
                .into_iter()
                .map(|tool| {
                    let status = if tool.enabled { "启用" } else { "停用" };
                    let inputs = tool
                        .parameters
                        .iter()
                        .map(|parameter| format!("{}: {}", parameter.name, parameter.kind))
                        .collect::<Vec<_>>()
                        .join(", ");
                    format!(
                        "{} · {} · {}{}",
                        tool.id,
                        tool.title,
                        status,
                        if inputs.is_empty() {
                            String::new()
                        } else {
                            format!(" · {inputs}")
                        }
                    )
                })
                .collect();
            Ok(if rows.is_empty() {
                "工具箱是空的。".into()
            } else {
                rows.join("\n")
            })
        }
        "get" => {
            let id = arg(args, "id").ok_or_else(|| "缺少有效的工具 id。".to_string())?;
            let tool = state
                .toolbox
                .tool(id)
                .ok_or_else(|| format!("找不到工具 {id}"))?;
            Ok(pretty_json(&tool))
        }
        "create" | "update" => {
            let mut definition = decode_definition(args.get("definition"))?;
            if action == "update" {
                definition.id = arg(args, "id")
                    .ok_or_else(|| "缺少要修改的工具 id。".to_string())?
                    .to_string();
            }
            let verb = if action == "create" {
                "创建"
            } else {
                "修改"
            };
            let approved = request_approval(
                state,
                ApprovalRequest {
                    id: uuid::Uuid::new_v4().to_string(),
                    thread_id: thread_id.to_string(),
                    turn_id: turn_id.to_string(),
                    tool: call.name.clone(),
                    title: format!("{verb}工具？"),
                    detail: if definition.id.is_empty() {
                        "自动生成 id".into()
                    } else {
                        definition.id.clone()
                    },
                    preview: human_preview(&definition),
                    danger: false,
                },
                cancel,
            )
            .await;
            if !approved {
                return Ok(format!("用户拒绝{verb}工具。"));
            }
            if action == "create" {
                let created = state.toolbox.create(definition)?;
                state.emit("toolbox://changed", crate::toolbox::view(state));
                Ok(format!("已创建工具 {}。", created.id))
            } else {
                let updated = state.toolbox.update(definition)?;
                state.emit("toolbox://changed", crate::toolbox::view(state));
                Ok(format!(
                    "已保存工具 {} 的 v{}。",
                    updated.id, updated.revision
                ))
            }
        }
        "delete" => {
            let id = arg(args, "id").ok_or_else(|| "缺少有效的工具 id。".to_string())?;
            let tool = state
                .toolbox
                .tool(id)
                .ok_or_else(|| format!("找不到工具 {id}"))?;
            let approved = request_approval(
                state,
                ApprovalRequest {
                    id: uuid::Uuid::new_v4().to_string(),
                    thread_id: thread_id.to_string(),
                    turn_id: turn_id.to_string(),
                    tool: call.name.clone(),
                    title: "删除工具？".into(),
                    detail: tool.id.clone(),
                    preview: format!(
                        "{}\n{}\n步骤 {} 个",
                        tool.id,
                        tool.summary,
                        tool.steps.len()
                    ),
                    danger: true,
                },
                cancel,
            )
            .await;
            if !approved {
                return Ok("用户拒绝删除工具。".into());
            }
            state.toolbox.delete(id)?;
            state.emit("toolbox://changed", crate::toolbox::view(state));
            Ok(format!("已删除工具 {id}。"))
        }
        "test" => {
            let id = arg(args, "id").ok_or_else(|| "缺少有效的工具 id。".to_string())?;
            let tool = state
                .toolbox
                .tool(id)
                .ok_or_else(|| format!("找不到工具 {id}"))?;
            crate::toolbox::validate(&tool)?;
            let steps = if tool.steps.is_empty() {
                "元工具，无配方步骤。".to_string()
            } else {
                tool.steps
                    .iter()
                    .map(|step| {
                        format!(
                            "{} → {}",
                            step.operation,
                            step.output.as_deref().unwrap_or("结果")
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(" · ")
            };
            Ok(format!("{} 校验通过：{steps}", tool.title))
        }
        other => Err(format!("未知的工具管理动作：{other}")),
    }
}

fn decode_definition(raw: Option<&Value>) -> Result<ToolDefinition, String> {
    let value = match raw {
        Some(Value::Object(_)) => raw.cloned().unwrap_or(Value::Null),
        Some(Value::String(text)) => {
            serde_json::from_str(text).map_err(|_| "definition 必须是合法 JSON。".to_string())?
        }
        _ => return Err("definition 必须是 JSON 对象。".into()),
    };
    serde_json::from_value::<ToolDefinition>(value)
        .map_err(|error| format!("工具定义无法解析：{error}"))
}

fn pretty_json(value: &impl Serialize) -> String {
    serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".into())
}

fn human_preview(tool: &ToolDefinition) -> String {
    let inputs = if tool.parameters.is_empty() {
        "无".to_string()
    } else {
        tool.parameters
            .iter()
            .map(|parameter| {
                format!(
                    "{}: {}{}",
                    parameter.name,
                    parameter.kind,
                    if parameter.required {
                        "（必填）"
                    } else {
                        ""
                    }
                )
            })
            .collect::<Vec<_>>()
            .join("、")
    };
    let steps = if tool.steps.is_empty() {
        "无".to_string()
    } else {
        tool.steps
            .iter()
            .enumerate()
            .map(|(index, step)| format!("{}. {} {:?}", index + 1, step.operation, step.arguments))
            .collect::<Vec<_>>()
            .join("\n")
    };
    format!(
        "{}\n{}\n\n输入：{}\n步骤：\n{}",
        tool.title, tool.summary, inputs, steps
    )
}

#[allow(clippy::too_many_arguments)]
async fn execute_recipe(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: &str,
    _call: &ToolCall,
    definition: &ToolDefinition,
    raw: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let mut inputs: Map<String, Value> = raw.as_object().cloned().unwrap_or_default();
    for parameter in &definition.parameters {
        if inputs.get(&parameter.name).is_some() {
            continue;
        }
        if let Some(default) = parameter.default_value.as_ref() {
            inputs.insert(
                parameter.name.clone(),
                if parameter.kind == "boolean" {
                    json!(default.eq_ignore_ascii_case("true"))
                } else {
                    json!(default)
                },
            );
        }
    }
    for parameter in &definition.parameters {
        if parameter.required
            && inputs
                .get(&parameter.name)
                .map(Value::is_null)
                .unwrap_or(true)
        {
            return Err(format!("缺少参数：{}", parameter.name));
        }
    }
    let dry_run = inputs
        .get("dryRun")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let variables = inputs.clone();
    let mut outputs: BTreeMap<String, Value> = BTreeMap::new();
    let mut logs: Vec<String> = Vec::new();

    for step in &definition.steps {
        if let Some(for_each) = step.for_each.as_deref().filter(|value| !value.is_empty()) {
            let source = outputs
                .get(for_each)
                .and_then(Value::as_array)
                .ok_or_else(|| {
                    format!(
                        "步骤 {} 的 forEach 没有文件列表：{for_each}",
                        step.operation
                    )
                })?;
            let mut collected = Vec::new();
            for entry in source.iter().take(200) {
                let mut local = variables.clone();
                local.insert("item".into(), entry.clone());
                let arguments = resolve_step_arguments(step, &local, definition)?;
                if dry_run && is_write(&step.operation) {
                    collected.push(format!("预览：{} {:?}", step.operation, arguments));
                    continue;
                }
                let result = execute_builtin(
                    state,
                    thread_id,
                    turn_id,
                    workspace,
                    &step.operation,
                    &Value::Object(arguments),
                    cancel,
                )
                .await?;
                collected.push(result);
            }
            if let Some(output) = step.output.as_deref().filter(|value| !value.is_empty()) {
                outputs.insert(output.into(), json!(collected));
            }
            logs.extend(collected);
            continue;
        }

        if step.operation == "filter.extensions" {
            let from = step
                .arguments
                .get("from")
                .ok_or_else(|| "filter.extensions 缺少 from".to_string())?;
            let source = outputs
                .get(from)
                .and_then(Value::as_array)
                .ok_or_else(|| "filter.extensions 引用的输出不存在。".to_string())?;
            let extensions: BTreeSet<String> = step
                .arguments
                .get("extensions")
                .map(|value| value.split(','))
                .into_iter()
                .flatten()
                .map(|value| value.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|value| !value.is_empty())
                .collect();
            let filtered: Vec<Value> = source
                .iter()
                .filter(|entry| {
                    entry.get("isDirectory").and_then(Value::as_bool) != Some(true)
                        && (extensions.is_empty()
                            || entry
                                .get("ext")
                                .and_then(Value::as_str)
                                .map(|ext| extensions.contains(ext))
                                .unwrap_or(false))
                })
                .cloned()
                .collect();
            if let Some(output) = step.output.as_deref().filter(|value| !value.is_empty()) {
                outputs.insert(output.into(), json!(filtered));
            }
            logs.push(format!("筛选 {from}：{} 项", filtered.len()));
            continue;
        }
        if step.operation == "template" {
            let raw_text = step
                .arguments
                .get("text")
                .or_else(|| step.arguments.values().next())
                .cloned()
                .unwrap_or_default();
            let text = resolve_template(&raw_text, &variables)?;
            if let Some(output) = step.output.as_deref().filter(|value| !value.is_empty()) {
                outputs.insert(output.into(), json!(text));
            }
            logs.push(text);
            continue;
        }
        if step.operation == "fs.list" {
            let relative = step
                .arguments
                .get("path")
                .map(|value| resolve_template(value, &variables))
                .transpose()?
                .unwrap_or_else(|| ".".into());
            let entries = list_entries(state, workspace, &relative)?;
            let objects: Vec<Value> = entries
                .iter()
                .map(|entry| {
                    json!({
                        "name": entry.name,
                        "path": entry.path,
                        "ext": entry.ext,
                        "isDirectory": entry.is_directory,
                        "size": entry.size,
                    })
                })
                .collect();
            if let Some(output) = step.output.as_deref().filter(|value| !value.is_empty()) {
                outputs.insert(output.into(), json!(objects));
            }
            logs.push(if entries.is_empty() {
                format!("目录为空。{relative}")
            } else {
                entries
                    .iter()
                    .map(|entry| {
                        if entry.is_directory {
                            format!("[dir] {}/", entry.name)
                        } else {
                            format!("[file] {}", entry.name)
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            });
            continue;
        }

        let arguments = resolve_step_arguments(step, &variables, definition)?;
        if dry_run && is_write(&step.operation) {
            let preview = format!("预览：{} {:?}", step.operation, arguments);
            if let Some(output) = step.output.as_deref().filter(|value| !value.is_empty()) {
                outputs.insert(output.into(), json!(preview));
            }
            logs.push(preview);
            continue;
        }
        let result = execute_builtin(
            state,
            thread_id,
            turn_id,
            workspace,
            &step.operation,
            &Value::Object(arguments),
            cancel,
        )
        .await?;
        if let Some(output) = step.output.as_deref().filter(|value| !value.is_empty()) {
            outputs.insert(output.into(), json!(result));
        }
        logs.push(result);
    }

    let content = logs
        .into_iter()
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    if content.is_empty() {
        Ok(format!("{} 完成。", definition.title))
    } else if content.chars().count() > 12_000 {
        Ok(format!(
            "{}\n…（截断）",
            content.chars().take(12_000).collect::<String>()
        ))
    } else {
        Ok(content)
    }
}

fn is_write(operation: &str) -> bool {
    crate::toolbox::WRITE_OPERATIONS.contains(&operation)
}

fn resolve_step_arguments(
    step: &ToolStep,
    variables: &Map<String, Value>,
    definition: &ToolDefinition,
) -> Result<Map<String, Value>, String> {
    let mut resolved = Map::new();
    for (key, raw) in &step.arguments {
        let value = resolve_template(raw, variables)?;
        let boolean_parameter = definition
            .parameters
            .iter()
            .any(|parameter| parameter.name == *key && parameter.kind == "boolean");
        if (boolean_parameter || key == "recursive")
            && (value.eq_ignore_ascii_case("true") || value.eq_ignore_ascii_case("false"))
        {
            resolved.insert(key.clone(), json!(value.eq_ignore_ascii_case("true")));
            continue;
        }
        resolved.insert(key.clone(), json!(value));
    }
    Ok(resolved)
}

fn resolve_template(template: &str, variables: &Map<String, Value>) -> Result<String, String> {
    let Ok(pattern) = Regex::new(r"\{\{\s*([A-Za-z0-9_.]+)\s*\}\}") else {
        return Ok(template.to_string());
    };
    let mut result = template.to_string();
    for capture in pattern
        .captures_iter(template)
        .collect::<Vec<_>>()
        .iter()
        .rev()
    {
        let whole = capture.get(0).unwrap();
        let token = capture.get(1).unwrap().as_str();
        let value = lookup_token(token, variables).ok_or_else(|| format!("缺少变量：{token}"))?;
        result.replace_range(whole.range(), &value_as_string(&value));
    }
    Ok(result)
}

fn lookup_token(token: &str, variables: &Map<String, Value>) -> Option<Value> {
    let mut parts = token.split('.');
    let first = parts.next()?;
    let mut value = variables.get(first)?.clone();
    for part in parts {
        value = value.as_object()?.get(part)?.clone();
    }
    Some(value)
}

fn value_as_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Bool(flag) => {
            if *flag {
                "true".into()
            } else {
                "false".into()
            }
        }
        Value::Number(number) => number.to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

pub fn pending(state: &Arc<AppState>) -> Vec<ApprovalRequest> {
    state.approval_requests.lock().values().cloned().collect()
}

pub fn resolve(state: &Arc<AppState>, id: &str, approved: bool) -> bool {
    state.approval_requests.lock().remove(id);
    let sender = state.approvals.lock().remove(id);
    match sender {
        Some(sender) => sender.send(approved).is_ok(),
        None => false,
    }
}

pub(crate) async fn request_approval(
    state: &Arc<AppState>,
    request: ApprovalRequest,
    cancel: &CancellationToken,
) -> bool {
    // The conversation's permission mode decides first. A request it covers
    // runs as if the user had allowed it, and nothing is registered: there is
    // no dialog to show and nothing left to time out or cancel.
    let mode = state.chat.thread_permission(&request.thread_id);
    if mode.auto_approves(request.danger) {
        return true;
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    state.approvals.lock().insert(request.id.clone(), sender);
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
    args.get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
}

fn arg_bool(args: &Value, key: &str) -> bool {
    args.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn arg_usize(args: &Value, key: &str, fallback: usize) -> usize {
    args.get(key)
        .and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.as_str().and_then(|text| text.parse().ok()))
        })
        .map(|value| value as usize)
        .unwrap_or(fallback)
}

#[derive(Debug, Clone)]
struct WorkspaceEntry {
    name: String,
    path: String,
    ext: String,
    is_directory: bool,
    size: u64,
}

fn list_entries(
    state: &Arc<AppState>,
    workspace: &str,
    relative: &str,
) -> Result<Vec<WorkspaceEntry>, String> {
    let path = state.workspaces.fenced(workspace, relative)?;
    if !path.is_dir() {
        return Err(format!("{relative} 不是目录"));
    }
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&path).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let metadata = entry.metadata().map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let relative_path = if relative == "." {
            name.clone()
        } else {
            Path::new(relative)
                .join(&name)
                .to_string_lossy()
                .to_string()
        };
        let ext = Path::new(&name)
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        entries.push(WorkspaceEntry {
            name,
            path: relative_path,
            ext,
            is_directory: metadata.is_dir(),
            size: metadata.len(),
        });
    }
    entries.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(entries)
}

fn do_list(state: &Arc<AppState>, workspace: &str, args: &Value) -> Result<String, String> {
    let relative = arg(args, "path").unwrap_or(".");
    let entries = list_entries(state, workspace, relative)?;
    let rows: Vec<String> = entries
        .iter()
        .map(|entry| {
            if entry.is_directory {
                format!("{}/", entry.name)
            } else {
                format!("{}  {} B", entry.name, entry.size)
            }
        })
        .collect();
    if rows.is_empty() {
        Ok(format!("{} 是空目录", relative))
    } else {
        Ok(truncate(&rows.join("\n"), 24_000))
    }
}

fn do_stat(state: &Arc<AppState>, workspace: &str, args: &Value) -> Result<String, String> {
    let relative = arg(args, "path").ok_or_else(|| "缺少 path".to_string())?;
    let path = state.workspaces.fenced(workspace, relative)?;
    let metadata = std::fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    let kind = if metadata.file_type().is_symlink() {
        "symlink"
    } else if metadata.is_dir() {
        "directory"
    } else {
        "file"
    };
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or_default();
    Ok(format!(
        "{relative}\n类型：{kind}\n大小：{} B\n修改时间：{}",
        metadata.len(),
        modified
    ))
}

fn do_read(state: &Arc<AppState>, workspace: &str, args: &Value) -> Result<String, String> {
    let relative = arg(args, "path").ok_or_else(|| "缺少 path".to_string())?;
    let path = state.workspaces.fenced(workspace, relative)?;
    let metadata = std::fs::metadata(&path).map_err(|error| error.to_string())?;
    if metadata.len() > 400_000 {
        return Err(format!(
            "文件超过 400 KB（{} B），读取被拒绝",
            metadata.len()
        ));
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
        let name = child
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default();
        if name.starts_with('.')
            || matches!(
                name.as_str(),
                "node_modules" | "target" | "build" | "dist" | "__pycache__"
            )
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
    let content = args
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少 content".to_string())?;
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
    if !approve_simple(
        state,
        thread_id,
        turn_id,
        "fs.mkdir",
        "新建目录",
        relative,
        false,
        cancel,
    )
    .await
    {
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
        let empty = std::fs::read_dir(&path)
            .map(|mut rows| rows.next().is_none())
            .unwrap_or(false);
        if !empty {
            return Err("目录不是空的；递归删除需要 recursive=true".into());
        }
    }
    let preview = if path.is_dir() {
        let mut names = Vec::new();
        for entry in std::fs::read_dir(&path)
            .into_iter()
            .flatten()
            .flatten()
            .take(40)
        {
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

#[allow(clippy::too_many_arguments)]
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
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.toolbox/plugin.json"
        ))
        .unwrap();
        let seeds = crate::toolbox::from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        let rows = definitions_for(&seeds);
        assert_eq!(rows.len(), 14);
        for row in rows {
            assert_eq!(row["type"], "function");
            assert!(row["function"]["name"].as_str().unwrap().contains('.'));
            assert_eq!(row["function"]["parameters"]["type"], "object");
        }
    }

    #[test]
    fn guidance_switches_to_the_text_protocol_when_the_engine_cannot_call_tools() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.toolbox/plugin.json"
        ))
        .unwrap();
        let seeds = crate::toolbox::from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        let native = guidance_for(&seeds, "/tmp/project", true, PermissionMode::Default);
        assert!(native.contains("可用工具："));
        assert!(native.contains("- fs.list — "));
        assert!(native.contains("tool.create"));
        assert!(!native.contains("```tool"));

        let text = guidance_for(&seeds, "/tmp/project", false, PermissionMode::Default);
        assert!(text.contains("/tmp/project"));
        assert!(text.contains("```tool\n{\"name\":\"fs.list\""));
    }

    #[test]
    fn guidance_tracks_the_conversation_permission_mode() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.toolbox/plugin.json"
        ))
        .unwrap();
        let seeds = crate::toolbox::from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );

        let default = guidance_for(&seeds, "/tmp/project", true, PermissionMode::Default);
        assert!(default.contains("写入、移动、删除文件前会请用户确认"));

        // The prompt must describe what `request_approval` will do: autonomous
        // still stops before a delete, full never stops.
        let autonomous = guidance_for(&seeds, "/tmp/project", true, PermissionMode::Autonomous);
        assert!(autonomous.contains("自主模式"));
        assert!(autonomous.contains("删除文件或工具前仍会请用户确认"));

        let full = guidance_for(&seeds, "/tmp/project", true, PermissionMode::Full);
        assert!(full.contains("完全权限模式"));
        assert!(!full.contains("会请用户确认"));
    }

    #[test]
    fn integer_defaults_are_encoded_as_numbers() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.web-search/plugin.json"
        ))
        .unwrap();
        let seeds = crate::toolbox::from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        let rows = definitions_for(&seeds);
        let search = rows
            .iter()
            .find(|row| row["function"]["name"] == "web.search")
            .unwrap();
        assert_eq!(
            search["function"]["parameters"]["properties"]["count"]["default"],
            6
        );
    }

    #[test]
    fn guidance_without_a_workspace_teaches_web_search() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.web-search/plugin.json"
        ))
        .unwrap();
        let seeds = crate::toolbox::from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        let text = guidance_inner(&seeds, None, false, PermissionMode::Default);
        assert!(text.contains("没有绑定工作目录"));
        assert!(text.contains("- web.search — "));
        assert!(text.contains("```tool\n{\"name\":\"web.search\""));
        assert!(!text.contains("fs.list"));
    }

    #[test]
    fn edited_tool_metadata_feeds_the_agent_schema() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.toolbox/plugin.json"
        ))
        .unwrap();
        let seeds = crate::toolbox::from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        let path = std::env::temp_dir().join(format!(
            "flashcat-tool-schema-{}.json",
            uuid::Uuid::new_v4()
        ));
        let store = crate::toolbox::ToolboxStore::at(
            path,
            seeds,
            "com.flashcat.toolbox@0.1.0".into(),
            true,
        );
        let mut read = store.tool("fs.read").unwrap();
        read.summary = "用自定义说明读取文件。".into();
        store.update(read).unwrap();
        store.set_enabled("fs.write", false).unwrap();
        let definitions = definitions_for(&store.enabled_tools());
        let read = definitions
            .iter()
            .find(|row| row["function"]["name"] == "fs.read")
            .unwrap();
        assert_eq!(read["function"]["description"], "用自定义说明读取文件。");
        assert!(!definitions
            .iter()
            .any(|row| row["function"]["name"] == "fs.write"));
    }

    #[test]
    fn recipes_resolve_inputs_items_and_boolean_arguments() {
        let variables = json!({
            "folder": "src",
            "item": {"name": "a.txt", "path": "src/a.txt", "ext": "txt"},
            "recursive": "true"
        })
        .as_object()
        .unwrap()
        .clone();
        assert_eq!(
            resolve_template("{{ folder }}/{{item.name}}", &variables).unwrap(),
            "src/a.txt"
        );
        assert!(resolve_template("{{missing.value}}", &variables).is_err());

        let definition = ToolDefinition {
            parameters: vec![crate::toolbox::ToolParameter {
                name: "recursive".into(),
                kind: "boolean".into(),
                ..crate::toolbox::ToolParameter::default()
            }],
            ..ToolDefinition::default()
        };
        let step = ToolStep {
            operation: "fs.delete".into(),
            arguments: BTreeMap::from([
                ("path".into(), "{{item.path}}".into()),
                ("recursive".into(), "{{recursive}}".into()),
            ]),
            ..ToolStep::default()
        };
        let resolved = resolve_step_arguments(&step, &variables, &definition).unwrap();
        assert_eq!(resolved["path"], "src/a.txt");
        assert_eq!(resolved["recursive"], true);
    }

    #[test]
    fn meta_tool_definitions_decode_from_json() {
        let definition = decode_definition(Some(&json!({
            "id": "custom.todo",
            "title": "找 TODO",
            "summary": "搜索当前目录的 TODO。",
            "steps": [{"operation": "fs.search", "arguments": {"query": "TODO"}, "output": "hits"}]
        })))
        .unwrap();
        assert_eq!(definition.id, "custom.todo");
        assert_eq!(definition.steps.len(), 1);
        crate::toolbox::validate(&definition).unwrap();
    }

    #[test]
    fn truncation_keeps_prefix() {
        let text = "x".repeat(100);
        let cut = truncate(&text, 10);
        assert!(cut.starts_with("xxxxxxxxxx"));
        assert!(cut.contains("截断"));
    }
}
