// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::sync::Arc;

use base64::Engine as _;
use serde_json::json;
use tauri::{Manager, State};

use crate::chat::{ChatMessage, ChatSnapshot, SendReceipt, StreamRequest};
use crate::downloads::DownloadTask;
use crate::engine::manifest::Tuning;
use crate::engine::runtime::EngineRuntimeView;
use crate::engine::store::EngineConfig;
use crate::logs::LogLine;
use crate::models::{Hardware, ModelRow, Recommendation};
use crate::plugins::PluginView;
use crate::settings::Settings;
use crate::state::{AppSnapshot, AppState, EngineView};
use crate::workspaces::Workspace;

type Shared<'a> = State<'a, Arc<AppState>>;

#[tauri::command]
pub fn log_js(state: Shared<'_>, message: String) {
    state.log_line("app", "warning", &format!("webview: {message}"));
}

#[tauri::command]
pub fn bootstrap(state: Shared<'_>) -> AppSnapshot {
    state.snapshot()
}

#[tauri::command]
pub fn refresh(state: Shared<'_>) -> AppSnapshot {
    state.refresh_packs();
    state.snapshot()
}

#[tauri::command]
pub fn app_info(state: Shared<'_>) -> serde_json::Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "supportDir": state.paths.support.display().to_string(),
        "logsDir": state.paths.logs.display().to_string(),
        "startedAt": state.started_at,
    })
}

#[tauri::command]
pub fn hardware_info() -> Hardware {
    crate::models::hardware()
}

#[tauri::command]
pub fn update_settings(state: Shared<'_>, settings: Settings) -> Result<Settings, String> {
    let mut store = state.settings.write();
    let saved = store.update(settings)?;
    state.emit("settings://changed", saved.clone());
    Ok(saved)
}

#[tauri::command]
pub fn resolve_tool_approval(state: Shared<'_>, id: String, approved: bool) -> bool {
    crate::tools::resolve(&state, &id, approved)
}

#[tauri::command]
pub async fn hub_search(
    state: Shared<'_>,
    query: String,
    sort: String,
    format: String,
    page: u32,
    source: String,
) -> Result<crate::hub::HubPage, String> {
    let state = state.inner().clone();
    Ok(crate::hub::search(&state, &query, &sort, &format, page, &source).await)
}

#[tauri::command]
pub async fn hub_repo(
    state: Shared<'_>,
    repo: String,
    source: Option<String>,
) -> Result<crate::hub::HubRepo, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| state.settings.read().value.hub_source.clone());
    Ok(crate::hub::repo(&state, &repo, &source).await)
}

#[tauri::command]
pub async fn pack_index(
    state: Shared<'_>,
    force: Option<bool>,
) -> Result<crate::packs::PackIndexView, String> {
    let state = state.inner().clone();
    Ok(crate::packs::PackInstaller::index(&state, force.unwrap_or(false)).await)
}

#[tauri::command]
pub fn pack_tasks(state: Shared<'_>) -> Vec<crate::packs::PackTaskView> {
    state.packs_installer.tasks()
}

#[tauri::command]
pub async fn check_upstream_updates(
    state: Shared<'_>,
    force: Option<bool>,
) -> Result<Vec<crate::upstream::UpstreamStatus>, String> {
    let state = state.inner().clone();
    let rows = state
        .upstream
        .check_all(&state, force.unwrap_or(false))
        .await;
    state.emit("upstream://changed", rows.clone());
    Ok(rows)
}

#[tauri::command]
pub async fn install_pack(
    state: Shared<'_>,
    engine: String,
    version: String,
) -> Result<crate::packs::PackTaskView, String> {
    let state = state.inner().clone();
    state.packs_installer.start(&state, &engine, &version).await
}

#[tauri::command]
pub fn cancel_pack_install(state: Shared<'_>, id: String) {
    state.packs_installer.cancel(&id);
}

#[tauri::command]
pub async fn remove_pack(state: Shared<'_>, engine: String, version: String) -> Result<(), String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || crate::packs::remove_pack(&app, &engine, &version))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn engines(state: Shared<'_>) -> Vec<EngineView> {
    state.engine_views()
}

#[tauri::command]
pub fn refresh_packs(state: Shared<'_>) -> Vec<EngineView> {
    state.refresh_packs();
    state.engine_views()
}

#[tauri::command]
pub async fn start_engine(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    state.log_line("app", "info", &format!("请求启动引擎 {engine}"));
    state.runtime.start(&state, &engine, model).await
}

#[tauri::command]
pub async fn stop_engine(state: Shared<'_>, engine: String) -> Result<(), String> {
    let state = state.inner().clone();
    state.runtime.stop(&state, &engine).await
}

#[tauri::command]
pub async fn restart_engine(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    state.runtime.restart(&state, &engine, model).await
}

#[tauri::command]
pub async fn activate_engine(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    state.runtime.activate(&state, &engine, model).await
}

#[tauri::command]
pub async fn switch_model(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    let view = state.runtime.prepare_model(&state, &engine, &model).await?;
    state.emit(
        "models://changed",
        json!({"engine": engine, "model": model}),
    );
    Ok(view)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn update_engine_config(
    state: Shared<'_>,
    engine: String,
    enabled: Option<bool>,
    auto_start: Option<bool>,
    port: Option<u16>,
    last_model: Option<String>,
    tuning: Option<Tuning>,
    make_default: Option<bool>,
) -> Result<EngineView, String> {
    state.update_engine_config(&engine, |entry| {
        if let Some(enabled) = enabled {
            entry.enabled = enabled;
        }
        if let Some(auto_start) = auto_start {
            entry.auto_start = auto_start;
        }
        if let Some(port) = port {
            entry.port = Some(port);
        }
        if let Some(model) = last_model.clone() {
            entry.last_model = Some(model);
        }
        if let Some(tuning) = tuning.clone() {
            entry.tuning = Some(tuning);
        }
    })?;
    if make_default == Some(true) {
        state.config.write().set_default(&engine)?;
    }
    state
        .engine_views()
        .into_iter()
        .find(|view| view.id == engine)
        .ok_or_else(|| "引擎不存在".into())
}

#[tauri::command]
pub fn engine_recommendations(state: Shared<'_>, engine: String) -> Vec<Recommendation> {
    state.recommendations_for(&engine)
}

#[tauri::command]
pub fn set_default_engine(state: Shared<'_>, engine: String) -> Result<(), String> {
    state.config.write().set_default(&engine)
}

#[tauri::command]
pub fn models(state: Shared<'_>, engine: String) -> Vec<ModelRow> {
    let layout = crate::models::pack_layout(&state.paths, &engine);
    crate::models::installed_models(&state.paths, &engine, layout)
}

#[tauri::command]
pub fn all_models(state: Shared<'_>) -> Vec<ModelRow> {
    let mut rows = Vec::new();
    for view in state.engine_views() {
        rows.extend(view.models);
    }
    rows
}

#[tauri::command]
pub async fn delete_model(state: Shared<'_>, engine: String, model: String) -> Result<(), String> {
    let paths = state.paths.clone();
    let engine_for_delete = engine.clone();
    let model_for_delete = model.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::models::remove_model(&paths, &engine_for_delete, &model_for_delete)
    })
    .await
    .map_err(|error| error.to_string())??;
    state.log_line("app", "info", &format!("删除模型 {engine}/{model}"));
    state.emit("models://changed", json!({"engine": engine}));
    Ok(())
}

#[tauri::command]
pub fn draft_options(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> crate::models::DraftOptionsView {
    let config = state.config.read().config(&engine);
    let tuning = state.config.read().tuning(&engine);
    crate::models::draft_options(
        &state.paths,
        &engine,
        &model,
        config.draft_assignments.as_ref(),
        tuning.draft_model.as_deref(),
    )
}

#[tauri::command]
pub fn set_draft_assignment(
    state: Shared<'_>,
    engine: String,
    model: String,
    choice: String,
) -> Result<crate::state::EngineView, String> {
    if engine != "splash" {
        return Err("DFlash2 草稿头目前只用于 Splash".into());
    }
    let config = state.config.read().config(&engine);
    let tuning = state.config.read().tuning(&engine);
    let options = crate::models::draft_options(
        &state.paths,
        &engine,
        &model,
        config.draft_assignments.as_ref(),
        tuning.draft_model.as_deref(),
    );
    if !options.editable {
        return Err(options
            .note
            .clone()
            .unwrap_or_else(|| "这个模型不能单独绑定草稿头".into()));
    }
    let choice = match choice.as_str() {
        "auto" => crate::models::DraftChoice::Auto,
        "off" => crate::models::DraftChoice::Off,
        path => {
            let option = options
                .options
                .iter()
                .find(|option| option.path == path)
                .ok_or_else(|| "草稿头不在本机可选列表里".to_string())?;
            crate::models::DraftChoice::Custom(option.path.clone())
        }
    };
    state.update_engine_config(&engine, |entry| {
        crate::models::apply_draft_choice(&mut entry.draft_assignments, &model, &choice);
    })?;
    state.log_line(
        "app",
        "info",
        &format!(
            "Splash 草稿绑定：{model} → {}",
            match &choice {
                crate::models::DraftChoice::Auto => "自动",
                crate::models::DraftChoice::Off => "关闭",
                crate::models::DraftChoice::Custom(path) => path,
            }
        ),
    );
    state.emit(
        "models://changed",
        json!({"engine": engine, "model": model}),
    );
    state
        .engine_views()
        .into_iter()
        .find(|view| view.id == engine)
        .ok_or_else(|| "引擎不存在".into())
}

#[tauri::command]
pub fn download_model(
    state: Shared<'_>,
    engine: String,
    repo: String,
    variant: Option<String>,
    source: Option<String>,
) -> Result<DownloadTask, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| {
        crate::hub::default_download_source(&state.settings.read().value.hub_source).to_string()
    });
    let task = state
        .downloads
        .start_with_source(&state, &engine, &repo, variant, &source)?;
    state.emit("download://progress", task.clone());
    Ok(task)
}

#[tauri::command]
pub fn download_shared_model(
    state: Shared<'_>,
    engines: Vec<String>,
    repo: String,
    variant: Option<String>,
    source: Option<String>,
) -> Result<DownloadTask, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| {
        crate::hub::default_download_source(&state.settings.read().value.hub_source).to_string()
    });
    let task = state
        .downloads
        .start_shared_with_source(&state, &engines, &repo, variant, &source)?;
    state.emit("download://progress", task.clone());
    Ok(task)
}

#[tauri::command]
pub async fn delete_shared_model(state: Shared<'_>, repo: String) -> Result<(), String> {
    let app = state.inner().clone();
    let repo_for_delete = repo.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::sharing::delete_shared(&app, &repo_for_delete)
    })
    .await
    .map_err(|error| error.to_string())??;
    state.log_line("app", "info", &format!("删除共享模型 {repo}"));
    state.emit("models://changed", json!({}));
    Ok(())
}

#[tauri::command]
pub fn shared_models(state: Shared<'_>) -> Vec<serde_json::Value> {
    crate::sharing::shared_summaries(&state.paths)
        .into_iter()
        .map(|(repo, engines, bytes)| {
            json!({
                "repo": repo,
                "engines": engines.into_iter().collect::<Vec<_>>(),
                "bytes": bytes,
            })
        })
        .collect()
}

#[tauri::command]
pub fn download_tasks(state: Shared<'_>) -> Vec<DownloadTask> {
    state.downloads.list()
}

#[tauri::command]
pub async fn pause_download(state: Shared<'_>, id: String) -> Result<(), String> {
    state.downloads.pause(&id);
    state.log_line("app", "info", &format!("暂停下载 {id}"));
    state.downloads.emit_task(&state, &id);
    Ok(())
}

#[tauri::command]
pub async fn resume_download(state: Shared<'_>, id: String) -> Result<DownloadTask, String> {
    let task = state
        .downloads
        .list()
        .into_iter()
        .find(|task| task.id == id)
        .ok_or_else(|| "没有这个下载任务".to_string())?;
    let started = match task.shared.as_ref() {
        Some(engines) => state.downloads.start_shared_with_source(
            &state,
            engines,
            &task.repo,
            task.variant.clone(),
            task.source.as_deref().unwrap_or("huggingFace"),
        )?,
        None => state.downloads.start_with_source(
            &state,
            &task.engine,
            &task.repo,
            task.variant.clone(),
            task.source.as_deref().unwrap_or("huggingFace"),
        )?,
    };
    state.log_line("app", "info", &format!("继续下载 {id}"));
    state.emit("download://progress", started.clone());
    Ok(started)
}

#[tauri::command]
pub async fn cancel_download(state: Shared<'_>, id: String) -> Result<(), String> {
    state.downloads.cancel(&id);
    state.log_line("app", "info", &format!("取消下载 {id}"));
    state.downloads.emit_task(&state, &id);
    Ok(())
}

#[tauri::command]
pub async fn remove_download(state: Shared<'_>, id: String) -> Result<(), String> {
    state.downloads.remove(&id).await?;
    state.downloads.emit_all(&state);
    Ok(())
}

#[tauri::command]
pub fn metrics(state: Shared<'_>) -> crate::metrics::MetricsSnapshot {
    state.meter.snapshot()
}

#[tauri::command]
pub fn chat_snapshot(state: Shared<'_>) -> ChatSnapshot {
    state.chat.snapshot()
}

#[tauri::command]
pub fn new_chat(state: Shared<'_>, workspace_id: Option<String>) -> ChatSnapshot {
    state.chat.new_thread(workspace_id);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn open_chat(state: Shared<'_>, thread_id: String) -> Result<ChatSnapshot, String> {
    state
        .chat
        .open_thread(&thread_id)
        .ok_or_else(|| "会话不存在".to_string())?;
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn delete_chat(state: Shared<'_>, thread_id: String) -> ChatSnapshot {
    state.chat.delete_thread(&thread_id);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn rename_chat(state: Shared<'_>, thread_id: String, title: String) -> ChatSnapshot {
    state.chat.rename_thread(&thread_id, &title);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn pin_chat(state: Shared<'_>, thread_id: String, pinned: bool) -> ChatSnapshot {
    state.chat.pin_thread(&thread_id, pinned);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn move_chat(
    state: Shared<'_>,
    thread_id: String,
    workspace_id: Option<String>,
) -> ChatSnapshot {
    state.chat.set_workspace(&thread_id, workspace_id);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn clear_chat(state: Shared<'_>) -> ChatSnapshot {
    state.chat.clear_conversation();
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub async fn send_message(
    state: Shared<'_>,
    engine: String,
    model: String,
    text: String,
    images: Option<Vec<String>>,
    workspace_id: Option<String>,
) -> Result<SendReceipt, String> {
    let state = state.inner().clone();
    send_chat_impl(state, engine, model, text, images, workspace_id).await
}

pub async fn send_chat_impl(
    state: Arc<AppState>,
    engine: String,
    model: String,
    text: String,
    images: Option<Vec<String>>,
    workspace_id: Option<String>,
) -> Result<SendReceipt, String> {
    if model.trim().is_empty() {
        return Err("先选择一个模型".into());
    }
    if text.trim().is_empty() && images.as_ref().map(|rows| rows.is_empty()).unwrap_or(true) {
        return Err("消息是空的".into());
    }
    let thread = state.chat.ensure_thread(workspace_id);
    let skill = crate::skills::parse_invocation(&text).filter(|id| {
        state
            .skills
            .resolve(thread.workspace_id.as_deref())
            .iter()
            .any(|skill| skill.id.eq_ignore_ascii_case(id))
    });
    let mut user = ChatMessage::user(text, Some(model.clone()), images.unwrap_or_default());
    user.skill = skill.clone();
    let assistant = ChatMessage::assistant(model.clone());
    state.chat.append(&thread.id, user.clone());
    state.chat.append(&thread.id, assistant.clone());
    let turn_id = assistant.id.clone();
    let cancel = state.chat.register_cancel(&turn_id);
    state.emit(
        "chat://start",
        json!({
            "threadId": thread.id,
            "turnId": turn_id,
            "workspaceId": thread.workspace_id,
            "user": user,
            "assistant": assistant,
            "engine": engine,
            "model": model,
            "kind": "chat",
        }),
    );

    let task_state = state.clone();
    let thread_id = thread.id.clone();
    let engine_for_task = engine.clone();
    let model_for_task = model.clone();
    let assistant_for_task = assistant.clone();
    let turn_for_task = turn_id.clone();
    tauri::async_runtime::spawn(async move {
        let started = crate::logs::now_seconds();
        let outcome = crate::chat::run_turn(StreamRequest {
            state: &task_state,
            engine: &engine_for_task,
            model: &model_for_task,
            thread_id: &thread_id,
            turn_id: &turn_for_task,
            cancel,
        })
        .await;
        task_state.chat.forget_cancel(&turn_for_task);
        let mut message = assistant_for_task;
        match outcome {
            Ok(outcome) => {
                message.content = outcome.content;
                message.reasoning = if outcome.reasoning.is_empty() {
                    None
                } else {
                    Some(outcome.reasoning)
                };
                message.tool_calls = outcome.tool_calls;
                message.tool_results = outcome.tool_results;
                if !outcome.image_paths.is_empty() {
                    message.image_paths = outcome.image_paths.clone();
                    message.image_path = outcome.image_paths.first().cloned();
                    message.image_note = outcome
                        .image_note
                        .clone()
                        .or_else(|| Some("generate_images 工具生成".into()));
                }
                message.prompt_tokens = Some(outcome.prompt_tokens);
                message.completion_tokens = Some(outcome.completion_tokens);
                message.cached_tokens = Some(outcome.cached_tokens);
                message.reasoning_tokens = outcome.reasoning_tokens;
                message.finish_reason = outcome.finish_reason;
                message.first_token_seconds = outcome.first_token_seconds;
                message.thinking_seconds = outcome.first_token_seconds;
                message.seconds = Some(outcome.seconds.max(0.0));
                message.interrupted = outcome.interrupted;
                message.streaming = false;
                let decode =
                    (outcome.seconds - outcome.first_token_seconds.unwrap_or(0.0)).max(0.05);
                let completion = if outcome.completion_tokens > 0 {
                    outcome.completion_tokens
                } else {
                    estimate_tokens(&message.content)
                        + estimate_tokens(message.reasoning.as_deref().unwrap_or(""))
                };
                message.tokens_per_second = if completion > 0 {
                    Some(completion as f64 / decode)
                } else {
                    None
                };
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://done",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_for_task,
                        "message": message,
                        "interrupted": outcome.interrupted,
                        "duration": crate::logs::now_seconds() - started,
                    }),
                );
            }
            Err(error) => {
                message.content = String::new();
                message.streaming = false;
                message.interrupted = true;
                message.error = Some(error.clone());
                message.seconds = Some((crate::logs::now_seconds() - started).max(0.0));
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://error",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_for_task,
                        "message": error,
                        "assistant": message,
                    }),
                );
            }
        }
        let snapshot = task_state.chat.snapshot();
        task_state.emit("chat://threads", &snapshot);
    });

    Ok(SendReceipt {
        thread_id: thread.id,
        turn_id,
        workspace_id: thread.workspace_id,
        user,
        assistant,
    })
}

#[tauri::command]
pub async fn generate_image(
    state: Shared<'_>,
    engine: String,
    model: String,
    prompt: String,
    images: Option<Vec<String>>,
    workspace_id: Option<String>,
) -> Result<SendReceipt, String> {
    let state = state.inner().clone();
    if prompt.trim().is_empty() && images.as_ref().map(|rows| rows.is_empty()).unwrap_or(true) {
        return Err("描述是空的".into());
    }
    let thread = state.chat.ensure_thread(workspace_id);
    // 第一张附件当底图：与原生版「底图重绘」一致，其余附件仍留在用户消息里。
    let references = images.unwrap_or_default();
    let user = ChatMessage::user(prompt.clone(), Some(model.clone()), references.clone());
    let mut assistant = ChatMessage::assistant(model.clone());
    assistant.streaming = true;
    state.chat.append(&thread.id, user.clone());
    state.chat.append(&thread.id, assistant.clone());
    let turn_id = assistant.id.clone();
    let cancel = state.chat.register_cancel(&turn_id);
    state.emit(
        "chat://start",
        json!({
            "threadId": thread.id,
            "turnId": turn_id,
            "workspaceId": thread.workspace_id,
            "user": user,
            "assistant": assistant,
            "engine": engine,
            "model": model,
            "kind": "image",
        }),
    );
    let task_state = state.clone();
    let thread_id = thread.id.clone();
    let engine_task = engine.clone();
    let model_task = model.clone();
    let prompt_task = prompt.clone();
    let assistant_task = assistant.clone();
    let turn_task = turn_id.clone();
    let reference_task = references.first().cloned();
    tauri::async_runtime::spawn(async move {
        let started = crate::logs::now_seconds();
        let result = crate::images::generate(
            &task_state,
            &engine_task,
            &model_task,
            &prompt_task,
            reference_task.as_deref(),
            "1024x1024",
            &thread_id,
            &turn_task,
            &cancel,
        )
        .await;
        task_state.chat.forget_cancel(&turn_task);
        let mut message = assistant_task;
        message.streaming = false;
        message.seconds = Some((crate::logs::now_seconds() - started).max(0.0));
        match result {
            Ok(generated) => {
                message.image_paths = generated.paths.clone();
                message.image_path = generated.paths.first().cloned();
                message.image_note = Some(generated.note);
                message.prompt_tokens = Some(0);
                message.completion_tokens = Some(0);
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://done",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_task,
                        "message": message,
                        "interrupted": false,
                        "duration": crate::logs::now_seconds() - started,
                    }),
                );
            }
            Err(error) => {
                message.interrupted = true;
                message.error = Some(error.clone());
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://error",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_task,
                        "message": error,
                        "assistant": message,
                    }),
                );
            }
        }
        let snapshot = task_state.chat.snapshot();
        task_state.emit("chat://threads", &snapshot);
    });
    Ok(SendReceipt {
        thread_id: thread.id,
        turn_id,
        workspace_id: thread.workspace_id,
        user,
        assistant,
    })
}

#[tauri::command]
pub async fn generate_video(
    state: Shared<'_>,
    engine: String,
    model: String,
    prompt: String,
    images: Option<Vec<String>>,
    workspace_id: Option<String>,
) -> Result<SendReceipt, String> {
    let state = state.inner().clone();
    if prompt.trim().is_empty() && images.as_ref().map(|rows| rows.is_empty()).unwrap_or(true) {
        return Err("描述是空的".into());
    }
    let thread = state.chat.ensure_thread(workspace_id);
    let user = ChatMessage::user(
        prompt.clone(),
        Some(model.clone()),
        images.unwrap_or_default(),
    );
    let mut assistant = ChatMessage::assistant(model.clone());
    assistant.streaming = true;
    state.chat.append(&thread.id, user.clone());
    state.chat.append(&thread.id, assistant.clone());
    let turn_id = assistant.id.clone();
    let cancel = state.chat.register_cancel(&turn_id);
    state.emit(
        "chat://start",
        json!({
            "threadId": thread.id,
            "turnId": turn_id,
            "workspaceId": thread.workspace_id,
            "user": user,
            "assistant": assistant,
            "engine": engine,
            "model": model,
            "kind": "video",
        }),
    );
    let task_state = state.clone();
    let thread_id = thread.id.clone();
    let engine_task = engine.clone();
    let model_task = model.clone();
    let prompt_task = prompt.clone();
    let assistant_task = assistant.clone();
    let turn_task = turn_id.clone();
    tauri::async_runtime::spawn(async move {
        let started = crate::logs::now_seconds();
        let result = crate::videos::generate(
            &task_state,
            &engine_task,
            &model_task,
            &prompt_task,
            &thread_id,
            &turn_task,
            &cancel,
        )
        .await;
        task_state.chat.forget_cancel(&turn_task);
        let mut message = assistant_task;
        message.streaming = false;
        message.seconds = Some((crate::logs::now_seconds() - started).max(0.0));
        match result {
            Ok(video) => {
                message.video_path = Some(video.path);
                message.video_note = Some(video.note);
                message.prompt_tokens = Some(0);
                message.completion_tokens = Some(0);
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://done",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_task,
                        "message": message,
                        "interrupted": false,
                        "duration": crate::logs::now_seconds() - started,
                    }),
                );
            }
            Err(error) => {
                message.interrupted = true;
                message.error = Some(error.clone());
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://error",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_task,
                        "message": error,
                        "assistant": message,
                    }),
                );
            }
        }
        let snapshot = task_state.chat.snapshot();
        task_state.emit("chat://threads", &snapshot);
    });
    Ok(SendReceipt {
        thread_id: thread.id,
        turn_id,
        workspace_id: thread.workspace_id,
        user,
        assistant,
    })
}

#[tauri::command]
pub fn stop_message(state: Shared<'_>, turn_id: String) -> bool {
    state.chat.cancel(&turn_id)
}

#[tauri::command]
pub fn logs(state: Shared<'_>, limit: Option<usize>) -> Vec<LogLine> {
    let logs = state.logs.read();
    let limit = limit.unwrap_or(400);
    logs.lines
        .iter()
        .rev()
        .take(limit)
        .cloned()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect()
}

#[tauri::command]
pub fn clear_logs(state: Shared<'_>, source: Option<String>) {
    state.logs.write().clear(source.as_deref());
    state.emit("logs://cleared", json!({"source": source}));
}

#[tauri::command]
pub fn toolbox_tools(state: Shared<'_>) -> crate::toolbox::ToolboxView {
    crate::toolbox::view(&state)
}

#[tauri::command]
pub fn update_toolbox_tool(
    state: Shared<'_>,
    tool: crate::toolbox::ToolDefinition,
) -> Result<crate::toolbox::ToolboxView, String> {
    state.toolbox.update(tool)?;
    let view = crate::toolbox::view(&state);
    state.emit("toolbox://changed", view.clone());
    Ok(view)
}

#[tauri::command]
pub fn create_toolbox_tool(
    state: Shared<'_>,
    tool: crate::toolbox::ToolDefinition,
) -> Result<crate::toolbox::ToolboxView, String> {
    state.toolbox.create(tool)?;
    let view = crate::toolbox::view(&state);
    state.emit("toolbox://changed", view.clone());
    Ok(view)
}

#[tauri::command]
pub fn toggle_toolbox_tool(
    state: Shared<'_>,
    id: String,
    enabled: bool,
) -> Result<crate::toolbox::ToolboxView, String> {
    state.toolbox.set_enabled(&id, enabled)?;
    let view = crate::toolbox::view(&state);
    state.emit("toolbox://changed", view.clone());
    Ok(view)
}

#[tauri::command]
pub fn delete_toolbox_tool(
    state: Shared<'_>,
    id: String,
) -> Result<crate::toolbox::ToolboxView, String> {
    state.toolbox.delete(&id)?;
    let view = crate::toolbox::view(&state);
    state.emit("toolbox://changed", view.clone());
    Ok(view)
}

#[tauri::command]
pub fn restore_toolbox_tools(state: Shared<'_>) -> crate::toolbox::ToolboxView {
    state.toolbox.restore_builtins();
    let view = crate::toolbox::view(&state);
    state.emit("toolbox://changed", view.clone());
    view
}

#[tauri::command]
pub fn plugins(state: Shared<'_>) -> Vec<PluginView> {
    state.plugins.list()
}

#[tauri::command]
pub fn toggle_plugin(state: Shared<'_>, id: String, enabled: bool) -> Vec<PluginView> {
    state.plugins.set_enabled(&id, enabled);
    state.refresh_tool_seeds();
    let toolbox = crate::toolbox::view(&state);
    state.emit("toolbox://changed", toolbox);
    state.emit("plugins://changed", json!({"id": id, "enabled": enabled}));
    state.plugins.list()
}

#[tauri::command]
pub fn remove_plugin(state: Shared<'_>, id: String) -> Result<Vec<PluginView>, String> {
    state.plugins.remove(&id)?;
    state.plugins.rescan(&state.paths);
    state.refresh_tool_seeds();
    let toolbox = crate::toolbox::view(&state);
    state.emit("toolbox://changed", toolbox);
    state.emit("plugins://changed", json!({"id": id, "enabled": false}));
    Ok(state.plugins.list())
}

#[tauri::command]
pub fn restore_plugin(state: Shared<'_>, id: String) -> Result<Vec<PluginView>, String> {
    state.plugins.restore(&id)?;
    state.plugins.rescan(&state.paths);
    state.refresh_tool_seeds();
    let toolbox = crate::toolbox::view(&state);
    state.emit("toolbox://changed", toolbox);
    state.emit("plugins://changed", json!({"id": id, "enabled": true}));
    Ok(state.plugins.list())
}

#[tauri::command]
pub fn removed_plugins(state: Shared<'_>) -> Vec<String> {
    state.plugins.removed()
}

#[tauri::command]
pub fn rescan_plugins(state: Shared<'_>) -> Vec<PluginView> {
    state.plugins.rescan(&state.paths);
    state.refresh_tool_seeds();
    let toolbox = crate::toolbox::view(&state);
    state.emit("toolbox://changed", toolbox);
    state.emit("plugins://changed", json!({"id": "", "enabled": true}));
    state.plugins.list()
}

fn skill_rows(state: &AppState) -> Vec<crate::skills::SkillView> {
    state.skills.list(&state.workspaces.list())
}

fn emit_skills(state: &AppState) {
    state.emit("skills://changed", skill_rows(state));
}

#[tauri::command]
pub fn skills(state: Shared<'_>) -> Vec<crate::skills::SkillView> {
    skill_rows(&state)
}

#[tauri::command]
pub fn rescan_skills(state: Shared<'_>) -> Vec<crate::skills::SkillView> {
    state.skills.rescan();
    emit_skills(&state);
    skill_rows(&state)
}

#[tauri::command]
pub fn toggle_skill(
    state: Shared<'_>,
    scope: String,
    id: String,
    workspace_id: Option<String>,
    enabled: bool,
) -> Result<Vec<crate::skills::SkillView>, String> {
    state
        .skills
        .set_enabled(&scope, &id, workspace_id.as_deref(), enabled)?;
    emit_skills(&state);
    Ok(skill_rows(&state))
}

#[tauri::command]
pub fn skill_detail(
    state: Shared<'_>,
    scope: String,
    id: String,
    workspace_id: Option<String>,
) -> Result<crate::skills::SkillDetail, String> {
    state.skills.detail(&scope, &id, workspace_id.as_deref())
}

#[tauri::command]
pub fn create_skill(
    state: Shared<'_>,
    name: String,
    description: String,
) -> Result<crate::skills::SkillView, String> {
    let skill = state.skills.create(&name, &description)?;
    state.log_line("app", "info", &format!("创建技能 {}", skill.id));
    emit_skills(&state);
    state
        .skills
        .detail("user", &skill.id, None)
        .map(|detail| detail.skill)
}

#[tauri::command]
pub async fn import_skill(state: Shared<'_>) -> Result<Option<crate::skills::SkillView>, String> {
    let Some(folder) = rfd::AsyncFileDialog::new()
        .set_title("选择包含 SKILL.md 的技能目录")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let skill = state.skills.import(folder.path())?;
    state.log_line(
        "app",
        "info",
        &format!("导入技能 {} ← {}", skill.id, folder.path().display()),
    );
    emit_skills(&state);
    Ok(state
        .skills
        .detail("user", &skill.id, None)
        .ok()
        .map(|detail| detail.skill))
}

#[tauri::command]
pub fn remove_skill(
    state: Shared<'_>,
    scope: String,
    id: String,
    workspace_id: Option<String>,
) -> Result<Vec<crate::skills::SkillView>, String> {
    state.skills.remove(&scope, &id, workspace_id.as_deref())?;
    emit_skills(&state);
    Ok(skill_rows(&state))
}

#[tauri::command]
pub fn restore_skill(
    state: Shared<'_>,
    id: String,
) -> Result<Vec<crate::skills::SkillView>, String> {
    state.skills.restore(&id)?;
    emit_skills(&state);
    Ok(skill_rows(&state))
}

#[tauri::command]
pub fn removed_skills(state: Shared<'_>) -> Vec<String> {
    state.skills.removed()
}

#[tauri::command]
pub fn workspaces(state: Shared<'_>) -> Vec<Workspace> {
    state.workspaces.list()
}

#[tauri::command]
pub fn add_workspace(state: Shared<'_>, path: String) -> Result<Vec<Workspace>, String> {
    state.workspaces.add(&path)?;
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    Ok(list)
}

#[tauri::command]
pub async fn choose_workspace(state: Shared<'_>) -> Result<Option<Vec<Workspace>>, String> {
    let Some(folder) = rfd::AsyncFileDialog::new()
        .set_title("选择工作目录")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    state.workspaces.add(&folder.path().display().to_string())?;
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    Ok(Some(list))
}

#[tauri::command]
pub fn remove_workspace(state: Shared<'_>, id: String) -> Vec<Workspace> {
    state.workspaces.remove(&id);
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    list
}

#[tauri::command]
pub fn pin_workspace(state: Shared<'_>, id: String, pinned: bool) -> Vec<Workspace> {
    state.workspaces.set_pinned(&id, pinned);
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    list
}

#[tauri::command]
pub fn gateway_info(state: Shared<'_>) -> crate::gateway::GatewayView {
    state.gateway.read().clone()
}

#[tauri::command]
pub fn restart_gateway(
    state: Shared<'_>,
    port: Option<u16>,
) -> Result<crate::gateway::GatewayView, String> {
    let port = port.unwrap_or_else(|| state.settings.read().value.gateway_port);
    {
        let mut settings = state.settings.write();
        let mut next = settings.value.clone();
        next.gateway_port = port;
        settings.update(next)?;
    }
    state.downloads.emit_all(&state);
    crate::gateway::spawn(state.inner().clone(), port);
    Ok(state.gateway.read().clone())
}

#[tauri::command]
pub async fn pick_images() -> Vec<String> {
    let Some(files) = rfd::AsyncFileDialog::new()
        .set_title("选择图片")
        .add_filter("图片", &["png", "jpg", "jpeg", "webp", "gif"])
        .pick_files()
        .await
    else {
        return Vec::new();
    };
    files
        .into_iter()
        .map(|file| file.path().display().to_string())
        .collect()
}

/// 支持目录之外的附件没有 asset 协议权限，只能回落到 data URL。
/// 读文件 + base64 必须离开主线程：同步命令会卡住页面切换和输入。
#[tauri::command]
pub async fn image_data_url(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = std::fs::read(&path).map_err(|error| error.to_string())?;
        let mime = match path
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            _ => "image/png",
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(data);
        Ok(format!("data:{mime};base64,{encoded}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 粘贴板里的截图：webview 只拿得到 data URL，落盘到支持目录后再走附件路径。
/// 放在支持目录而不是系统 temp，发送前不会因为系统清理而丢。
#[tauri::command]
pub fn save_pasted_image(state: Shared<'_>, data_url: String) -> Result<String, String> {
    let path = write_pasted_image(&state.paths.pasted_images_dir(), &data_url)?;
    Ok(path.display().to_string())
}

/// WebKit 只按纯文本校验 ⌘V：剪贴板里只有位图时不会派发 paste 事件（微信 /
/// QQ 截图正是这种形态）。前端在按键后短等，如果没有 paste 事件就直接读系统
/// 剪贴板，把位图落成一张 PNG 再走同一条附件路径。
#[tauri::command]
pub fn paste_image_from_clipboard(state: Shared<'_>) -> Result<Option<String>, String> {
    let mut clipboard =
        arboard::Clipboard::new().map_err(|error| format!("打开剪贴板失败：{error}"))?;
    let image = match clipboard.get_image() {
        Ok(image) => image,
        Err(arboard::Error::ContentNotAvailable) => return Ok(None),
        Err(error) => return Err(format!("读取剪贴板图片失败：{error}")),
    };
    if image.width == 0 || image.height == 0 {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, image.width as u32, image.height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|error| format!("编码剪贴板图片失败：{error}"))?;
        writer
            .write_image_data(&image.bytes)
            .map_err(|error| format!("编码剪贴板图片失败：{error}"))?;
    }
    let path = write_pasted_bytes(&state.paths.pasted_images_dir(), &bytes, "png")?;
    Ok(Some(path.display().to_string()))
}

fn write_pasted_image(
    directory: &std::path::Path,
    data_url: &str,
) -> Result<std::path::PathBuf, String> {
    let (header, encoded) = data_url
        .split_once(',')
        .ok_or_else(|| "粘贴数据不是 data URL".to_string())?;
    let mime = header
        .strip_prefix("data:")
        .and_then(|value| value.split(';').next())
        .unwrap_or("image/png")
        .to_ascii_lowercase();
    let extension = match mime.as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/heic" | "image/heif" => "heic",
        _ => "png",
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| format!("粘贴图片解码失败：{error}"))?;
    write_pasted_bytes(directory, &bytes, extension)
}

fn write_pasted_bytes(
    directory: &std::path::Path,
    bytes: &[u8],
    extension: &str,
) -> Result<std::path::PathBuf, String> {
    if bytes.is_empty() {
        return Err("粘贴的图片是空的".into());
    }
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("粘贴的图片超过 32 MB".into());
    }
    std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!(
        "paste-{}.{}",
        uuid::Uuid::new_v4().simple(),
        extension
    ));
    std::fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(path)
}

#[tauri::command]
pub fn set_launch_at_login(enabled: bool) -> Result<(), String> {
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "找不到 HOME".to_string())?;
    let path = home.join("Library/LaunchAgents/com.zhuo.flashCat.plist");
    if !enabled {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut app = exe;
    for _ in 0..3 {
        app.pop();
    }
    if !app.extension().map(|value| value == "app").unwrap_or(false) {
        return Err("当前不是从 .app 启动，无法写入登录项".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>com.zhuo.flashCat</string><key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-a</string><string>{}</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
        app.display()
    );
    std::fs::write(&path, xml).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    let target = if path.starts_with("http://") || path.starts_with("https://") {
        path
    } else {
        let path = std::path::PathBuf::from(&path);
        if !path.exists() {
            return Err("路径不存在".into());
        }
        path.display().to_string()
    };
    std::process::Command::new("open")
        .arg(&target)
        .status()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let target = std::path::PathBuf::from(&path);
    if !target.exists() {
        return Err("路径不存在".into());
    }
    std::process::Command::new("open")
        .arg("-R")
        .arg(&target)
        .status()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn set_engine_tuning(
    state: Shared<'_>,
    engine: String,
    tuning: Tuning,
) -> Result<EngineConfig, String> {
    state.update_engine_config(&engine, |entry| {
        entry.tuning = Some(tuning.clone());
    })?;
    Ok(state.config.read().config(&engine))
}

#[tauri::command]
pub fn fullscreen_mode(app: tauri::AppHandle) -> String {
    app.get_webview_window("main")
        .map(|window| crate::fullscreen::mode(&window).to_string())
        .unwrap_or_else(|| "none".into())
}

#[tauri::command]
pub fn set_immersive_fullscreen(app: tauri::AppHandle, fullscreen: bool) -> Result<String, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    crate::fullscreen::set_immersive(&window, fullscreen).map(str::to_string)
}

#[tauri::command]
pub fn toggle_immersive_fullscreen(app: tauri::AppHandle) -> Result<String, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    crate::fullscreen::toggle_immersive(&window).map(str::to_string)
}

#[tauri::command]
pub fn exit_fullscreen(app: tauri::AppHandle) -> Result<String, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    crate::fullscreen::exit_any(&window).map(str::to_string)
}

fn estimate_tokens(text: &str) -> u64 {
    (text.chars().count() as u64).div_ceil(3).max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("flashcat-paste-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn pasted_images_land_in_the_support_directory() {
        let directory = temp_dir();
        let path = write_pasted_image(&directory, "data:image/png;base64,iVBORw0KGgo=").unwrap();
        assert!(path.starts_with(&directory));
        assert_eq!(
            path.extension().and_then(|value| value.to_str()),
            Some("png")
        );
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn pasted_images_reject_non_data_urls_and_empty_payloads() {
        let directory = temp_dir();
        assert!(write_pasted_image(&directory, "not-a-data-url").is_err());
        assert!(write_pasted_image(&directory, "data:image/png;base64,").is_err());
    }
}
