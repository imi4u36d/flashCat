// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::logs::now_seconds;
use crate::paths::Paths;

const LIVE_WINDOW_SECONDS: f64 = 1.0;
const LIVE_MIN_ELAPSED_SECONDS: f64 = 0.35;
const LIVE_HOLD_SECONDS: f64 = 0.8;
const LIVE_STALE_SECONDS: f64 = 1.5;

/// One in-flight request as the engine's status endpoint sees it: prompt
/// tokens owed, how many are already processed, and the output cap if the
/// caller set one. Splash names these per request; other engines do not.
/// Decoded tokens are not here: the meter counts them from the stream itself.
#[derive(Debug, Clone, Copy, Default)]
pub struct EngineRequestRow {
    pub prompt_tokens: u64,
    pub prompt_processed: u64,
    pub max_new_tokens: Option<u64>,
}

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
    /// The conversation this request belongs to, when it came from one. Lets
    /// the overview group in-flight work by session.
    pub thread_id: Option<String>,
    pub tokens: u64,
    pub elapsed: f64,
    pub first_token_seconds: Option<f64>,
    pub tps: Option<f64>,
    /// Total prompt size this request must prefill: the engine's count when it
    /// reported one, an estimate otherwise. `None` until either exists, so a
    /// progress bar can say "unknown" instead of guessing.
    pub prompt_tokens: Option<u64>,
    /// True when `prompt_tokens` is a caller-side estimate, so the bar can be
    /// drawn as approximate rather than exact.
    pub prompt_estimated: bool,
    /// Prompt tokens already processed, only when the engine reports it.
    pub prompt_processed: Option<u64>,
    /// Output tokens this request still owes; `None` when no cap is set.
    pub pending_output_tokens: Option<u64>,
    /// Seconds until decoding ends, only when an output cap is set. The
    /// prefill wait is not here: before the first token the meter has no rate
    /// of its own, so the page combines this row with the engine's live
    /// prefill rate to answer "how long until the first token".
    pub decode_eta_seconds: Option<f64>,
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
    thread_id: Option<String>,
    started: f64,
    first_token: Option<f64>,
    last_token: Option<f64>,
    tokens: u64,
    fractional_tokens: f64,
    arrivals: VecDeque<(f64, f64)>,
    /// Prompt size of this request: the engine's count when it reported one,
    /// the caller's estimate otherwise.
    prompt_tokens: Option<u64>,
    /// Prompt tokens already processed, from the engine's status endpoint.
    prompt_processed: Option<u64>,
    /// The prompt count came from the caller's estimate rather than the
    /// engine, so the overview can mark the bar as approximate.
    prompt_estimated: bool,
    /// Output cap the request was sent with, so an ETA exists only when the
    /// caller actually limited the answer.
    max_output_tokens: Option<u64>,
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

    pub fn start(
        &self,
        engine: &str,
        model: &str,
        protocol: &str,
        client: &str,
        thread_id: Option<&str>,
    ) -> String {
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
                thread_id: thread_id.map(str::to_string),
                started: now,
                first_token: None,
                last_token: None,
                tokens: 0,
                fractional_tokens: 0.0,
                arrivals: VecDeque::new(),
                prompt_tokens: None,
                prompt_processed: None,
                prompt_estimated: false,
                max_output_tokens: None,
            },
        );
        id
    }

    /// The prompt size of a request, so the prefill bar has a denominator
    /// before the engine counts its own. `engine_reported` marks the exact
    /// count from the engine's usage block; a caller's estimate is marked
    /// approximate and is overwritten by the first exact one.
    pub fn set_prompt_tokens(&self, id: &str, tokens: u64, engine_reported: bool) {
        if tokens == 0 {
            return;
        }
        let mut inner = self.inner.lock();
        if let Some(active) = inner.active.get_mut(id) {
            if engine_reported || active.prompt_tokens.is_none() {
                active.prompt_tokens = Some(tokens);
                active.prompt_estimated = !engine_reported;
            }
        }
    }

    /// The output cap a request was sent with. Only a set cap makes a decode
    /// ETA possible; without one the model may run to its own limit and the
    /// overview must not invent an ending.
    pub fn set_max_output(&self, id: &str, max_tokens: u64) {
        if max_tokens == 0 {
            return;
        }
        let mut inner = self.inner.lock();
        if let Some(active) = inner.active.get_mut(id) {
            active.max_output_tokens = Some(max_tokens);
        }
    }

    /// Fold one engine-status request row into a still-active request of that
    /// engine. Engines that name their in-flight requests (splash) report
    /// exact prompt totals and processed counts; the meter's estimates lose to
    /// those, and the row's output cap is what makes a decode ETA possible.
    /// Pairing is by arrival order — the status body carries no id the meter
    /// could match on — so with several concurrent requests the rows may land
    /// on the wrong request; single-request reads, the common case, are exact.
    pub fn sync_engine(&self, engine: &str, row: EngineRequestRow) {
        let mut inner = self.inner.lock();
        let Some(id) = inner
            .active
            .values()
            .filter(|active| active.engine == engine)
            .min_by(|left, right| left.started.partial_cmp(&right.started).unwrap())
            .map(|active| active.id.clone())
        else {
            return;
        };
        let Some(active) = inner.active.get_mut(&id) else {
            return;
        };
        if row.prompt_tokens > 0 {
            active.prompt_tokens = Some(row.prompt_tokens);
            active.prompt_estimated = false;
        }
        if row.prompt_processed > 0 {
            active.prompt_processed = Some(row.prompt_processed);
        }
        if let Some(cap) = row.max_new_tokens.filter(|cap| *cap > 0) {
            active.max_output_tokens = Some(cap);
        }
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
                let tps = live_window_rate(active, now);
                let decode_eta = match (active.max_output_tokens, tps) {
                    (Some(cap), Some(rate))
                        if rate > 0.0 && active.first_token.is_some() && cap > active.tokens =>
                    {
                        Some((cap - active.tokens) as f64 / rate)
                    }
                    _ => None,
                };
                ActiveProgress {
                    id: active.id.clone(),
                    model: active.model.clone(),
                    engine: active.engine.clone(),
                    protocol: active.protocol.clone(),
                    thread_id: active.thread_id.clone(),
                    tokens: active.tokens,
                    elapsed,
                    first_token_seconds: active
                        .first_token
                        .map(|first| (first - active.started).max(0.0)),
                    tps,
                    prompt_tokens: active.prompt_tokens,
                    prompt_estimated: active.prompt_estimated,
                    prompt_processed: active.prompt_processed,
                    pending_output_tokens: active
                        .max_output_tokens
                        .map(|cap| cap.saturating_sub(active.tokens)),
                    decode_eta_seconds: decode_eta,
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

/// Rough token count of a serialized prompt, for the prefill bar's
/// denominator before the engine reports its own. Wide (CJK) characters count
/// as one token, the rest as a quarter, mirroring `estimate_fractional_tokens`
/// so the two estimates never disagree about what a token is.
pub fn estimate_message_tokens(serialized: &Value) -> u64 {
    let text = match serialized.as_str() {
        Some(text) => text.to_string(),
        None => serialized.to_string(),
    };
    let mut weighted = 0.0f64;
    for ch in text.chars() {
        let code = ch as u32;
        let is_wide = matches!(
            code,
            0x2E80..=0x9FFF | 0xAC00..=0xD7AF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF
        );
        weighted += if is_wide { 1.0 } else { 0.25 };
    }
    weighted.ceil() as u64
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
            thread_id: None,
            started: first - 0.1,
            first_token: Some(first),
            last_token: last,
            tokens: total.ceil() as u64,
            fractional_tokens: total,
            arrivals,
            prompt_tokens: None,
            prompt_estimated: false,
            prompt_processed: None,
            max_output_tokens: None,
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

    #[test]
    fn prompt_estimate_counts_wide_characters_as_tokens() {
        // The estimator sees serialized JSON, so a CJK prompt carries both the
        // text and the envelope's quoting; what matters is that wide chars are
        // weighted and the result is a sane denominator, not an exact count.
        let body = json!({"messages": [{"role": "user", "content": "你好世界"}]});
        let estimate = estimate_message_tokens(&body);
        assert!(
            estimate >= 4,
            "four CJK characters must count as at least four tokens"
        );
        assert!(estimate < 60, "the envelope must not inflate the estimate");
        // An empty conversation still carries the envelope's own characters,
        // which the estimator counts — small, but never zero.
        assert!(estimate_message_tokens(&json!({"messages": []})) >= 1);
    }

    #[test]
    fn engine_sync_overrides_the_estimate_with_exact_counts() {
        let meter = Meter::new(&test_paths());
        let id = meter.start("splash", "test-model", "chat", "flashCat", Some("thread-1"));
        meter.set_prompt_tokens(&id, 100, false);
        meter.set_max_output(&id, 500);

        meter.sync_engine(
            "splash",
            EngineRequestRow {
                prompt_tokens: 131_886,
                prompt_processed: 54_322,
                max_new_tokens: Some(2_112),
            },
        );

        let snapshot = meter.snapshot();
        let row = snapshot
            .active
            .iter()
            .find(|row| row.id == id)
            .expect("active");
        assert_eq!(row.prompt_tokens, Some(131_886));
        assert!(!row.prompt_estimated);
        assert_eq!(row.prompt_processed, Some(54_322));
        assert_eq!(row.pending_output_tokens, Some(2_112));
        assert_eq!(row.thread_id.as_deref(), Some("thread-1"));
        // No first token yet: the decode ETA must stay unknown.
        assert_eq!(row.decode_eta_seconds, None);
    }

    #[test]
    fn engine_sync_ignores_other_engines_and_empty_rows() {
        let meter = Meter::new(&test_paths());
        let id = meter.start("omlx", "test-model", "chat", "flashCat", None);
        meter.set_prompt_tokens(&id, 100, false);

        meter.sync_engine(
            "splash",
            EngineRequestRow {
                prompt_tokens: 999,
                prompt_processed: 999,
                max_new_tokens: Some(10),
            },
        );

        let snapshot = meter.snapshot();
        let row = snapshot
            .active
            .iter()
            .find(|row| row.id == id)
            .expect("active");
        assert_eq!(row.prompt_tokens, Some(100));
        assert!(row.prompt_estimated);
        assert_eq!(row.prompt_processed, None);
        assert_eq!(row.pending_output_tokens, None);
    }

    fn test_paths() -> Paths {
        let dir =
            std::env::temp_dir().join(format!("flashcat-metrics-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        Paths {
            home: dir.clone(),
            support: dir.join("support"),
            logs: dir.join("logs"),
        }
    }
}
