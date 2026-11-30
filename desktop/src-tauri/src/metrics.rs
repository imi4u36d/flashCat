// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::logs::now_seconds;
use crate::paths::Paths;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestRecord {
    pub id: String,
    pub at: f64,
    pub model: String,
    pub engine: String,
    pub protocol: String,
    pub client: String,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub cached_tokens: u64,
    pub first_token_ms: Option<f64>,
    pub duration_ms: f64,
    pub decode_tps: Option<f64>,
    pub finish_reason: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateSample {
    pub at: f64,
    pub tps: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveProgress {
    pub id: String,
    pub model: String,
    pub engine: String,
    pub protocol: String,
    pub tokens: u64,
    pub elapsed: f64,
    pub first_token_seconds: Option<f64>,
    pub tps: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageDay {
    pub requests: u64,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub days: BTreeMap<String, UsageDay>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsSnapshot {
    pub recent: Vec<RequestRecord>,
    pub samples: Vec<RateSample>,
    pub active: Vec<ActiveProgress>,
    pub usage: UsageSummary,
    pub live_tps: f64,
}

struct Active {
    id: String,
    model: String,
    engine: String,
    protocol: String,
    client: String,
    started: f64,
    first_token: Option<f64>,
    tokens: u64,
}

struct Inner {
    active: HashMap<String, Active>,
    recent: VecDeque<RequestRecord>,
    samples: VecDeque<RateSample>,
    usage: UsageSummary,
    last_tokens: u64,
    last_sample_at: f64,
}

pub struct Meter {
    inner: Mutex<Inner>,
    usage_path: PathBuf,
}

impl Meter {
    pub fn new(paths: &Paths) -> Arc<Self> {
        let usage_path = paths.support.join("usage-summary.json");
        let usage = std::fs::read_to_string(&usage_path)
            .ok()
            .and_then(|text| serde_json::from_str::<UsageSummary>(&text).ok())
            .unwrap_or_default();
        Arc::new(Self {
            inner: Mutex::new(Inner {
                active: HashMap::new(),
                recent: VecDeque::new(),
                samples: VecDeque::new(),
                usage,
                last_tokens: 0,
                last_sample_at: now_seconds(),
            }),
            usage_path,
        })
    }

    pub fn start(&self, engine: &str, model: &str, protocol: &str, client: &str) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_seconds();
        self.inner.lock().active.insert(
            id.clone(),
            Active {
                id: id.clone(),
                model: model.to_string(),
                engine: engine.to_string(),
                protocol: protocol.to_string(),
                client: client.to_string(),
                started: now,
                first_token: None,
                tokens: 0,
            },
        );
        id
    }

    pub fn first_token(&self, id: &str) {
        let mut inner = self.inner.lock();
        if let Some(active) = inner.active.get_mut(id) {
            if active.first_token.is_none() {
                active.first_token = Some(now_seconds());
            }
        }
    }

    pub fn add_tokens(&self, id: &str, tokens: u64) {
        if tokens == 0 {
            return;
        }
        let mut inner = self.inner.lock();
        if let Some(active) = inner.active.get_mut(id) {
            active.tokens = active.tokens.saturating_add(tokens);
        }
    }

    pub fn finish(
        &self,
        id: &str,
        prompt_tokens: u64,
        completion_tokens: u64,
        cached_tokens: u64,
        finish_reason: Option<String>,
        error: Option<String>,
    ) -> Option<RequestRecord> {
        let now = now_seconds();
        let mut inner = self.inner.lock();
        let active = inner.active.remove(id)?;
        let completion = if completion_tokens > 0 {
            completion_tokens
        } else {
            active.tokens
        };
        let decode_seconds = active
            .first_token
            .map(|first| (now - first).max(0.0))
            .unwrap_or((now - active.started).max(0.0));
        let decode_tps = if completion > 0 && decode_seconds > 0.05 {
            Some(completion as f64 / decode_seconds)
        } else {
            None
        };
        let record = RequestRecord {
            id: active.id.clone(),
            at: active.started,
            model: active.model.clone(),
            engine: active.engine.clone(),
            protocol: active.protocol.clone(),
            client: active.client.clone(),
            prompt_tokens,
            completion_tokens: completion,
            cached_tokens,
            first_token_ms: active
                .first_token
                .map(|first| (first - active.started).max(0.0) * 1000.0),
            duration_ms: (now - active.started).max(0.0) * 1000.0,
            decode_tps,
            finish_reason,
            error,
        };
        inner.recent.push_front(record.clone());
        while inner.recent.len() > 100 {
            inner.recent.pop_back();
        }
        if record.error.is_none() {
            let date = chrono::Local::now().format("%Y-%m-%d").to_string();
            let day = inner.usage.days.entry(date).or_default();
            day.requests += 1;
            day.prompt_tokens = day.prompt_tokens.saturating_add(record.prompt_tokens);
            day.completion_tokens = day.completion_tokens.saturating_add(record.completion_tokens);
        }
        let usage = inner.usage.clone();
        drop(inner);
        let _ = self.save_usage(&usage);
        Some(record)
    }

    pub fn snapshot(&self) -> MetricsSnapshot {
        let now = now_seconds();
        let inner = self.inner.lock();
        let active: Vec<ActiveProgress> = inner
            .active
            .values()
            .map(|active| {
                let elapsed = (now - active.started).max(0.0);
                let decode = active
                    .first_token
                    .map(|first| (now - first).max(0.001))
                    .unwrap_or(elapsed);
                ActiveProgress {
                    id: active.id.clone(),
                    model: active.model.clone(),
                    engine: active.engine.clone(),
                    protocol: active.protocol.clone(),
                    tokens: active.tokens,
                    elapsed,
                    first_token_seconds: active
                        .first_token
                        .map(|first| (first - active.started).max(0.0)),
                    tps: if active.tokens > 0 {
                        Some(active.tokens as f64 / decode)
                    } else {
                        None
                    },
                }
            })
            .collect();
        let live_tps = active.iter().filter_map(|item| item.tps).sum();
        MetricsSnapshot {
            recent: inner.recent.iter().cloned().collect(),
            samples: inner.samples.iter().cloned().collect(),
            active,
            usage: inner.usage.clone(),
            live_tps,
        }
    }

    /// Wall-clock sampler for the overview's 60-second curve. It measures the
    /// aggregate of all active requests; a quiet minute decays to zero instead
    /// of leaving the last request's final rate pinned to the right edge.
    pub fn spawn_sampler(self: Arc<Self>) {
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                self.sample();
            }
        });
    }

    fn sample(&self) {
        let now = now_seconds();
        let mut inner = self.inner.lock();
        let total: u64 = inner.active.values().map(|active| active.tokens).sum();
        let delta = total.saturating_sub(inner.last_tokens);
        let span = (now - inner.last_sample_at).max(0.001);
        inner.last_tokens = total;
        inner.last_sample_at = now;
        let tps = if total == 0 {
            0.0
        } else {
            delta as f64 / span
        };
        inner.samples.push_back(RateSample { at: now, tps });
        while let Some(front) = inner.samples.front() {
            if now - front.at > 60.0 {
                inner.samples.pop_front();
            } else {
                break;
            }
        }
        while inner.samples.len() > 260 {
            inner.samples.pop_front();
        }
    }

    fn save_usage(&self, usage: &UsageSummary) -> Result<(), String> {
        if let Some(parent) = self.usage_path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let text = serde_json::to_string_pretty(usage).map_err(|error| error.to_string())?;
        std::fs::write(&self.usage_path, text).map_err(|error| error.to_string())
    }
}
