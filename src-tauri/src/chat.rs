// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use chrono::{DateTime, Datelike, Local, Weekday};
use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::logs::now_seconds;
use crate::paths::Paths;

/// 相邻 token 合并成 ~60fps 批次再跨 IPC 发射，避免高速本地模型逐字刷 WebView。
const DELTA_FLUSH_INTERVAL: Duration = Duration::from_millis(16);

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ToolResult {
    pub call_id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub model: Option<String>,
    pub created_at: Option<f64>,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub reasoning_tokens: Option<u64>,
    pub cached_tokens: Option<u64>,
    pub finish_reason: Option<String>,
    pub seconds: Option<f64>,
    pub tokens_per_second: Option<f64>,
    pub first_token_seconds: Option<f64>,
    pub thinking_seconds: Option<f64>,
    pub reasoning: Option<String>,
    pub streaming: bool,
    pub interrupted: bool,
    pub error: Option<String>,
    pub tool_calls: Vec<ToolCall>,
    pub tool_results: Vec<ToolResult>,
    pub tool_protocol: Option<String>,
    /// Skill invoked with `/skill-name` on this user message. Persisted so a
    /// reload keeps the chip and a replay injects the same instructions.
    pub skill: Option<String>,
    pub attachment_names: Vec<String>,
    pub user_image_paths: Vec<String>,
    pub image_paths: Vec<String>,
    pub image_path: Option<String>,
    pub image_note: Option<String>,
    pub image_seed: Option<u64>,
    pub image_model: Option<String>,
    pub video_path: Option<String>,
    pub video_note: Option<String>,
    /// WAVs spoken by `generate_speech` during this turn. The first one is the
    /// primary bubble; all of them stay replayable in the transcript.
    pub speech_paths: Vec<String>,
    pub speech_path: Option<String>,
    pub speech_note: Option<String>,
}

impl ChatMessage {
    pub fn user(content: String, model: Option<String>, images: Vec<String>) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            role: "user".into(),
            content,
            model,
            created_at: Some(now_seconds()),
            user_image_paths: images,
            ..Self::default()
        }
    }

    pub fn assistant(model: String) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            role: "assistant".into(),
            model: Some(model),
            created_at: Some(now_seconds()),
            streaming: true,
            ..Self::default()
        }
    }

    pub fn is_empty_assistant(&self) -> bool {
        self.role == "assistant"
            && self.content.is_empty()
            && self.reasoning.as_deref().unwrap_or("").is_empty()
            && self.tool_calls.is_empty()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatThread {
    pub id: String,
    pub title: String,
    pub updated_at: f64,
    pub pinned_at: Option<f64>,
    pub workspace_id: Option<String>,
    pub persona_id: Option<String>,
    /// Per-conversation voice replies. The composer switch writes this, and
    /// every assistant turn in the thread speaks its final answer.
    pub voice_replies: bool,
    /// Per-conversation memory switch. It belongs to the thread because the
    /// composer toggle must survive page switches and restarts; history written
    /// before the switch existed reads back as `true`, like a fresh thread.
    #[serde(default = "default_memory_enabled")]
    pub memory_enabled: bool,
    /// Per-conversation permission mode: which tool calls pause for an approval
    /// dialog and which run on their own (see `permissions.rs`). The composer
    /// picker writes it, and `tools::request_approval` reads it per call.
    #[serde(default)]
    pub permission_mode: crate::permissions::PermissionMode,
    pub messages: Vec<ChatMessage>,
}

fn default_memory_enabled() -> bool {
    true
}

impl Default for ChatThread {
    fn default() -> Self {
        Self {
            id: String::new(),
            title: String::new(),
            updated_at: 0.0,
            pinned_at: None,
            workspace_id: None,
            persona_id: None,
            voice_replies: false,
            memory_enabled: true,
            permission_mode: crate::permissions::PermissionMode::Default,
            messages: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSnapshot {
    pub threads: Vec<ChatThread>,
    pub active_thread_id: Option<String>,
    pub conversation: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendReceipt {
    pub thread_id: String,
    pub turn_id: String,
    pub workspace_id: Option<String>,
    pub persona_id: Option<String>,
    pub user: ChatMessage,
    pub assistant: ChatMessage,
}

struct ChatState {
    threads: Vec<ChatThread>,
    conversation: Vec<ChatMessage>,
    active_thread: Option<String>,
    cancellations: HashMap<String, CancellationToken>,
}

pub struct ChatStore {
    state: Mutex<ChatState>,
    history_path: PathBuf,
    conversation_path: PathBuf,
    active_path: PathBuf,
}

impl ChatStore {
    pub fn load(paths: &Paths) -> Self {
        let history_path = paths.history_file();
        let conversation_path = paths.conversation_file();
        let active_path = paths.support.join("chat-active.json");
        let mut threads: Vec<ChatThread> = std::fs::read_to_string(&history_path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        // Older builds wrote a thread per 「新建对话」 click, so history can
        // still hold rows that never received a message. They are the draft,
        // not a conversation: drop them instead of listing them forever.
        threads.retain(|thread| !thread.messages.is_empty());
        for thread in &mut threads {
            if thread.id.is_empty() {
                thread.id = uuid::Uuid::new_v4().to_string();
            }
            for message in &mut thread.messages {
                if message.id.is_empty() {
                    message.id = uuid::Uuid::new_v4().to_string();
                }
                if message.streaming {
                    message.streaming = false;
                    message.interrupted = true;
                }
            }
        }
        threads.sort_by(|left, right| {
            right
                .updated_at
                .partial_cmp(&left.updated_at)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        threads.truncate(200);

        let mut active: Option<String> = std::fs::read_to_string(&active_path)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|value| {
                value
                    .get("threadId")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            });
        if active
            .as_ref()
            .map(|id| !threads.iter().any(|thread| &thread.id == id))
            .unwrap_or(false)
        {
            active = None;
        }
        let conversation = active
            .as_ref()
            .and_then(|id| threads.iter().find(|thread| &thread.id == id))
            .map(|thread| thread.messages.clone())
            .or_else(|| {
                std::fs::read_to_string(&conversation_path)
                    .ok()
                    .and_then(|text| serde_json::from_str::<Vec<ChatMessage>>(&text).ok())
            })
            .unwrap_or_default();
        Self {
            state: Mutex::new(ChatState {
                threads,
                conversation,
                active_thread: active,
                cancellations: HashMap::new(),
            }),
            history_path,
            conversation_path,
            active_path,
        }
    }

    pub fn snapshot(&self) -> ChatSnapshot {
        let state = self.state.lock();
        let mut threads = state.threads.clone();
        threads.sort_by(|left, right| {
            right
                .pinned_at
                .unwrap_or(0.0)
                .partial_cmp(&left.pinned_at.unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    right
                        .updated_at
                        .partial_cmp(&left.updated_at)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
        });
        ChatSnapshot {
            threads,
            active_thread_id: state.active_thread.clone(),
            conversation: state.conversation.clone(),
        }
    }

    pub fn new_thread(&self, workspace_id: Option<String>) -> ChatThread {
        // A blank conversation is a draft, not a row. Clicking 「新建对话」 again
        // (or a stuck repeat) must reuse it instead of stacking empty sessions
        // that later land in history the moment any thread gets its first
        // message. This matches the native app, which only lists a thread once
        // its first turn starts.
        let mut state = self.state.lock();
        let reused = {
            let mut reused = None;
            if let Some(id) = state.active_thread.clone() {
                if let Some(thread) = state
                    .threads
                    .iter_mut()
                    .find(|thread| thread.id == id && thread.messages.is_empty())
                {
                    thread.workspace_id = workspace_id.clone();
                    reused = Some(thread.clone());
                }
            }
            reused
        };
        if let Some(thread) = reused {
            state.conversation.clear();
            drop(state);
            self.persist_active();
            self.persist_conversation(&[]);
            return thread;
        }
        let thread = ChatThread {
            id: uuid::Uuid::new_v4().to_string(),
            title: "新对话".into(),
            updated_at: now_seconds(),
            workspace_id,
            ..ChatThread::default()
        };
        state.conversation.clear();
        state.active_thread = Some(thread.id.clone());
        state.threads.push(thread.clone());
        drop(state);
        self.persist_active();
        self.persist_conversation(&[]);
        thread
    }

    pub fn open_thread(&self, id: &str) -> Option<ChatThread> {
        let mut state = self.state.lock();
        let thread = state.threads.iter().find(|thread| thread.id == id)?.clone();
        state.conversation = thread.messages.clone();
        state.active_thread = Some(thread.id.clone());
        drop(state);
        self.persist_active();
        self.persist_conversation(&thread.messages);
        Some(thread)
    }

    pub fn ensure_thread(&self, workspace_id: Option<String>) -> ChatThread {
        let existing = {
            let state = self.state.lock();
            state
                .active_thread
                .as_ref()
                .and_then(|id| state.threads.iter().find(|thread| &thread.id == id))
                .cloned()
        };
        if let Some(thread) = existing {
            return thread;
        }
        self.new_thread(workspace_id)
    }

    pub fn append(&self, thread_id: &str, message: ChatMessage) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            thread.messages.push(message.clone());
            thread.updated_at = now_seconds();
            if thread.title == "新对话" && message.role == "user" && !message.content.is_empty()
            {
                thread.title = auto_title(&message.content);
            }
        }
        state.conversation.push(message.clone());
        let conversation = state.conversation.clone();
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
        self.persist_conversation(&conversation);
    }

    pub fn replace(&self, thread_id: &str, message: ChatMessage) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            if let Some(index) = thread
                .messages
                .iter()
                .position(|candidate| candidate.id == message.id)
            {
                thread.messages[index] = message.clone();
            } else {
                thread.messages.push(message.clone());
            }
            thread.updated_at = now_seconds();
        }
        if let Some(index) = state
            .conversation
            .iter()
            .position(|candidate| candidate.id == message.id)
        {
            state.conversation[index] = message.clone();
        } else {
            state.conversation.push(message.clone());
        }
        let conversation = state.conversation.clone();
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
        self.persist_conversation(&conversation);
    }

    pub fn delete_thread(&self, id: &str) {
        let mut state = self.state.lock();
        state.threads.retain(|thread| thread.id != id);
        if state.active_thread.as_deref() == Some(id) {
            state.active_thread = None;
            state.conversation.clear();
        }
        let threads = state.threads.clone();
        let conversation = state.conversation.clone();
        drop(state);
        self.persist_threads(&threads);
        self.persist_conversation(&conversation);
        self.persist_active();
    }

    pub fn rename_thread(&self, id: &str, title: &str) {
        let mut state = self.state.lock();
        if let Some(thread) = state.threads.iter_mut().find(|thread| thread.id == id) {
            thread.title = title.trim().chars().take(60).collect();
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    pub fn pin_thread(&self, id: &str, pinned: bool) {
        let mut state = self.state.lock();
        if let Some(thread) = state.threads.iter_mut().find(|thread| thread.id == id) {
            thread.pinned_at = if pinned { Some(now_seconds()) } else { None };
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    pub fn set_workspace(&self, thread_id: &str, workspace_id: Option<String>) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            thread.workspace_id = workspace_id;
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    pub fn set_persona(&self, thread_id: &str, persona_id: Option<String>) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            thread.persona_id = persona_id;
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    /// Unbind every thread that was using `persona_id`; returns whether
    /// anything changed so callers can decide to emit a chat snapshot.
    pub fn clear_persona(&self, persona_id: &str) -> bool {
        let mut state = self.state.lock();
        let mut changed = false;
        for thread in state.threads.iter_mut() {
            if thread.persona_id.as_deref() == Some(persona_id) {
                thread.persona_id = None;
                changed = true;
            }
        }
        let threads = state.threads.clone();
        drop(state);
        if changed {
            self.persist_threads(&threads);
        }
        changed
    }

    pub fn set_voice_replies(&self, thread_id: &str, enabled: bool) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            thread.voice_replies = enabled;
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    pub fn set_memory_enabled(&self, thread_id: &str, enabled: bool) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            thread.memory_enabled = enabled;
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    pub fn set_permission_mode(&self, thread_id: &str, mode: crate::permissions::PermissionMode) {
        let mut state = self.state.lock();
        if let Some(thread) = state
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
        {
            thread.permission_mode = mode;
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    #[allow(dead_code)]
    pub fn clear_workspace(&self, workspace_id: &str) {
        let mut state = self.state.lock();
        for thread in state.threads.iter_mut() {
            if thread.workspace_id.as_deref() == Some(workspace_id) {
                thread.workspace_id = None;
            }
        }
        let threads = state.threads.clone();
        drop(state);
        self.persist_threads(&threads);
    }

    pub fn clear_conversation(&self) {
        let mut state = self.state.lock();
        state.conversation.clear();
        state.active_thread = None;
        drop(state);
        self.persist_active();
        self.persist_conversation(&[]);
    }

    pub fn register_cancel(&self, turn_id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        self.state
            .lock()
            .cancellations
            .insert(turn_id.to_string(), token.clone());
        token
    }

    pub fn cancel(&self, turn_id: &str) -> bool {
        if let Some(token) = self.state.lock().cancellations.remove(turn_id) {
            token.cancel();
            true
        } else {
            false
        }
    }

    pub fn forget_cancel(&self, turn_id: &str) {
        self.state.lock().cancellations.remove(turn_id);
    }

    pub fn thread_workspace(&self, thread_id: &str) -> Option<String> {
        self.state
            .lock()
            .threads
            .iter()
            .find(|thread| thread.id == thread_id)
            .and_then(|thread| thread.workspace_id.clone())
    }

    pub fn thread_persona(&self, thread_id: &str) -> Option<String> {
        self.state
            .lock()
            .threads
            .iter()
            .find(|thread| thread.id == thread_id)
            .and_then(|thread| thread.persona_id.clone())
    }

    /// The conversation's permission mode. A thread that cannot be found keeps
    /// asking, so an unknown id never widens what runs unattended.
    pub fn thread_permission(&self, thread_id: &str) -> crate::permissions::PermissionMode {
        self.state
            .lock()
            .threads
            .iter()
            .find(|thread| thread.id == thread_id)
            .map(|thread| thread.permission_mode)
            .unwrap_or_default()
    }

    pub fn thread_messages(&self, thread_id: &str) -> Vec<ChatMessage> {
        self.state
            .lock()
            .threads
            .iter()
            .find(|thread| thread.id == thread_id)
            .map(|thread| thread.messages.clone())
            .unwrap_or_default()
    }

    pub fn thread_title(&self, thread_id: &str) -> Option<String> {
        self.state
            .lock()
            .threads
            .iter()
            .find(|thread| thread.id == thread_id)
            .map(|thread| thread.title.clone())
    }

    pub fn has_active_turns(&self) -> bool {
        !self.state.lock().cancellations.is_empty()
    }

    fn persist_threads(&self, threads: &[ChatThread]) {
        // Blank conversations live only in memory: the draft must not occupy a
        // history slot, or every visit to 「新建对话」 would add one more.
        let mut rows: Vec<ChatThread> = threads
            .iter()
            .filter(|thread| !thread.messages.is_empty())
            .cloned()
            .collect();
        rows.truncate(200);
        let _ = write_json(&self.history_path, &rows);
    }

    fn persist_conversation(&self, conversation: &[ChatMessage]) {
        let _ = write_json(&self.conversation_path, &conversation);
    }

    fn persist_active(&self) {
        let active = self.state.lock().active_thread.clone();
        let value = json!({ "threadId": active });
        let _ = write_json(&self.active_path, &value);
    }
}

fn auto_title(content: &str) -> String {
    let first = content.lines().next().unwrap_or(content).trim();
    let mut title: String = first.chars().take(28).collect();
    if first.chars().count() > 28 {
        title.push('…');
    }
    if title.is_empty() {
        "新对话".into()
    } else {
        title
    }
}

fn write_json<T: Serialize>(path: &PathBuf, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string(value).map_err(|error| error.to_string())?;
    let temp = path.with_extension("tmp");
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temp, path).map_err(|error| error.to_string())
}

pub struct StreamOutcome {
    pub seconds: f64,
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub tool_results: Vec<ToolResult>,
    /// Images drawn by `generate_images` during this turn. They are attached
    /// to the assistant message (and therefore the gallery) by the caller.
    pub image_paths: Vec<String>,
    /// Canvas/count caption for those images (e.g. `1024x1024 · 3 张`).
    pub image_note: Option<String>,
    pub image_seed: Option<u64>,
    pub image_model: Option<String>,
    /// A video recalled from media memory during this turn.
    pub video_path: Option<String>,
    pub video_note: Option<String>,
    /// WAVs spoken by `generate_speech` during this turn, plus the caption and
    /// the last spoken text (used as the transcript when the model wrote none).
    pub speech_paths: Vec<String>,
    pub speech_note: Option<String>,
    pub speech_text: Option<String>,
    /// True when the reply already played through the native player while it
    /// was streamed; the caller must not autoplay the first WAV again.
    pub speech_played: bool,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub cached_tokens: u64,
    pub reasoning_tokens: Option<u64>,
    pub first_token_seconds: Option<f64>,
    pub finish_reason: Option<String>,
    pub interrupted: bool,
}

pub struct StreamRequest<'a> {
    pub state: &'a Arc<crate::state::AppState>,
    pub engine: &'a str,
    pub model: &'a str,
    pub thread_id: &'a str,
    pub turn_id: &'a str,
    pub cancel: CancellationToken,
    pub use_memory: bool,
    /// The per-conversation voice switch. It changes the prompt so actions can
    /// be kept in annotations the TTS filter skips.
    pub voice_replies: bool,
}

pub async fn run_turn(request: StreamRequest<'_>) -> Result<StreamOutcome, String> {
    let state = request.state;
    let messages = state.chat.thread_messages(request.thread_id);
    let workspace = state
        .chat
        .thread_workspace(request.thread_id)
        .filter(|id| state.workspaces.contains(id));
    let descriptor = state
        .packs
        .read()
        .latest(request.engine)
        .map(|pack| pack.descriptor())
        .unwrap_or_else(|| crate::engine::descriptor::descriptor(request.engine));
    let tool_capable = descriptor
        .capabilities
        .iter()
        .any(|capability| capability == "tool-use");
    // The enabled toolbox decides which tools exist. Filesystem recipes need a
    // workspace, while `web.*` recipes also run in plain conversations;
    // `definitions` filters accordingly. Skills are directory instructions and
    // also work without a workspace. `tool-use` only picks the wire format:
    // engines that never declared it still get the catalog and answer with a
    // ```tool block.
    let toolbox_allowed = crate::tools::available(state);
    let skills = state.skills.resolve(workspace.as_deref());
    // Drawing is an app-level capability backed by its own MLX-Serve helper
    // runtime, so every chat model gets `generate_images` whenever an image
    // model is installed. It does not hot-swap this engine.
    let image_models = crate::images::image_models(state);
    let default_image = crate::images::default_image_model(state, &image_models);
    let image_tool = crate::images::tool_definition(
        &image_models,
        default_image.as_ref().map(|row| row.id.as_str()),
    );
    // Speech is the same app-level pattern: a separate MLX-Serve helper keeps
    // the chat weights resident, and every chat model can ask to speak. While
    // the conversation's voice switch is on the final answer is synthesized
    // automatically, so `generate_speech` is not advertised: the reply itself
    // is the script and the model must not split it into a caption + audio.
    let (speech_models, speech_tool, voice_speech_model) = if request.voice_replies {
        // The voice reply is synthesized from the answer itself, sentence by
        // sentence while the model writes. Keep the model here even though
        // the tool is not advertised.
        let models = crate::tts::speech_models(state);
        let default = crate::tts::default_speech_model(state, &models);
        (Vec::new(), None, default)
    } else {
        let models = crate::tts::speech_models(state);
        let default = crate::tts::default_speech_model(state, &models);
        let tool =
            crate::tts::tool_definition(&models, default.as_ref().map(|row| row.id.as_str()));
        (models, tool, None)
    };
    // Images attached to the user's message double as references when the
    // model asks for a repaint instead of a fresh prompt.
    let turn_images = messages
        .iter()
        .rev()
        .find(|message| message.role == "user")
        .map(|message| message.user_image_paths.clone())
        .unwrap_or_default();
    let invoked_skill = messages
        .iter()
        .rev()
        .find(|message| message.role == "user")
        .and_then(|message| message.skill.as_deref())
        .and_then(|id| {
            skills
                .iter()
                .find(|skill| skill.id.eq_ignore_ascii_case(id))
                .cloned()
        });

    state.emit(
        "chat://phase",
        json!({"threadId": request.thread_id, "turnId": request.turn_id, "phase": "准备模型"}),
    );
    let view = state
        .runtime
        .prepare_model(state, request.engine, request.model)
        .await?;
    let port = view.port.ok_or_else(|| "引擎没有可用端口".to_string())?;
    // 模型已经可用：准备阶段到此结束，后续只留「工作中」一行（与原生一致）。
    state.emit(
        "chat://phase",
        json!({"threadId": request.thread_id, "turnId": request.turn_id, "phase": ""}),
    );
    // Voice replies are spoken as they are written: complete sentences go to
    // the speech helper while the chat model is still streaming, so the first
    // WAV starts one sentence into the answer instead of after the last one.
    // VoiceDesign cannot keep one timbre across separate requests, so it gets
    // a warmed helper and one request for the whole answer instead.
    // The helper is warmed on the first delta, after prompt processing.
    let mut speech_pipeline = voice_speech_model.as_ref().map(|model| {
        crate::tts::SpeechPipeliner::start(
            state.clone(),
            model.clone(),
            request.thread_id.to_string(),
            request.turn_id.to_string(),
            request.cancel.clone(),
            crate::tts::supports_sentence_streaming(state, model),
        )
    });
    let client = &state.http;
    let meter_id = state.meter.start(
        request.engine,
        request.model,
        "chat",
        "flashCat",
        Some(request.thread_id),
    );
    let started = now_seconds();
    let mut first_token_at: Option<f64> = None;
    let mut content = String::new();
    let mut reasoning = String::new();
    let mut all_calls: Vec<ToolCall> = Vec::new();
    let mut all_results: Vec<ToolResult> = Vec::new();
    let mut extra: Vec<Value> = Vec::new();
    let mut usage = Usage::default();
    let mut finish_reason = None;
    let mut interrupted = false;
    let mut rounds = 0;
    let mut generated_images: Vec<String> = Vec::new();
    let mut generated_note: Option<String> = None;
    let mut generated_image_seed: Option<u64> = None;
    let mut generated_image_model: Option<String> = None;
    let mut generated_video: Option<String> = None;
    let mut generated_video_note: Option<String> = None;
    let mut generated_speech: Vec<String> = Vec::new();
    let mut speech_note: Option<String> = None;
    let mut speech_text: Option<String> = None;
    // Same budget as the native app: a turn can draw eight images even when
    // the model keeps asking for one more.
    let mut image_allowance = 8usize;
    // Four spoken lines is already a long voice reply; more is a tool loop.
    let mut speech_allowance = crate::tts::MAX_SPEECH_PER_CALL;

    // Native parity: eight tool rounds. A skill router may need
    // read-router → read-nested-skill → answer in separate rounds.
    let initial_settings = state.settings.read().value.clone();
    let persona_skill_enabled = skills
        .iter()
        .any(|skill| skill.id.eq_ignore_ascii_case(crate::personas::SKILL_ID));
    let voice_skill_enabled = skills
        .iter()
        .any(|skill| skill.id.eq_ignore_ascii_case(crate::voices::SKILL_ID));
    let memory_active = initial_settings.memory_enabled && request.use_memory;
    let recent_user_messages: Vec<String> = messages
        .iter()
        .filter(|message| message.role == "user" && !message.content.trim().is_empty())
        .rev()
        .take(4)
        .map(|message| message.content.clone())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let (memory_prompt_block, memory_guidance_block) = if memory_active {
        let selection = state
            .memory
            .select_for_prompt(&recent_user_messages, initial_settings.memory_max_items);
        let recalled_ids: Vec<String> =
            selection.items.iter().map(|item| item.id.clone()).collect();
        state.memory.touch_recalled(&recalled_ids);
        (
            crate::memory::prompt_block(&selection),
            Some(crate::memory::guidance(
                tool_capable,
                &initial_settings.memory_capture_mode,
            )),
        )
    } else {
        (None, None)
    };

    while rounds < 8 {
        rounds += 1;
        let mut settings = state.settings.read().value.clone();
        // Re-read on every round: a tool call in round 1 can create, update,
        // or switch the active persona for subsequent rounds in the same turn.
        let thread_persona_id = state.chat.thread_persona(request.thread_id);
        let active_persona = thread_persona_id
            .as_deref()
            .and_then(|id| state.personas.get(id));
        if let Some(persona) = &active_persona {
            persona.apply_to_settings(&mut settings);
        }
        let active_identity = active_persona
            .as_ref()
            .map(|persona| persona.identity.clone())
            .unwrap_or_else(|| settings.assistant_identity.clone());
        // Re-read on every round: the composer can switch the permission mode
        // while the turn is running, and the prompt must describe the mode the
        // next approval request will actually use.
        let permission_mode = state.chat.thread_permission(request.thread_id);
        let round_memory_active = settings.memory_enabled && request.use_memory;
        // Re-read on every round: tool.create / delete can change the table in
        // the middle of one turn, and the next request must see it.
        let mut tool_definitions = if toolbox_allowed {
            crate::tools::definitions(state, workspace.is_some())
        } else {
            Vec::new()
        };
        if !skills.is_empty() {
            tool_definitions.push(crate::skills::definition());
        }
        if let Some(tool) = &image_tool {
            tool_definitions.push(tool.clone());
        }
        if let Some(tool) = &speech_tool {
            tool_definitions.push(tool.clone());
        }
        if round_memory_active {
            tool_definitions.extend(crate::memory::tool_definitions());
            tool_definitions.extend(crate::learning::tool_definitions());
        }
        if persona_skill_enabled {
            tool_definitions.extend(crate::personas::tool_definitions());
        }
        if voice_skill_enabled {
            tool_definitions.extend(crate::voices::tool_definitions());
        }
        tool_definitions.extend(crate::personas::identity_tool_definitions());
        tool_definitions.extend(crate::personas::user_identity_tool_definitions());
        // The in-app browser is global like drawing: no workspace, no plugin.
        tool_definitions.extend(crate::browser::tool_definitions());
        let tools_enabled = !tool_definitions.is_empty();
        let mut blocks = vec![current_time_context()];
        if let Some(identity_block) = active_identity.prompt_block(
            active_persona.as_ref().map(|persona| persona.name.as_str()),
            image_tool.is_some(),
        ) {
            blocks.push(identity_block);
        }
        if let Some(block) = settings
            .user_identity
            .user_prompt_block(image_tool.is_some())
        {
            blocks.push(block);
        }
        if let Some(block) = &memory_prompt_block {
            blocks.push(block.clone());
        }
        if toolbox_allowed {
            blocks.push(crate::tools::guidance(
                state,
                workspace.as_deref(),
                tool_capable,
                permission_mode,
            ));
        }
        if !skills.is_empty() {
            blocks.push(crate::skills::guidance(&skills, tool_capable));
        }
        if image_tool.is_some() {
            blocks.push(crate::images::guidance(&image_models, tool_capable));
        }
        if speech_tool.is_some() {
            blocks.push(crate::tts::guidance(&speech_models, tool_capable));
        }
        if request.voice_replies {
            blocks.push(crate::tts::voice_reply_guidance());
        }
        if round_memory_active {
            if let Some(block) = &memory_guidance_block {
                blocks.push(block.clone());
            }
            blocks.push(crate::learning::guidance(tool_capable));
        }
        if persona_skill_enabled {
            blocks.push(crate::personas::guidance(tool_capable));
        }
        if voice_skill_enabled {
            blocks.push(crate::voices::guidance(tool_capable));
        }
        blocks.push(crate::personas::identity_guidance(tool_capable));
        blocks.push(crate::personas::user_identity_guidance(tool_capable));
        if crate::browser::available() {
            blocks.push(crate::browser::guidance(
                tool_capable,
                toolbox_allowed,
                permission_mode,
            ));
        }
        if let Some(skill) = &invoked_skill {
            blocks.push(crate::skills::injection(skill));
        }
        if !blocks.is_empty() {
            settings.system_prompt = merge_prompt(&settings.system_prompt, &blocks);
        }
        // Native-format engines take the JSON schema; everyone else sees only
        // the catalog in the system prompt and replies in text.
        let wire_tools: &[Value] = if tool_capable { &tool_definitions } else { &[] };
        let body = build_request(&settings, request.model, &messages, &extra, wire_tools)?;
        // Give the meter what the prefill bar needs before the engine counts
        // anything: an estimated prompt denominator and the output cap, the
        // only thing a decode ETA can be built from. The estimate counts the
        // messages, not the request envelope's plumbing keys.
        let prompt_estimate = body
            .get("messages")
            .map(crate::metrics::estimate_message_tokens)
            .unwrap_or(0);
        state
            .meter
            .set_prompt_tokens(&meter_id, prompt_estimate, false);
        if settings.max_tokens > 0 {
            state
                .meter
                .set_max_output(&meter_id, settings.max_tokens as u64);
        }
        let response = client
            .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("Accept", "text/event-stream")
            .header("Content-Type", "application/json")
            .json(&body)
            .timeout(Duration::from_secs(600))
            .send()
            .await
            .map_err(|error| format!("请求引擎失败：{error}"))?;
        if !response.status().is_success() {
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            return Err(format!(
                "引擎返回 {}：{}",
                status.as_u16(),
                text.chars().take(400).collect::<String>()
            ));
        }

        let mut round_content = String::new();
        let mut round_reasoning = String::new();
        let mut round_calls: Vec<ToolCall> = Vec::new();
        let mut round_usage = Usage::default();
        let mut buffer = String::new();
        let mut stream = response.bytes_stream();
        let mut pending_content = String::new();
        let mut pending_reasoning = String::new();
        let mut pending_tools = false;
        let mut last_emit: Option<tokio::time::Instant> = None;

        macro_rules! flush_delta {
            () => {
                if !pending_content.is_empty() || !pending_reasoning.is_empty() || pending_tools {
                    let content_out = std::mem::take(&mut pending_content);
                    let reasoning_out = std::mem::take(&mut pending_reasoning);
                    let tools_out: &[ToolCall] = if pending_tools { &round_calls } else { &[] };
                    state.emit(
                        "chat://delta",
                        json!({
                            "threadId": request.thread_id,
                            "turnId": request.turn_id,
                            "content": content_out,
                            "reasoning": reasoning_out,
                            "toolCalls": tools_out,
                        }),
                    );
                    pending_tools = false;
                    last_emit = Some(tokio::time::Instant::now());
                }
            };
        }

        loop {
            let has_pending =
                !pending_content.is_empty() || !pending_reasoning.is_empty() || pending_tools;
            let flush_at = last_emit
                .map(|at| at + DELTA_FLUSH_INTERVAL)
                .unwrap_or_else(tokio::time::Instant::now);

            tokio::select! {
                _ = request.cancel.cancelled() => {
                    interrupted = true;
                    break;
                }
                _ = tokio::time::sleep_until(flush_at), if has_pending => {
                    flush_delta!();
                }
                chunk = stream.next() => {
                    let Some(chunk) = chunk else { break };
                    let chunk = chunk.map_err(|error| format!("读取流失败：{error}"))?;
                    buffer.push_str(&String::from_utf8_lossy(&chunk));
                    while let Some(index) = buffer.find('\n') {
                        let line = buffer[..index].trim_end_matches('\r').to_string();
                        buffer.drain(..=index);
                        let Some(payload) = line.strip_prefix("data:") else { continue };
                        let payload = payload.trim();
                        if payload.is_empty() || payload == "[DONE]" {
                            continue;
                        }
                        let Ok(value) = serde_json::from_str::<Value>(payload) else { continue };
                        let delta = value
                            .get("choices")
                            .and_then(Value::as_array)
                            .and_then(|rows| rows.first())
                            .cloned()
                            .unwrap_or(Value::Null);
                        let piece = delta
                            .get("delta")
                            .and_then(|delta| delta.get("content"))
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let reason = reasoning_text(delta.get("delta").unwrap_or(&Value::Null));
                        let delta_calls = delta
                            .get("delta")
                            .and_then(|delta| delta.get("tool_calls"))
                            .and_then(Value::as_array);
                        let has_calls = delta_calls.map(|rows| !rows.is_empty()).unwrap_or(false);
                        if (!piece.is_empty() || !reason.is_empty() || has_calls)
                            && first_token_at.is_none()
                        {
                            first_token_at = Some(now_seconds());
                            state.meter.first_token(&meter_id);
                        }
                        if !piece.is_empty() {
                            round_content.push_str(piece);
                            pending_content.push_str(piece);
                            state.meter.add_text(&meter_id, piece);
                            if let Some(pipeline) = speech_pipeline.as_mut() {
                                pipeline.push(piece);
                            }
                        }
                        if !reason.is_empty() {
                            round_reasoning.push_str(&reason);
                            pending_reasoning.push_str(&reason);
                            state.meter.add_text(&meter_id, &reason);
                        }
                        if let Some(delta_calls) = delta_calls {
                            if !delta_calls.is_empty() {
                                merge_tool_calls(&mut round_calls, delta_calls);
                                pending_tools = true;
                            }
                        }
                        if let Some(reason) = delta.get("finish_reason").and_then(Value::as_str) {
                            finish_reason = Some(reason.to_string());
                        }
                        if let Some(raw_usage) = value.get("usage").filter(|usage| !usage.is_null()) {
                            round_usage = Usage::parse(raw_usage);
                            if round_usage.prompt_tokens > 0 {
                                state.meter.set_prompt_tokens(
                                    &meter_id,
                                    round_usage.prompt_tokens,
                                    true,
                                );
                            }
                        }
                    }
                    let ready_to_flush = last_emit
                        .map(|at| at.elapsed() >= DELTA_FLUSH_INTERVAL)
                        .unwrap_or(true);
                    if ready_to_flush {
                        flush_delta!();
                    }
                }
            }
        }
        if !interrupted && buffer.trim().starts_with("data:") {
            if let Some(payload) = buffer.trim().strip_prefix("data:") {
                let payload = payload.trim();
                if payload != "[DONE]" {
                    if let Ok(value) = serde_json::from_str::<Value>(payload) {
                        if let Some(choices) = value.get("choices").and_then(Value::as_array) {
                            if let Some(delta) = choices.first().and_then(|row| row.get("delta")) {
                                if let Some(piece) = delta.get("content").and_then(Value::as_str) {
                                    if !piece.is_empty() {
                                        round_content.push_str(piece);
                                        pending_content.push_str(piece);
                                        if let Some(pipeline) = speech_pipeline.as_mut() {
                                            pipeline.push(piece);
                                        }
                                    }
                                }
                                let reason = reasoning_text(delta);
                                if !reason.is_empty() {
                                    round_reasoning.push_str(&reason);
                                    pending_reasoning.push_str(&reason);
                                }
                            }
                        }
                        if let Some(raw_usage) = value.get("usage").filter(|usage| !usage.is_null())
                        {
                            round_usage = Usage::parse(raw_usage);
                            if round_usage.prompt_tokens > 0 {
                                // The engine's count beats the meter's estimate
                                // for the prefill bar's denominator.
                                state.meter.set_prompt_tokens(
                                    &meter_id,
                                    round_usage.prompt_tokens,
                                    true,
                                );
                            }
                        }
                    }
                }
            }
        }
        if !interrupted
            && (!pending_content.is_empty() || !pending_reasoning.is_empty() || pending_tools)
        {
            let content_out = std::mem::take(&mut pending_content);
            let reasoning_out = std::mem::take(&mut pending_reasoning);
            let tools_out: &[ToolCall] = if pending_tools { &round_calls } else { &[] };
            state.emit(
                "chat://delta",
                json!({
                    "threadId": request.thread_id,
                    "turnId": request.turn_id,
                    "content": content_out,
                    "reasoning": reasoning_out,
                    "toolCalls": tools_out,
                }),
            );
        }

        // Text-protocol engines answer with a ```tool block mixed into the
        // prose. Pull the calls out before the visible text is accumulated, so
        // the transcript never shows the wire format the model was taught.
        let mut raw_text_calls = false;
        let mut raw_content = String::new();
        if !interrupted && tools_enabled && round_calls.is_empty() {
            let parsed = crate::text_tools::parse(&round_content);
            if !parsed.calls.is_empty() {
                raw_content = std::mem::take(&mut round_content);
                round_calls = parsed.calls;
                round_content = parsed.visible;
                raw_text_calls = true;
            }
        }
        if !round_content.is_empty() {
            if !content.is_empty() {
                content.push_str("\n\n");
            }
            content.push_str(&round_content);
        }
        if !round_reasoning.is_empty() {
            if !reasoning.is_empty() {
                reasoning.push_str("\n\n");
            }
            reasoning.push_str(&round_reasoning);
        }
        usage.merge_round(round_usage);

        if interrupted || !tools_enabled || round_calls.is_empty() {
            all_calls.extend(round_calls);
            break;
        }

        let mut round_results: Vec<ToolResult> = Vec::new();
        for call in &round_calls {
            state.emit(
                "chat://tool",
                json!({
                    "threadId": request.thread_id,
                    "turnId": request.turn_id,
                    "call": call,
                    "status": "running",
                }),
            );
            let outcome = execute_call(
                state,
                request.thread_id,
                request.turn_id,
                workspace.as_deref(),
                &turn_images,
                image_allowance,
                speech_allowance,
                request.voice_replies,
                call,
                &request.cancel,
            )
            .await;
            if !outcome.images.is_empty() {
                image_allowance = image_allowance.saturating_sub(outcome.images.len());
                generated_images.extend(outcome.images.iter().cloned());
                if let Some(note) = outcome.note.clone() {
                    generated_note = Some(note);
                }
                if outcome.image_seed.is_some() {
                    generated_image_seed = outcome.image_seed;
                }
                if outcome.image_model.is_some() {
                    generated_image_model = outcome.image_model;
                }
            }
            if let Some(video) = outcome.video.clone() {
                generated_video = Some(video);
                if outcome.note.is_some() {
                    generated_video_note = outcome.note;
                }
            }
            if !outcome.speech.is_empty() {
                speech_allowance = speech_allowance.saturating_sub(outcome.speech.len());
                generated_speech.extend(outcome.speech.iter().cloned());
                if let Some(note) = outcome.speech_note.clone() {
                    speech_note = Some(note);
                }
                if let Some(text) = outcome.speech_text.clone() {
                    speech_text = Some(text);
                }
            }
            // Helper calls ran on their own runtime; the foreground engine was
            // never swapped, so only the phase line needs clearing.
            if call.name == crate::images::TOOL_NAME
                || call.name == crate::tts::TOOL_NAME
                || call.name == crate::voices::TOOL_PREVIEW
            {
                state.emit(
                    "chat://phase",
                    json!({"threadId": request.thread_id, "turnId": request.turn_id, "phase": ""}),
                );
            }
            let result = outcome.content;
            state.emit(
                "chat://tool",
                json!({
                    "threadId": request.thread_id,
                    "turnId": request.turn_id,
                    "call": call,
                    "status": "done",
                    "result": result.chars().take(4000).collect::<String>(),
                }),
            );
            round_results.push(ToolResult {
                call_id: call.id.clone(),
                content: result,
            });
            if request.cancel.is_cancelled() {
                interrupted = true;
                break;
            }
        }
        if raw_text_calls {
            // The text protocol has no wire-level call/result pairing: replay
            // the model's own block, then hand each result back as a user turn,
            // the same shape the native app sends.
            extra.push(json!({"role": "assistant", "content": raw_content}));
            for (index, result) in round_results.iter().enumerate() {
                let name = round_calls
                    .get(index)
                    .map(|call| call.name.as_str())
                    .unwrap_or("tool");
                extra.push(json!({
                    "role": "user",
                    "content": format!("工具 {name} 的结果（{}）：\n{}", result.call_id, result.content),
                }));
            }
        } else {
            let mut assistant_row = json!({
                "role": "assistant",
                "tool_calls": round_calls.iter().map(|call| json!({
                    "id": call.id,
                    "type": "function",
                    "function": {"name": call.name, "arguments": call.arguments}
                })).collect::<Vec<_>>()
            });
            if !round_content.is_empty() {
                assistant_row["content"] = Value::String(round_content);
            }
            extra.push(assistant_row);
            for result in &round_results {
                extra.push(json!({
                    "role": "tool",
                    "tool_call_id": result.call_id,
                    "content": result.content,
                }));
            }
        }
        all_results.extend(round_results);
        all_calls.extend(round_calls);
        if interrupted {
            break;
        }
    }

    let elapsed = (now_seconds() - started).max(0.0);
    let first_token_seconds = first_token_at.map(|at| (at - started).max(0.0));
    let _ = state.meter.finish(
        &meter_id,
        usage.prompt_tokens,
        if usage.completion_tokens > 0 {
            usage.completion_tokens
        } else {
            estimate_tokens(&content)
                + estimate_tokens(&reasoning)
                + all_calls
                    .iter()
                    .map(|call| estimate_tokens(&call.arguments))
                    .sum::<u64>()
        },
        usage.cached_tokens,
        finish_reason.clone(),
        None,
    );
    // The text is complete; let the last sentence finish synthesizing and
    // collect the WAVs in speaking order. Speech has its own meter, so the chat
    // timing above already excludes this wait.
    let mut speech_played = false;
    if let Some(pipeline) = speech_pipeline.take() {
        let streamed = pipeline.finish().await;
        speech_played = streamed.played;
        if generated_speech.is_empty() {
            generated_speech = streamed.paths;
            if speech_note.is_none() {
                speech_note = streamed.note;
            }
        }
    }
    Ok(StreamOutcome {
        seconds: elapsed,
        content,
        reasoning,
        tool_calls: all_calls,
        tool_results: all_results,
        image_paths: generated_images,
        image_note: generated_note,
        image_seed: generated_image_seed,
        image_model: generated_image_model,
        video_path: generated_video,
        video_note: generated_video_note,
        speech_paths: generated_speech,
        speech_note,
        speech_text,
        speech_played,
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        cached_tokens: usage.cached_tokens,
        reasoning_tokens: usage.reasoning_tokens,
        first_token_seconds,
        finish_reason,
        interrupted,
    })
}

struct CallOutcome {
    content: String,
    /// Images this call produced, already saved under the support directory.
    images: Vec<String>,
    /// Caption for those images (canvas and count).
    note: Option<String>,
    image_seed: Option<u64>,
    image_model: Option<String>,
    /// A video this call attached (recalled from the agent's media memory).
    video: Option<String>,
    /// WAVs this call produced, plus the caption and spoken text.
    speech: Vec<String>,
    speech_note: Option<String>,
    speech_text: Option<String>,
}

impl CallOutcome {
    fn text(content: String) -> Self {
        Self {
            content,
            images: Vec::new(),
            note: None,
            image_seed: None,
            image_model: None,
            video: None,
            speech: Vec::new(),
            speech_note: None,
            speech_text: None,
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn execute_call(
    state: &Arc<crate::state::AppState>,
    thread_id: &str,
    turn_id: &str,
    workspace: Option<&str>,
    turn_images: &[String],
    image_allowance: usize,
    speech_allowance: usize,
    voice_replies: bool,
    call: &ToolCall,
    cancel: &CancellationToken,
) -> CallOutcome {
    if call.name == crate::images::TOOL_NAME {
        // Not a filesystem tool: it works without a workspace because the
        // engine and the image models are global.
        let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
        return match crate::images::run_tool(
            state,
            &args,
            turn_images,
            image_allowance,
            thread_id,
            turn_id,
            cancel,
        )
        .await
        {
            Ok(generated) => {
                let extra_identity = if generated.auto_saved_identity {
                    "已同时把第一张成图与该 seed/模型锁定为你的官方形象照证据。"
                } else if generated.auto_saved_user_identity {
                    "已同时把第一张成图与该 seed/模型锁定为用户本人的形象照证据。"
                } else {
                    ""
                };
                CallOutcome {
                    content: format!(
                        "已生成 {} 张图片（{}；seed: {}；模型: {}）：{}。{extra_identity}图片已自动附在你的回复里，不要重复调用。",
                        generated.paths.len(),
                        generated.note,
                        generated.seed,
                        generated.model,
                        generated.paths.join("、")
                    ),
                    images: generated.paths,
                    note: Some(generated.note),
                    image_seed: Some(generated.seed),
                    image_model: Some(generated.model),
                    video: None,
                    speech: Vec::new(),
                    speech_note: None,
                    speech_text: None,
                }
            }
            Err(error) => CallOutcome::text(format!("画图失败：{error}")),
        };
    }
    if call.name == crate::tts::TOOL_NAME {
        // A cached prompt from an older turn may still teach the model the
        // text protocol. Voice mode synthesizes the final answer itself, so
        // refuse the tool instead of splitting the answer into caption + WAV.
        if voice_replies {
            return CallOutcome::text(
                "本对话已开启语音回复，最终正文会自动合成为语音，不需要调用 generate_speech。直接写最终回答。"
                    .into(),
            );
        }
        // Speech is global like drawing: no workspace required, and the
        // dedicated helper keeps the foreground model loaded.
        let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
        return match crate::tts::run_tool(
            state,
            &args,
            speech_allowance,
            thread_id,
            turn_id,
            cancel,
        )
        .await
        {
            Ok(generated) => CallOutcome {
                content: format!(
                    "语音已生成（{}），已作为可播放的语音消息附在你的回复里。不要重复朗读同一段文字。",
                    generated.note
                ),
                images: Vec::new(),
                note: None,
                image_seed: None,
                image_model: None,
                video: None,
                speech: generated.paths,
                speech_note: Some(generated.note),
                speech_text: Some(generated.text),
            },
            Err(error) => CallOutcome::text(format!("语音生成失败：{error}")),
        };
    }
    if call.name == crate::skills::TOOL_NAME {
        let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
        return CallOutcome::text(match state.skills.read_tool(workspace, &args) {
            Ok(text) => text,
            Err(error) => format!("错误：{error}"),
        });
    }
    if crate::learning::is_tool(&call.name) {
        let outcome = crate::learning::execute_tool(state, thread_id, call, cancel).await;
        return CallOutcome {
            content: outcome.content,
            images: outcome.images,
            note: outcome.note,
            image_seed: None,
            image_model: None,
            video: outcome.videos.first().cloned(),
            speech: Vec::new(),
            speech_note: None,
            speech_text: None,
        };
    }
    if crate::memory::is_memory_tool(&call.name) {
        return CallOutcome::text(crate::memory::execute_tool(state, thread_id, call));
    }
    if crate::personas::is_persona_tool(&call.name) {
        return CallOutcome::text(crate::personas::execute_tool(state, thread_id, call));
    }
    if crate::voices::is_voice_tool(&call.name) {
        let outcome = crate::voices::execute_tool(
            state,
            thread_id,
            turn_id,
            speech_allowance,
            voice_replies,
            call,
            cancel,
        )
        .await;
        return CallOutcome {
            content: outcome.content,
            images: Vec::new(),
            note: None,
            image_seed: None,
            image_model: None,
            video: None,
            speech: outcome.speech,
            speech_note: outcome.speech_note,
            speech_text: outcome.speech_text,
        };
    }
    if crate::personas::is_identity_tool(&call.name) {
        return CallOutcome::text(crate::personas::execute_identity_tool(
            state,
            thread_id,
            turn_images,
            call,
        ));
    }
    if crate::personas::is_user_identity_tool(&call.name) {
        return CallOutcome::text(crate::personas::execute_user_identity_tool(
            state,
            turn_images,
            call,
        ));
    }
    if crate::browser::is_tool(&call.name) {
        let args: Value = serde_json::from_str(&call.arguments).unwrap_or(Value::Null);
        return CallOutcome::text(
            crate::browser::run_tool(state, &call.name, &args, thread_id, turn_id, cancel, false)
                .await,
        );
    }
    CallOutcome::text(
        crate::tools::execute(state, thread_id, turn_id, workspace, call, cancel).await,
    )
}

pub(crate) fn merge_prompt(base: &str, blocks: &[String]) -> String {
    let mut prompt = base.trim().to_string();
    for block in blocks
        .iter()
        .map(|block| block.trim())
        .filter(|block| !block.is_empty())
    {
        if !prompt.is_empty() {
            prompt.push_str("\n\n");
        }
        prompt.push_str(block);
    }
    prompt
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

pub(crate) fn current_time_context() -> String {
    let now = Local::now();
    format!(
        "【当前时间基准】今天是 {}（{}），本机时区 UTC{}。每条用户消息开头带有发送时间标签（如 [2026-12-04 周五 17:05]），这就是用户说话时的真实本地时间；请自然感知当前早晚、饭点、周末与多轮间隔，不必在回复里刻意重复时间戳。",
        now.format("%Y-%m-%d"),
        weekday_zh(now.weekday()),
        now.format("%:z"),
    )
}

fn format_user_timestamp(created_at: Option<f64>) -> Option<String> {
    let ts = created_at.filter(|value| value.is_finite() && *value > 0.0)?;
    let dt = DateTime::from_timestamp(ts as i64, 0)?.with_timezone(&Local);
    Some(format!(
        "[{} {} {}]",
        dt.format("%Y-%m-%d"),
        weekday_zh(dt.weekday()),
        dt.format("%H:%M")
    ))
}

pub(crate) fn build_request(
    settings: &crate::settings::Settings,
    model: &str,
    messages: &[ChatMessage],
    extra: &[Value],
    tools: &[Value],
) -> Result<Value, String> {
    let mut rows: Vec<Value> = Vec::new();
    if !settings.system_prompt.trim().is_empty() {
        rows.push(json!({"role": "system", "content": settings.system_prompt.trim()}));
    }
    for message in messages {
        if message.role == "assistant" && message.is_empty_assistant() {
            continue;
        }
        if message.role == "tool" {
            let Some(call_id) = message
                .tool_results
                .first()
                .map(|result| result.call_id.clone())
            else {
                continue;
            };
            rows.push(json!({"role": "tool", "tool_call_id": call_id, "content": message.content}));
            continue;
        }
        if !message.tool_calls.is_empty() {
            let calls: Vec<Value> = message
                .tool_calls
                .iter()
                .map(|call| {
                    json!({
                        "id": call.id,
                        "type": "function",
                        "function": {"name": call.name, "arguments": call.arguments}
                    })
                })
                .collect();
            let mut row = json!({"role": "assistant", "tool_calls": calls});
            if !message.content.is_empty() {
                row["content"] = Value::String(message.content.clone());
            }
            rows.push(row);
            for result in &message.tool_results {
                rows.push(json!({
                    "role": "tool",
                    "tool_call_id": result.call_id,
                    "content": result.content,
                }));
            }
            continue;
        }
        if message.content.is_empty() && message.user_image_paths.is_empty() {
            continue;
        }
        // A `/skill-name` command is for the transcript and the system prompt;
        // the model receives the rest of the sentence without the token.
        let content = match message
            .skill
            .as_deref()
            .filter(|skill| !skill.is_empty() && message.role == "user")
        {
            Some(skill) => {
                let stripped = crate::skills::strip_invocation(&message.content);
                if stripped.is_empty() && message.user_image_paths.is_empty() {
                    format!("使用技能 {skill}。")
                } else {
                    stripped
                }
            }
            None => message.content.clone(),
        };
        if content.is_empty() && message.user_image_paths.is_empty() {
            continue;
        }
        let stamp = if message.role == "user" {
            format_user_timestamp(message.created_at)
        } else {
            None
        };
        if message.user_image_paths.is_empty() {
            let final_content = match stamp {
                Some(tag) => format!("{tag}\n{content}"),
                None => content,
            };
            rows.push(json!({"role": message.role, "content": final_content}));
        } else {
            let mut parts: Vec<Value> = Vec::new();
            let text_part = match (stamp, content.is_empty()) {
                (Some(tag), false) => Some(format!("{tag}\n{content}")),
                (Some(tag), true) => Some(tag),
                (None, false) => Some(content),
                (None, true) => None,
            };
            if let Some(text) = text_part {
                parts.push(json!({"type": "text", "text": text}));
            }
            for path in message.user_image_paths.iter().take(4) {
                if let Some(url) = image_data_url(path) {
                    parts.push(json!({"type": "image_url", "image_url": {"url": url}}));
                }
            }
            rows.push(json!({"role": message.role, "content": parts}));
        }
    }

    rows.extend(extra.iter().cloned());
    let mut body = json!({
        "model": model,
        "messages": rows,
        "stream": true,
        "stream_options": {"include_usage": true},
        "temperature": settings.temperature,
        "top_p": settings.top_p,
        "top_k": settings.top_k,
        "min_p": settings.min_p,
        "presence_penalty": settings.presence_penalty,
        "repetition_penalty": settings.repetition_penalty,
    });
    if settings.max_tokens > 0 {
        body["max_tokens"] = json!(settings.max_tokens);
    }
    if let Some(effort) = settings.effective_reasoning_effort() {
        body["reasoning_effort"] = json!(effort);
    }
    if !tools.is_empty() {
        body["tools"] = json!(tools);
        body["tool_choice"] = json!("auto");
    }
    Ok(body)
}

fn image_data_url(path: &str) -> Option<String> {
    let data = std::fs::read(path).ok()?;
    if data.len() > 24 * 1024 * 1024 {
        return None;
    }
    let mime = match path.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/png",
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(data);
    Some(format!("data:{mime};base64,{encoded}"))
}

fn reasoning_text(delta: &Value) -> String {
    if let Some(text) = delta
        .get("reasoning_content")
        .or_else(|| delta.get("reasoning"))
        .or_else(|| delta.get("thinking"))
        .and_then(Value::as_str)
    {
        return text.to_string();
    }
    if let Some(rows) = delta.get("reasoning_details").and_then(Value::as_array) {
        for row in rows {
            if let Some(text) = row
                .get("text")
                .or_else(|| row.get("content"))
                .or_else(|| row.get("reasoning"))
                .and_then(Value::as_str)
            {
                return text.to_string();
            }
        }
    }
    String::new()
}

fn merge_tool_calls(calls: &mut Vec<ToolCall>, deltas: &[Value]) {
    for delta in deltas {
        let index = delta
            .get("index")
            .and_then(Value::as_u64)
            .map(|value| value as usize)
            .unwrap_or(calls.len().saturating_sub(1));
        while calls.len() <= index {
            calls.push(ToolCall::default());
        }
        let target = &mut calls[index];
        if let Some(id) = delta.get("id").and_then(Value::as_str) {
            if !id.is_empty() {
                target.id = id.to_string();
            }
        }
        if let Some(function) = delta.get("function") {
            if let Some(name) = function.get("name").and_then(Value::as_str) {
                if !name.is_empty() {
                    target.name = name.to_string();
                }
            }
            if let Some(arguments) = function.get("arguments").and_then(Value::as_str) {
                target.arguments.push_str(arguments);
            }
        }
    }
}

fn estimate_tokens(text: &str) -> u64 {
    // Conservative live estimate for the meter; the final usage block overrides
    // it whenever the engine reports one.
    let chars = text.chars().count() as u64;
    chars.div_ceil(3).max(1)
}

#[derive(Debug, Default)]
struct Usage {
    prompt_tokens: u64,
    completion_tokens: u64,
    cached_tokens: u64,
    reasoning_tokens: Option<u64>,
}

impl Usage {
    fn parse(value: &Value) -> Self {
        let prompt = value
            .get("prompt_tokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let completion = value
            .get("completion_tokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let cached = value
            .get("prompt_tokens_details")
            .and_then(|details| details.get("cached_tokens"))
            .and_then(Value::as_u64)
            .or_else(|| {
                value
                    .get("input_tokens_details")
                    .and_then(|details| details.get("cached_tokens"))
                    .and_then(Value::as_u64)
            })
            .unwrap_or(0);
        let reasoning = value
            .get("completion_tokens_details")
            .and_then(|details| details.get("reasoning_tokens"))
            .and_then(Value::as_u64);
        Self {
            prompt_tokens: prompt,
            completion_tokens: completion,
            cached_tokens: cached,
            reasoning_tokens: reasoning,
        }
    }

    /// Fold one upstream round into the turn totals. Prompt and cached are
    /// taken as a pair from the latest round that reported usage: prompt is the
    /// context size we show, and summing cached hits across rounds would count
    /// each round's re-sent context again, pushing the KV hit rate past 100%.
    /// Completion tokens are genuinely additive, so they are summed.
    fn merge_round(&mut self, round: Self) {
        if round.prompt_tokens > 0 {
            self.prompt_tokens = round.prompt_tokens;
            self.cached_tokens = round.cached_tokens;
        }
        self.completion_tokens = self
            .completion_tokens
            .saturating_add(round.completion_tokens);
        if round.reasoning_tokens.is_some() {
            self.reasoning_tokens =
                Some(self.reasoning_tokens.unwrap_or(0) + round.reasoning_tokens.unwrap_or(0));
        }
    }
}

impl Default for StreamOutcome {
    fn default() -> Self {
        Self {
            seconds: 0.0,
            content: String::new(),
            reasoning: String::new(),
            tool_calls: Vec::new(),
            tool_results: Vec::new(),
            image_paths: Vec::new(),
            image_note: None,
            image_seed: None,
            image_model: None,
            video_path: None,
            video_note: None,
            speech_paths: Vec::new(),
            speech_note: None,
            speech_text: None,
            speech_played: false,
            prompt_tokens: 0,
            completion_tokens: 0,
            cached_tokens: 0,
            reasoning_tokens: None,
            first_token_seconds: None,
            finish_reason: None,
            interrupted: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(role: &str, content: &str) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: content.into(),
            ..ChatMessage::default()
        }
    }

    fn temp_paths() -> Paths {
        let root =
            std::env::temp_dir().join(format!("flashcat-chat-test-{}", uuid::Uuid::new_v4()));
        Paths {
            home: root.clone(),
            support: root.clone(),
            logs: root,
        }
    }

    #[test]
    fn tool_rounds_keep_the_cache_hit_rate_bounded() {
        let mut usage = Usage::default();
        // Round 1: a fresh 400-token prompt with no prefix cache.
        usage.merge_round(Usage {
            prompt_tokens: 400,
            completion_tokens: 10,
            cached_tokens: 0,
            reasoning_tokens: None,
        });
        // Round 2 re-sends that context plus the tool result. Summing cached
        // across rounds would report 380 cached / 700 prompt, and the turn's
        // final prompt (700) would still be smaller than the sum.
        usage.merge_round(Usage {
            prompt_tokens: 700,
            completion_tokens: 20,
            cached_tokens: 380,
            reasoning_tokens: Some(5),
        });
        assert_eq!(usage.prompt_tokens, 700);
        assert!(usage.cached_tokens <= usage.prompt_tokens);
        assert_eq!(usage.cached_tokens, 380);
        assert_eq!(usage.completion_tokens, 30);
        assert_eq!(usage.reasoning_tokens, Some(5));
    }

    #[test]
    fn a_round_without_usage_keeps_the_last_reported_pair() {
        let mut usage = Usage::default();
        usage.merge_round(Usage {
            prompt_tokens: 500,
            completion_tokens: 7,
            cached_tokens: 450,
            reasoning_tokens: None,
        });
        usage.merge_round(Usage::default());
        assert_eq!(usage.prompt_tokens, 500);
        assert_eq!(usage.cached_tokens, 450);
        assert_eq!(usage.completion_tokens, 7);
    }

    #[test]
    fn new_chat_reuses_the_blank_conversation() {
        let paths = temp_paths();
        let store = ChatStore::load(&paths);
        let first = store.new_thread(None);
        let second = store.new_thread(Some("/tmp/workspace".into()));
        assert_eq!(first.id, second.id);
        assert_eq!(second.workspace_id.as_deref(), Some("/tmp/workspace"));
        assert_eq!(store.snapshot().threads.len(), 1);
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn memory_switch_defaults_on_and_survives_a_reload() {
        // History written before the switch existed must read back as "on".
        let legacy: ChatThread =
            serde_json::from_str(r#"{"id":"t1","title":"旧对话","updatedAt":1.0,"messages":[]}"#)
                .unwrap();
        assert!(legacy.memory_enabled);

        let paths = temp_paths();
        let store = ChatStore::load(&paths);
        let saved = store.new_thread(None);
        store.append(
            &saved.id,
            ChatMessage::user("你好".into(), None, Vec::new()),
        );
        store.set_memory_enabled(&saved.id, false);
        let rows: Vec<ChatThread> =
            serde_json::from_str(&std::fs::read_to_string(paths.history_file()).unwrap()).unwrap();
        assert_eq!(rows.len(), 1);
        assert!(!rows[0].memory_enabled);
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn permission_mode_defaults_to_asking_and_stays_per_thread() {
        // History written before the modes existed must read back as "default":
        // an old conversation never wakes up with relaxed approvals.
        let legacy: ChatThread =
            serde_json::from_str(r#"{"id":"t1","title":"旧对话","updatedAt":1.0,"messages":[]}"#)
                .unwrap();
        assert_eq!(
            legacy.permission_mode,
            crate::permissions::PermissionMode::Default
        );

        let paths = temp_paths();
        let store = ChatStore::load(&paths);
        let relaxed = store.new_thread(None);
        store.append(
            &relaxed.id,
            ChatMessage::user("你好".into(), None, Vec::new()),
        );
        store.set_permission_mode(&relaxed.id, crate::permissions::PermissionMode::Autonomous);
        // A conversation the picker never touched, and an id that does not
        // exist, both keep asking.
        let fresh = store.new_thread(None);
        assert_eq!(
            store.thread_permission(&fresh.id),
            crate::permissions::PermissionMode::Default
        );
        assert_eq!(
            store.thread_permission("missing"),
            crate::permissions::PermissionMode::Default
        );

        let reloaded = ChatStore::load(&paths);
        assert_eq!(
            reloaded.thread_permission(&relaxed.id),
            crate::permissions::PermissionMode::Autonomous
        );
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn blank_conversations_never_reach_history() {
        let paths = temp_paths();
        let store = ChatStore::load(&paths);
        let saved = store.new_thread(None);
        store.append(
            &saved.id,
            ChatMessage::user("你好".into(), None, Vec::new()),
        );
        let blank = store.new_thread(None);
        assert_ne!(blank.id, saved.id);
        // Any persist flushes the whole in-memory table; the draft must not ride along.
        store.rename_thread(&saved.id, "改过的标题");
        let rows: Vec<ChatThread> =
            serde_json::from_str(&std::fs::read_to_string(paths.history_file()).unwrap()).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, saved.id);
        assert_eq!(rows[0].title, "改过的标题");
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn load_drops_blank_threads_left_by_older_builds() {
        let paths = temp_paths();
        let mut full = ChatThread {
            id: "saved".into(),
            title: "有内容".into(),
            updated_at: now_seconds(),
            ..ChatThread::default()
        };
        full.messages
            .push(ChatMessage::user("你好".into(), None, Vec::new()));
        let blank = ChatThread {
            id: "blank".into(),
            title: "新对话".into(),
            updated_at: now_seconds(),
            ..ChatThread::default()
        };
        write_json(&paths.history_file(), &[full, blank]).unwrap();
        write_json(
            &paths.support.join("chat-active.json"),
            &json!({"threadId": "blank"}),
        )
        .unwrap();
        let store = ChatStore::load(&paths);
        let snapshot = store.snapshot();
        assert_eq!(snapshot.threads.len(), 1);
        assert_eq!(snapshot.threads[0].id, "saved");
        assert_eq!(snapshot.active_thread_id, None);
        let _ = std::fs::remove_dir_all(&paths.support);
    }

    #[test]
    fn sampling_settings_reach_the_engine_on_every_request() {
        let settings = crate::settings::Settings::default();
        let body = build_request(&settings, "m", &[message("user", "hi")], &[], &[]).unwrap();
        assert_eq!(body["temperature"], 1.0);
        assert_eq!(body["top_p"], 0.95);
        assert_eq!(body["top_k"], 20);
        assert_eq!(body["min_p"], 0.0);
        assert_eq!(body["presence_penalty"], 0.0);
        assert_eq!(body["repetition_penalty"], 1.0);
    }

    #[test]
    fn tools_are_only_added_when_enabled() {
        let settings = crate::settings::Settings::default();
        let plain = build_request(&settings, "m", &[message("user", "hi")], &[], &[]).unwrap();
        assert!(plain.get("tools").is_none());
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
        let definitions = crate::tools::definitions_for(&seeds);
        let tooled =
            build_request(&settings, "m", &[message("user", "hi")], &[], &definitions).unwrap();
        assert!(tooled["tools"].as_array().unwrap().len() >= 8);
        assert_eq!(tooled["tool_choice"], "auto");
    }

    #[test]
    fn historical_tool_calls_are_replayed_with_results() {
        let settings = crate::settings::Settings::default();
        let mut assistant = message("assistant", "");
        assistant.tool_calls = vec![ToolCall {
            id: "call_1".into(),
            name: "fs.list".into(),
            arguments: "{\"path\":\".\"}".into(),
        }];
        assistant.tool_results = vec![ToolResult {
            call_id: "call_1".into(),
            content: "a.txt".into(),
        }];
        let body = build_request(
            &settings,
            "m",
            &[message("user", "hi"), assistant],
            &[],
            &[],
        )
        .unwrap();
        let rows = body["messages"].as_array().unwrap();
        assert_eq!(rows[1]["role"], "assistant");
        assert_eq!(rows[1]["tool_calls"][0]["function"]["name"], "fs.list");
        assert_eq!(rows[2]["role"], "tool");
        assert_eq!(rows[2]["tool_call_id"], "call_1");
        assert_eq!(rows[2]["content"], "a.txt");
    }

    #[test]
    fn skill_invocations_reach_the_model_without_the_slash_token() {
        let settings = crate::settings::Settings::default();
        let mut user = message("user", "/review 看看这个 diff");
        user.skill = Some("review".into());
        let body = build_request(&settings, "m", &[user], &[], &[]).unwrap();
        assert_eq!(body["messages"][0]["content"], "看看这个 diff");

        let mut empty = message("user", "/review");
        empty.skill = Some("review".into());
        let body = build_request(&settings, "m", &[empty], &[], &[]).unwrap();
        assert_eq!(body["messages"][0]["content"], "使用技能 review。");
    }

    #[test]
    fn prompt_blocks_join_without_dropping_the_user_prompt() {
        let merged = merge_prompt(
            "  你是助手。 ",
            &["技能一".into(), "".into(), "技能二".into()],
        );
        assert_eq!(merged, "你是助手。\n\n技能一\n\n技能二");
    }

    #[test]
    fn extra_rounds_follow_the_persisted_history() {
        let settings = crate::settings::Settings::default();
        let extra = vec![json!({"role": "tool", "tool_call_id": "x", "content": "ok"})];
        let body = build_request(&settings, "m", &[message("user", "hi")], &extra, &[]).unwrap();
        let rows = body["messages"].as_array().unwrap();
        assert_eq!(rows.last().unwrap()["role"], "tool");
    }

    #[test]
    fn user_messages_with_created_at_carry_stable_time_prefix() {
        let settings = crate::settings::Settings::default();
        let mut timed = message("user", "我们等下去吃火锅吧");
        let ts = 1_764_839_100.0;
        timed.created_at = Some(ts);
        let untimed = message("user", "hi");
        let assistant = message("assistant", "好呀");

        let body = build_request(&settings, "m", &[timed, assistant, untimed], &[], &[]).unwrap();
        let rows = body["messages"].as_array().unwrap();
        let expected_stamp = format_user_timestamp(Some(ts)).unwrap();
        assert_eq!(
            rows[0]["content"].as_str().unwrap(),
            format!("{expected_stamp}\n我们等下去吃火锅吧")
        );
        assert_eq!(rows[1]["content"].as_str().unwrap(), "好呀");
        assert_eq!(rows[2]["content"].as_str().unwrap(), "hi");

        let ctx = current_time_context();
        assert!(ctx.contains("【当前时间基准】"));
        assert!(ctx.contains("UTC"));
    }
}
