// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::paths::Paths;

pub const DEFAULT_GATEWAY_PORT: u16 = 9000;

/// Default spoken voice. VoiceDesign checkpoints take the timbre from free-form
/// instructions, so this text is both the fallback and what the settings page
/// edits. The app persona defaults to a mature 御姐 voice rather than a
/// childlike one.
pub const DEFAULT_SPEECH_STYLE: &str =
    "体现四十岁左右成熟御姐的声音：女中音，音色低沉宽厚，胸腔共鸣明显，带一点沙哑烟嗓，语速缓慢从容，不要少女感。";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub appearance: String,
    pub accent_preset: String,
    pub accent_seed: Option<u32>,
    pub gateway_port: u16,
    pub auto_start_engine: bool,
    pub launch_at_login: bool,
    pub default_engine: Option<String>,
    pub default_model: Option<String>,
    pub temperature: f64,
    pub top_p: f64,
    pub top_k: i64,
    pub min_p: f64,
    pub presence_penalty: f64,
    pub repetition_penalty: f64,
    pub max_tokens: i64,
    pub thinking_mode: String,
    pub reasoning_effort: String,
    pub system_prompt: String,
    pub hf_endpoint: String,
    pub hf_token: String,
    pub hub_source: String,
    pub sidebar_visible: bool,
    pub chat_column_width: f64,
    pub last_page: String,
    pub enabled_plugins: BTreeMap<String, bool>,
    pub reduce_motion: bool,
    pub memory_enabled: bool,
    pub memory_auto_extract: bool,
    pub memory_max_items: usize,
    pub memory_capture_mode: String,
    pub default_persona_id: Option<String>,
    pub active_voice_id: Option<String>,
    /// VoiceDesign instructions for the default spoken voice. Empty falls back
    /// to [`DEFAULT_SPEECH_STYLE`].
    pub speech_style: String,
    #[serde(default = "crate::personas::default_assistant_identity")]
    pub assistant_identity: crate::personas::SelfIdentity,
    /// The user's own profile and portrait evidence. Empty until the user fills
    /// it in on the memory page; used to address them and to draw them
    /// consistently when they appear in a generated image.
    pub user_identity: crate::personas::SelfIdentity,
    /// Sites where the agent may click, type and run page scripts without a
    /// per-action approval. One host per entry; subdomains are included.
    pub browser_trusted_hosts: Vec<String>,
    /// Let the agent spend some idle time browsing on its own. Off by default:
    /// this is a real choice about letting it act without a fresh mandate.
    pub autonomy_wander_enabled: bool,
    pub autonomy_wander_interval_minutes: u32,
    /// Wall-clock timestamp of the last automatic wander; 0 means never.
    pub autonomy_wander_last: f64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            appearance: "system".into(),
            accent_preset: "iconOrange".into(),
            accent_seed: None,
            gateway_port: DEFAULT_GATEWAY_PORT,
            auto_start_engine: false,
            launch_at_login: false,
            default_engine: None,
            default_model: None,
            temperature: 1.0,
            top_p: 0.95,
            top_k: 20,
            min_p: 0.0,
            presence_penalty: 0.0,
            repetition_penalty: 1.0,
            max_tokens: 0,
            thinking_mode: "on".into(),
            reasoning_effort: "medium".into(),
            system_prompt: String::new(),
            hf_endpoint: String::new(),
            hf_token: String::new(),
            hub_source: "huggingFace".into(),
            sidebar_visible: true,
            chat_column_width: 780.0,
            last_page: "overview".into(),
            enabled_plugins: BTreeMap::new(),
            reduce_motion: false,
            memory_enabled: true,
            memory_auto_extract: true,
            memory_max_items: 24,
            memory_capture_mode: "rich".into(),
            default_persona_id: None,
            active_voice_id: Some(crate::voices::DEFAULT_VOICE_ID.into()),
            speech_style: DEFAULT_SPEECH_STYLE.into(),
            assistant_identity: crate::personas::default_assistant_identity(),
            user_identity: crate::personas::SelfIdentity::default(),
            browser_trusted_hosts: Vec::new(),
            autonomy_wander_enabled: false,
            autonomy_wander_interval_minutes: 60,
            autonomy_wander_last: 0.0,
        }
    }
}

impl Settings {
    pub fn effective_reasoning_effort(&self) -> Option<&'static str> {
        match self.thinking_mode.as_str() {
            "off" => Some("none"),
            _ => Some(match self.reasoning_effort.as_str() {
                "low" => "low",
                "high" => "high",
                "xhigh" => "xhigh",
                _ => "medium",
            }),
        }
    }

    pub fn hf_base(&self) -> &str {
        let trimmed = self.hf_endpoint.trim();
        if trimmed.is_empty() {
            "https://huggingface.co"
        } else {
            trimmed
        }
    }

    pub(crate) fn clamp(&mut self) {
        if !matches!(self.appearance.as_str(), "system" | "light" | "dark") {
            self.appearance = "system".into();
        }
        if !matches!(
            self.accent_preset.as_str(),
            "iconOrange" | "peach" | "rose" | "teal" | "indigo" | "violet" | "custom"
        ) {
            self.accent_preset = "iconOrange".into();
        }
        if self.gateway_port == 0 {
            self.gateway_port = DEFAULT_GATEWAY_PORT;
        }
        self.temperature = self.temperature.clamp(0.0, 2.0);
        // Splash refuses a top_p of 0 and a repetition penalty of 0, so the
        // stored values stay inside what every installed engine accepts.
        self.top_p = self.top_p.clamp(0.01, 1.0);
        self.top_k = self.top_k.clamp(0, 1000);
        self.min_p = self.min_p.clamp(0.0, 1.0);
        self.presence_penalty = self.presence_penalty.clamp(-2.0, 2.0);
        self.repetition_penalty = self.repetition_penalty.clamp(0.1, 2.0);
        self.max_tokens = self.max_tokens.max(0);
        if self.thinking_mode != "off" {
            self.thinking_mode = "on".into();
        }
        if !matches!(
            self.reasoning_effort.as_str(),
            "low" | "medium" | "high" | "xhigh"
        ) {
            self.reasoning_effort = "medium".into();
        }
        self.chat_column_width = self.chat_column_width.clamp(560.0, 1100.0);
        if self.hf_endpoint.trim().is_empty() {
            self.hf_endpoint = String::new();
        }
        self.hub_source = match crate::hub::normalized_source(&self.hub_source) {
            "hfMirror" => "hfMirror".into(),
            "modelScope" => "modelScope".into(),
            _ => "huggingFace".into(),
        };
        if self.memory_max_items == 0 {
            self.memory_max_items = 24;
        } else {
            self.memory_max_items = self.memory_max_items.clamp(5, 100);
        }
        if self.memory_capture_mode != "key" {
            self.memory_capture_mode = "rich".into();
        }
        self.autonomy_wander_interval_minutes =
            self.autonomy_wander_interval_minutes.clamp(15, 1440);
        if !self.autonomy_wander_last.is_finite() || self.autonomy_wander_last < 0.0 {
            self.autonomy_wander_last = 0.0;
        }
        self.default_persona_id = self
            .default_persona_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToString::to_string);
        self.active_voice_id = self
            .active_voice_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToString::to_string);
        self.assistant_identity.normalize();
        self.user_identity.normalize();
        let mut hosts: Vec<String> = Vec::new();
        for entry in self.browser_trusted_hosts.iter() {
            let entry = entry.trim().trim_start_matches('.').to_ascii_lowercase();
            if entry.is_empty() || entry.contains('/') || entry.contains(char::is_whitespace) {
                continue;
            }
            if !hosts.contains(&entry) {
                hosts.push(entry);
            }
            if hosts.len() >= 100 {
                break;
            }
        }
        self.browser_trusted_hosts = hosts;
    }
}

/// On first launch in this rewrite, adopt the appearance and accent the native
/// app already wrote to the shared preferences domain. A user switching between
/// the two builds should not see the window change color.
fn migrate_native_preferences(settings: &mut Settings) {
    let read = |key: &str| -> Option<String> {
        let output = std::process::Command::new("/usr/bin/defaults")
            .args(["read", "com.zhuo.flashCat", key])
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8(output.stdout).ok()?;
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    };
    if let Some(preset) = read("themePreset") {
        if matches!(
            preset.as_str(),
            "iconOrange" | "peach" | "rose" | "teal" | "indigo" | "violet" | "custom"
        ) {
            settings.accent_preset = preset;
        }
    }
    if let Some(seed) = read("themeSeed").and_then(|value| value.parse::<u32>().ok()) {
        if seed > 0 {
            settings.accent_seed = Some(seed);
        }
    }
    if let Some(appearance) = read("appearance") {
        settings.appearance = match appearance.as_str() {
            "1" => "light".into(),
            "2" => "dark".into(),
            _ => "system".into(),
        };
    }
    if let Some(source) = read("hubSource") {
        settings.hub_source = match crate::hub::normalized_source(&source) {
            "hfMirror" => "hfMirror".into(),
            "modelScope" => "modelScope".into(),
            _ => "huggingFace".into(),
        };
    }
}

#[derive(Debug, Clone)]
pub struct SettingsStore {
    path: PathBuf,
    pub value: Settings,
}

impl SettingsStore {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.settings_file();
        let existed = path.exists();
        let mut value = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Settings>(&text).ok())
            .unwrap_or_default();
        if !existed {
            migrate_native_preferences(&mut value);
        }
        value.clamp();
        Self { path, value }
    }

    pub fn save(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let text = serde_json::to_string_pretty(&self.value).map_err(|error| error.to_string())?;
        std::fs::write(&self.path, text).map_err(|error| error.to_string())
    }

    pub fn update(&mut self, next: Settings) -> Result<Settings, String> {
        let mut next = next;
        next.clamp();
        self.value = next.clone();
        self.save()?;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::Settings;

    #[test]
    fn default_thinking_mode_is_on_medium() {
        let settings = Settings::default();
        assert_eq!(settings.thinking_mode, "on");
        assert_eq!(settings.reasoning_effort, "medium");
        assert_eq!(settings.effective_reasoning_effort(), Some("medium"));
    }

    #[test]
    fn sampling_defaults_follow_the_published_values() {
        let settings = Settings::default();
        assert_eq!(settings.temperature, 1.0);
        assert_eq!(settings.top_p, 0.95);
        assert_eq!(settings.top_k, 20);
        assert_eq!(settings.min_p, 0.0);
        assert_eq!(settings.presence_penalty, 0.0);
        assert_eq!(settings.repetition_penalty, 1.0);
    }

    #[test]
    fn legacy_settings_gain_the_new_sampling_defaults() {
        let legacy: Settings =
            serde_json::from_str(r#"{"temperature":0.7,"topP":0.95,"maxTokens":0}"#).unwrap();
        // A value the file already holds is kept; only the new fields default.
        assert_eq!(legacy.temperature, 0.7);
        assert_eq!(legacy.top_k, 20);
        assert_eq!(legacy.min_p, 0.0);
        assert_eq!(legacy.presence_penalty, 0.0);
        assert_eq!(legacy.repetition_penalty, 1.0);
        assert!(legacy.user_identity.is_empty());
        assert_eq!(legacy.assistant_identity.name, "小闪");
    }

    #[test]
    fn clamp_keeps_sampling_values_servable() {
        let mut settings = Settings {
            temperature: 9.0,
            top_p: 0.0,
            top_k: -4,
            min_p: 2.0,
            presence_penalty: -5.0,
            repetition_penalty: 0.0,
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.temperature, 2.0);
        assert_eq!(settings.top_p, 0.01);
        assert_eq!(settings.top_k, 0);
        assert_eq!(settings.min_p, 1.0);
        assert_eq!(settings.presence_penalty, -2.0);
        assert_eq!(settings.repetition_penalty, 0.1);
    }

    #[test]
    fn clamp_migrates_automatic_and_normalizes_effort() {
        let mut legacy = Settings {
            thinking_mode: "automatic".into(),
            reasoning_effort: "unknown".into(),
            ..Default::default()
        };
        legacy.clamp();
        assert_eq!(legacy.thinking_mode, "on");
        assert_eq!(legacy.reasoning_effort, "medium");

        let mut off = Settings {
            thinking_mode: "off".into(),
            reasoning_effort: "high".into(),
            ..Default::default()
        };
        off.clamp();
        assert_eq!(off.thinking_mode, "off");
        assert_eq!(off.reasoning_effort, "high");
    }

    #[test]
    fn effective_reasoning_effort_maps_all_levels() {
        let mut settings = Settings {
            thinking_mode: "off".into(),
            ..Default::default()
        };
        assert_eq!(settings.effective_reasoning_effort(), Some("none"));

        settings.thinking_mode = "on".into();
        for effort in ["low", "medium", "high", "xhigh"] {
            settings.reasoning_effort = effort.into();
            assert_eq!(settings.effective_reasoning_effort(), Some(effort));
        }
    }

    #[test]
    fn memory_settings_defaults_and_clamp() {
        let defaults = Settings::default();
        assert!(defaults.memory_enabled);
        assert!(defaults.memory_auto_extract);
        assert_eq!(defaults.memory_max_items, 24);

        let mut zero = Settings {
            memory_max_items: 0,
            ..Default::default()
        };
        zero.clamp();
        assert_eq!(zero.memory_max_items, 24);

        let mut low = Settings {
            memory_max_items: 2,
            ..Default::default()
        };
        low.clamp();
        assert_eq!(low.memory_max_items, 5);

        let mut high = Settings {
            memory_max_items: 999,
            ..Default::default()
        };
        high.clamp();
        assert_eq!(high.memory_max_items, 100);
    }

    #[test]
    fn default_persona_id_defaults_to_none_and_clamps_blank() {
        let defaults = Settings::default();
        assert_eq!(defaults.default_persona_id, None);

        let legacy: Settings = serde_json::from_str(r#"{"temperature":0.8}"#).unwrap();
        assert_eq!(legacy.default_persona_id, None);

        let mut blank = Settings {
            default_persona_id: Some("   ".into()),
            ..Default::default()
        };
        blank.clamp();
        assert_eq!(blank.default_persona_id, None);

        let mut valid = Settings {
            default_persona_id: Some(" casual-friend ".into()),
            ..Default::default()
        };
        valid.clamp();
        assert_eq!(valid.default_persona_id.as_deref(), Some("casual-friend"));
    }

    #[test]
    fn memory_capture_mode_defaults_to_rich_and_normalizes() {
        let defaults = Settings::default();
        assert_eq!(defaults.memory_capture_mode, "rich");

        let legacy: Settings = serde_json::from_str(r#"{"memoryEnabled":true}"#).unwrap();
        assert_eq!(legacy.memory_capture_mode, "rich");

        let mut key_mode = Settings {
            memory_capture_mode: "key".into(),
            ..Default::default()
        };
        key_mode.clamp();
        assert_eq!(key_mode.memory_capture_mode, "key");

        let mut unknown = Settings {
            memory_capture_mode: "everything".into(),
            ..Default::default()
        };
        unknown.clamp();
        assert_eq!(unknown.memory_capture_mode, "rich");
    }

    #[test]
    fn active_voice_id_defaults_and_clamps_blank() {
        let defaults = Settings::default();
        assert_eq!(
            defaults.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );

        let legacy: Settings = serde_json::from_str(r#"{"speechStyle":"custom"}"#).unwrap();
        assert_eq!(
            legacy.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );

        let mut blank = Settings {
            active_voice_id: Some("   ".into()),
            ..Default::default()
        };
        blank.clamp();
        assert_eq!(blank.active_voice_id, None);

        let mut valid = Settings {
            active_voice_id: Some(" gentle ".into()),
            ..Default::default()
        };
        valid.clamp();
        assert_eq!(valid.active_voice_id.as_deref(), Some("gentle"));
    }
}
