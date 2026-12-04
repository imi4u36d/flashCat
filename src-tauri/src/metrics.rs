// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter};

use crate::logs::now_seconds;
use crate::paths::Paths;

const LIVE_WINDOW_SECONDS: f64 = 1.0;
const LIVE_MIN_ELAPSED_SECONDS: f64 = 0.35;
const LIVE_HOLD_SECONDS: f64 = 0.8;
const LIVE_STALE_SECONDS: f64 = 1.5;

/// Estimate fractional token count for a streaming delta, matching the native
/// `TokenEstimator` weights so tiny SSE chunks still contribute smoothly.
pub fn estimate_fractional_tokens(text: &str) -> f64 {
    if text.is_empty() {
        return 0.0;
    }
    let mut weighted = 0.0;
    for ch in text.chars() {
        let code = ch as u32;
        let is_wide = matches!(
            code,
            0x2E80..=0x9FFF | 0xAC00..=0xD7AF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF
        );
        weighted += if is_wide { 1.0 } else { 0.25 };
    }
    weighted
}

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
    last_token: Option<f64>,
    tokens: u64,
    fractional_tokens: f64,
    arrivals: VecDeque<(f64, f64)>,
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
                last_token: None,
                tokens: 0,
                fractional_tokens: 0.0,
                arrivals: VecDeque::new(),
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

    pub fn add_text(&self, id: &str, text: &str) {
        let tokens = estimate_fractional_tokens(text);
        if tokens > 0.0 {
            self.add_fractional_tokens(id, tokens);
        }
    }

    pub fn add_fractional_tokens(&self, id: &str, tokens: f64) {
        if tokens <= 0.0 {
            return;
        }
        let now = now_seconds();
        let mut inner = self.inner.lock();
        if let Some(active) = inner.active.get_mut(id) {
            active.first_token.get_or_insert(now);
            active.last_token = Some(now);
            active.fractional_tokens += tokens;
            active.tokens = active.fractional_tokens.ceil() as u64;
            active.arrivals.push_back((now, tokens));
            let cutoff = now - 2.0;
            while let Some(&(at, _)) = active.arrivals.front() {
                if at < cutoff {
                    active.arrivals.pop_front();
                } else {
                    break;
                }
            }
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
            day.completion_tokens = day
                .completion_tokens
                .saturating_add(record.completion_tokens);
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
                    tps: live_window_rate(active, now),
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

    fn live_summary(&self) -> (f64, usize) {
        let now = now_seconds();
        let inner = self.inner.lock();
        let active_count = inner.active.len();
        let live_tps: f64 = inner
            .active
            .values()
            .filter_map(|active| live_window_rate(active, now))
            .sum();
        (live_tps, active_count)
    }

    /// Wall-clock sampler for the overview's 60-second curve and live topbar
    /// decode rate notifications. Measures aggregate active requests; quiet
    /// periods decay to zero and stop emitting once idle.
    pub fn spawn_sampler(self: Arc<Self>, app: AppHandle) {
        tauri::async_runtime::spawn(async move {
            let mut last_active = false;
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                self.sample();
                let (live_tps, active_count) = self.live_summary();
                let is_active = live_tps > 0.05;
                if is_active || last_active {
                    let _ = app.emit(
                        "metrics://live",
                        json!({
                            "liveTps": if is_active { live_tps } else { 0.0 },
                            "active": active_count,
                        }),
                    );
                    last_active = is_active;
                }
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
        let tps = if total == 0 { 0.0 } else { delta as f64 / span };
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

fn live_window_rate(active: &Active, now: f64) -> Option<f64> {
    let first = active.first_token?;
    let last = active.last_token?;
    if active.arrivals.is_empty() || now - first < 0.05 {
        return None;
    }
    let tail = (now - last).max(0.0);
    if tail >= LIVE_STALE_SECONDS {
        return None;
    }
    let cutoff = last - LIVE_WINDOW_SECONDS;
    let sum: f64 = active
        .arrivals
        .iter()
        .filter(|&&(at, _)| at > cutoff && at <= last)
        .map(|&(_, tokens)| tokens)
        .sum();
    if sum <= 0.0 {
        return None;
    }
    let span = (last - first)
        .max(0.0)
        .clamp(LIVE_MIN_ELAPSED_SECONDS, LIVE_WINDOW_SECONDS);
    let held = sum / span;
    if tail <= LIVE_HOLD_SECONDS {
        return Some(held);
    }
    let fade =
        ((LIVE_STALE_SECONDS - tail) / (LIVE_STALE_SECONDS - LIVE_HOLD_SECONDS)).clamp(0.0, 1.0);
    let decayed = held * fade;
    if decayed > 0.01 {
        Some(decayed)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_active(first: f64, points: &[(f64, f64)]) -> Active {
        let mut arrivals = VecDeque::new();
        let mut total = 0.0;
        let mut last = None;
        for &(at, tokens) in points {
            arrivals.push_back((at, tokens));
            total += tokens;
            last = Some(at);
        }
        Active {
            id: "turn-1".into(),
            model: "test-model".into(),
            engine: "splash".into(),
            protocol: "chat".into(),
            client: "flashCat".into(),
            started: first - 0.1,
            first_token: Some(first),
            last_token: last,
            tokens: total.ceil() as u64,
            fractional_tokens: total,
            arrivals,
        }
    }

    #[test]
    fn fractional_tokens_weights_cjk_and_ascii() {
        assert!((estimate_fractional_tokens("") - 0.0).abs() < 1e-6);
        assert!((estimate_fractional_tokens("abcd") - 1.0).abs() < 1e-6);
        assert!((estimate_fractional_tokens("你好") - 2.0).abs() < 1e-6);
        assert!((estimate_fractional_tokens("a你") - 1.25).abs() < 1e-6);
    }

    #[test]
    fn live_window_rate_steady_hold_and_stale() {
        let points: Vec<(f64, f64)> = (0..=10).map(|i| (10.0 + i as f64 * 0.1, 5.0)).collect();
        let active = sample_active(10.0, &points);

        // Inside hold window (tail = 0.2s <= 0.8s): 10 chunks in (10.0, 11.0] = 50 tok / 1.0s
        let steady = live_window_rate(&active, 11.2).expect("steady rate");
        assert!((steady - 50.0).abs() < 1e-6);

        // Ramp-up clamp: very small span uses LIVE_MIN_ELAPSED_SECONDS = 0.35s
        let early = sample_active(10.0, &[(10.0, 3.5), (10.1, 3.5)]);
        let early_rate = live_window_rate(&early, 10.15).expect("early rate");
        assert!((early_rate - (7.0 / 0.35)).abs() < 1e-6);

        // Decaying tail at 1.15s (halfway between 0.8s and 1.5s)
        let fading = live_window_rate(&active, 12.15).expect("fading rate");
        assert!((fading - 25.0).abs() < 1e-4);

        // Stale pause >= 1.5s returns None
        assert!(live_window_rate(&active, 12.5).is_none());
    }
}
