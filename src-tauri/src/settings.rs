// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::paths::Paths;

pub const DEFAULT_GATEWAY_PORT: u16 = 9000;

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
            temperature: 0.7,
            top_p: 0.95,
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

    fn clamp(&mut self) {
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
        self.top_p = self.top_p.clamp(0.0, 1.0);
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
}
