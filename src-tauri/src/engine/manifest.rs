// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::descriptor::{Adapter, EngineDescriptor, ModelLayout};

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct LaunchProfile {
    pub args: Vec<String>,
    pub environment: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct HealthSpec {
    pub path: String,
    pub ready_status: i32,
    pub loading_status: Option<i32>,
}

impl HealthSpec {
    pub fn ready_status(&self) -> i32 {
        if self.ready_status == 0 {
            200
        } else {
            self.ready_status
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ModelsSpec {
    pub path: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ManifestAction {
    pub method: String,
    pub path: String,
    pub body: Option<serde_json::Value>,
}

impl ManifestAction {
    pub fn method(&self) -> &str {
        if self.method.is_empty() {
            "POST"
        } else {
            &self.method
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ManifestModelControl {
    pub load: Option<ManifestAction>,
    pub unload: Option<ManifestAction>,
    pub rescan: Option<ManifestAction>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct TelemetrySource {
    pub role: String,
    pub path: String,
    pub format: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Warmup {
    pub precompiled: Vec<String>,
    pub cache_dir: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Manifest {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: String,
    pub arch: String,
    pub min_macos: String,
    pub entrypoint: String,
    pub working_directory: String,
    pub models_subdirectory: Option<String>,
    pub launch_profiles: BTreeMap<String, LaunchProfile>,
    pub health: Option<HealthSpec>,
    pub status: Vec<String>,
    pub models: Option<ModelsSpec>,
    pub default_port: Option<u16>,
    pub model_switch: Option<String>,
    pub model_argument: Option<String>,
    pub capabilities: Vec<String>,
    pub adapter: Option<String>,
    pub startup_timeout: Option<f64>,
    pub port_range_size: Option<usize>,
    pub model_layout: Option<String>,
    pub model_control: Option<ManifestModelControl>,
    pub telemetry: Vec<TelemetrySource>,
    pub license: Option<String>,
    pub warmup: Option<Warmup>,
}

impl Manifest {
    pub fn load(root: &Path) -> Result<Self, String> {
        let path = root.join("manifest.json");
        let text = std::fs::read_to_string(&path)
            .map_err(|error| format!("读取 {} 失败：{error}", path.display()))?;
        let manifest: Manifest = serde_json::from_str(&text)
            .map_err(|error| format!("解析 {} 失败：{error}", path.display()))?;
        if manifest.id.trim().is_empty() {
            return Err(format!("{} 缺少 id", path.display()));
        }
        Ok(manifest)
    }

    pub fn switch_mode(&self) -> super::descriptor::SwitchMode {
        match self.model_switch.as_deref() {
            Some("hot") => super::descriptor::SwitchMode::Hot,
            _ => super::descriptor::SwitchMode::Restart,
        }
    }

    pub fn model_layout(&self, fallback: ModelLayout) -> ModelLayout {
        match self.model_layout.as_deref() {
            Some("flat") => ModelLayout::Flat,
            Some("nested") => ModelLayout::Nested,
            Some("external") => ModelLayout::External,
            _ => fallback,
        }
    }

    pub fn model_argument(&self) -> &str {
        match self.model_argument.as_deref() {
            Some("path") => "path",
            Some("id") => "id",
            _ => "name",
        }
    }

    pub fn health_path(&self) -> &str {
        self.health
            .as_ref()
            .map(|health| health.path.as_str())
            .filter(|path| !path.is_empty())
            .unwrap_or("/health")
    }

    pub fn health_ready_status(&self) -> i32 {
        self.health
            .as_ref()
            .map(HealthSpec::ready_status)
            .unwrap_or(200)
    }

    pub fn health_loading_status(&self) -> Option<i32> {
        self.health
            .as_ref()
            .and_then(|health| health.loading_status)
    }

    pub fn models_path(&self) -> &str {
        self.models
            .as_ref()
            .map(|models| models.path.as_str())
            .filter(|path| !path.is_empty())
            .unwrap_or("/v1/models")
    }

    /// Splash ships two launch recipes: `hub` for a repository id its launcher
    /// resolves, `local` for a pre-assembled directory. This build always uses
    /// the hub path (the model ids in engines.json are hub ids), then falls back
    /// to the generic/default profile for every other pack.
    pub fn profile(&self, name: &str) -> Option<&LaunchProfile> {
        self.launch_profiles.get(name)
    }

    pub fn launch_profile(&self, adapter: Adapter) -> Option<(String, &LaunchProfile)> {
        let mut order: Vec<&str> = Vec::new();
        if matches!(adapter, Adapter::Splash) {
            order.extend(["hub", "default"]);
        } else {
            order.push("default");
        }
        for name in order {
            if let Some(profile) = self.launch_profiles.get(name) {
                return Some((name.to_string(), profile));
            }
        }
        self.launch_profiles
            .iter()
            .next()
            .map(|(name, profile)| (name.clone(), profile))
    }

    pub fn describe(&self, fallback: &EngineDescriptor) -> EngineDescriptor {
        let adapter = self
            .adapter
            .as_deref()
            .map(Adapter::parse)
            .unwrap_or(fallback.adapter);
        let mut descriptor = fallback.clone();
        descriptor.id = self.id.clone();
        descriptor.display_name = if self.name.is_empty() {
            fallback.display_name.clone()
        } else {
            self.name.clone()
        };
        descriptor.adapter = adapter;
        descriptor.default_port = self.default_port.unwrap_or(fallback.default_port);
        descriptor.min_macos = if self.min_macos.is_empty() {
            fallback.min_macos.clone()
        } else {
            self.min_macos.clone()
        };
        descriptor.port_range_size = self.port_range_size.unwrap_or(fallback.port_range_size);
        descriptor.startup_timeout = self.startup_timeout.unwrap_or(fallback.startup_timeout);
        descriptor.switch_mode = self.switch_mode();
        if !self.capabilities.is_empty() {
            let mut capabilities = normalize_capabilities(&self.capabilities);
            // Media support belongs to the binary, not to a launch profile, and
            // older mlx-serve packs never listed `image` or `speech` even though
            // the engine serves /v1/images/generations and /v1/audio/speech.
            // Keep the built-in media capabilities so the model-callable
            // drawing/voice tools do not disappear on those packs.
            for capability in &fallback.capabilities {
                if matches!(capability.as_str(), "image" | "video" | "speech")
                    && !capabilities.contains(capability)
                {
                    capabilities.push(capability.clone());
                }
            }
            descriptor.capabilities = capabilities;
        }
        descriptor.model_layout = self.model_layout(fallback.model_layout);
        descriptor.license = self.license.clone().or(fallback.license.clone());
        descriptor
    }
}

fn normalize_capabilities(values: &[String]) -> Vec<String> {
    let mut result: Vec<String> = Vec::new();
    for value in values {
        let lower = value.trim().to_ascii_lowercase();
        let normalized = match lower.as_str() {
            "multimodel" | "multi-model" => "multi-model",
            "hotload" | "hot-load" => "hot-load",
            "hotunload" | "hot-unload" => "hot-unload",
            "modelrescan" | "model-rescan" => "model-rescan",
            "singlemodel" | "single-model" => "single-model",
            "tooluse" | "tool-use" => "tool-use",
            other => other,
        };
        if !normalized.is_empty() && !result.iter().any(|item| item == normalized) {
            result.push(normalized.to_string());
        }
    }
    result
}

#[derive(Debug, Clone)]
pub struct LaunchPlan {
    pub profile: String,
    pub program: PathBuf,
    pub working_directory: PathBuf,
    pub args: Vec<String>,
    pub environment: BTreeMap<String, String>,
}

/// Per-engine knobs. Every field is optional: `None` means "leave it to the
/// pack", so a new field never needs a migration and an old engines.json keeps
/// decoding.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Tuning {
    pub mtp: Option<bool>,
    pub mtp_depth: Option<u32>,
    pub load_mtp: Option<bool>,
    pub mtp_quant_bits: Option<u32>,
    pub dflash: Option<bool>,
    pub draft_model: Option<String>,
    pub max_memory: Option<String>,
    pub max_context: Option<String>,
    pub language_only: Option<bool>,
    pub idle_release_off: Option<bool>,
    pub ple_memory: Option<String>,
    pub ple_ssd_offload: Option<bool>,
    pub thinking_budget: Option<u32>,
    pub trust_remote_code: Option<bool>,
    pub extra_arguments: Option<String>,
    pub prefix_cache_disk_gb: Option<u32>,
}

impl Tuning {
    pub fn defaults_for(id: &str) -> Self {
        match id {
            "splash" => Self {
                dflash: Some(true),
                ple_ssd_offload: Some(true),
                prefix_cache_disk_gb: Some(20),
                ..Self::default()
            },
            "omlx" => Self {
                mtp: Some(true),
                dflash: Some(false),
                ple_ssd_offload: Some(true),
                // oMLX itself defaults this off. flashCat downloads the weights
                // the user picked, so treat that choice as the trust decision;
                // the engine settings still expose the switch.
                trust_remote_code: Some(true),
                prefix_cache_disk_gb: Some(20),
                ..Self::default()
            },
            "mtplx" => Self {
                load_mtp: Some(true),
                prefix_cache_disk_gb: Some(20),
                ..Self::default()
            },
            "mlx-serve" => Self {
                mtp: Some(true),
                prefix_cache_disk_gb: Some(20),
                ..Self::default()
            },
            _ => Self::default(),
        }
    }

    pub fn effective(id: &str, stored: Option<&Tuning>) -> Self {
        let mut merged = Self::defaults_for(id);
        if let Some(stored) = stored {
            macro_rules! fill {
                ($($field:ident),* $(,)?) => {
                    $( if stored.$field.is_some() { merged.$field = stored.$field.clone(); } )*
                };
            }
            fill!(
                mtp,
                mtp_depth,
                load_mtp,
                mtp_quant_bits,
                dflash,
                draft_model,
                max_memory,
                max_context,
                language_only,
                idle_release_off,
                ple_memory,
                ple_ssd_offload,
                thinking_budget,
                trust_remote_code,
                extra_arguments,
                prefix_cache_disk_gb,
            );
        }
        merged
    }

    pub fn arguments(&self, id: &str, cache_dir: &Path) -> Vec<String> {
        let mut args = Vec::new();
        let gb = self.prefix_cache_disk_gb.filter(|value| *value > 0);
        match id {
            "splash" => {
                if let Some(value) = text(&self.max_memory) {
                    args.extend(["--max-memory".into(), value]);
                }
                if let Some(value) = text(&self.max_context) {
                    args.extend(["--max-context".into(), value]);
                }
                if self.language_only == Some(true) {
                    args.push("--language-only".into());
                }
                if self.idle_release_off == Some(true) {
                    args.extend(["--idle-release".into(), "off".into()]);
                }
                if let Some(value) = text(&self.ple_memory) {
                    args.extend(["--ple-memory".into(), value]);
                } else if let Some(offload) = self.ple_ssd_offload {
                    args.extend([
                        "--ple-memory".into(),
                        if offload { "auto" } else { "off" }.into(),
                    ]);
                }
                match gb {
                    Some(gb) => args.extend([
                        "--max-cache-disk".into(),
                        format!("{gb}G"),
                        "--persistent-cache".into(),
                        "--cache-dir".into(),
                        cache_dir.display().to_string(),
                    ]),
                    None => args.extend(["--max-cache-disk".into(), "0".into()]),
                }
            }
            "omlx" => match gb {
                Some(gb) => args.extend([
                    "--paged-ssd-cache-dir".into(),
                    cache_dir.display().to_string(),
                    "--paged-ssd-cache-max-size".into(),
                    format!("{gb}GB"),
                ]),
                None => args.push("--no-cache".into()),
            },
            "mtplx" => {
                if let Some(value) = self.mtp {
                    args.push(if value { "--mtp" } else { "--no-mtp" }.into());
                }
                if let Some(value) = self.load_mtp {
                    args.push(if value { "--load-mtp" } else { "--no-load-mtp" }.into());
                }
                if let Some(bits) = self.mtp_quant_bits.filter(|bits| *bits > 0) {
                    args.extend(["--mtp-quant-bits".into(), bits.to_string()]);
                }
                match gb {
                    Some(gb) => args.extend([
                        "--ssd-session-cache".into(),
                        "on".into(),
                        "--ssd-session-cache-dir".into(),
                        cache_dir.display().to_string(),
                        "--ssd-session-cache-max-size".into(),
                        format!("{gb}GB"),
                    ]),
                    None => args.extend(["--ssd-session-cache".into(), "off".into()]),
                }
            }
            "mlx-serve" => {
                if let Some(gb) = gb {
                    args.extend(["--prefix-cache-disk".into(), format!("{gb}GB")]);
                }
            }
            _ => {}
        }
        args.extend(split_arguments(self.extra_arguments.as_deref()));
        args
    }
}

fn text(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

/// Split a shell-ish extra-arguments string without invoking a shell. Quotes
/// group words; unknown escapes are kept verbatim.
pub fn split_arguments(value: Option<&str>) -> Vec<String> {
    let Some(value) = value else {
        return Vec::new();
    };
    let mut result = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for ch in value.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' && quote != Some('\'') {
            escaped = true;
            continue;
        }
        if let Some(active) = quote {
            if ch == active {
                quote = None;
            } else {
                current.push(ch);
            }
            continue;
        }
        match ch {
            '"' | '\'' => quote = Some(ch),
            c if c.is_whitespace() => {
                if !current.is_empty() {
                    result.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        result.push(current);
    }
    result
}

pub struct TemplateContext<'a> {
    pub root: &'a Path,
    pub port: u16,
    pub models: &'a Path,
    pub model: &'a str,
    pub model_id: &'a str,
    pub model_path: &'a Path,
    pub support: &'a Path,
    pub home: &'a Path,
}

impl TemplateContext<'_> {
    pub fn expand(&self, value: &str) -> String {
        let replacements = [
            ("{root}", self.root.display().to_string()),
            ("{port}", self.port.to_string()),
            ("{models}", self.models.display().to_string()),
            ("{model}", self.model.to_string()),
            ("{modelID}", self.model_id.to_string()),
            ("{modelPath}", self.model_path.display().to_string()),
            ("{support}", self.support.display().to_string()),
            ("{home}", self.home.display().to_string()),
        ];
        let mut result = value.to_string();
        for (token, replacement) in replacements {
            result = result.replace(token, &replacement);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extra_arguments_respect_quotes() {
        assert_eq!(
            split_arguments(Some("--foo 'a b' --bar=2")),
            vec!["--foo", "a b", "--bar=2"]
        );
        assert_eq!(split_arguments(Some("  ")), Vec::<String>::new());
    }

    #[test]
    fn tuning_merges_defaults_with_saved_fields() {
        let stored = Tuning {
            max_memory: Some("24G".into()),
            ..Tuning::default()
        };
        let merged = Tuning::effective("splash", Some(&stored));
        assert_eq!(merged.max_memory.as_deref(), Some("24G"));
        assert_eq!(merged.prefix_cache_disk_gb, Some(20));
        assert_eq!(merged.ple_ssd_offload, Some(true));
    }

    #[test]
    fn omlx_trust_remote_code_defaults_on_and_can_be_turned_off() {
        assert_eq!(
            Tuning::effective("omlx", None).trust_remote_code,
            Some(true)
        );
        let stored = Tuning {
            trust_remote_code: Some(false),
            ..Tuning::default()
        };
        assert_eq!(
            Tuning::effective("omlx", Some(&stored)).trust_remote_code,
            Some(false)
        );
    }

    #[test]
    fn manifests_keep_builtin_image_capability() {
        let manifest: Manifest = serde_json::from_value(serde_json::json!({
            "id": "mlx-serve",
            "name": "MLX-Serve",
            "capabilities": ["chat", "tool-use"],
        }))
        .unwrap();
        let descriptor = manifest.describe(&crate::engine::descriptor::descriptor("mlx-serve"));
        assert!(descriptor
            .capabilities
            .iter()
            .any(|capability| capability == "image"));
        assert!(descriptor
            .capabilities
            .iter()
            .any(|capability| capability == "speech"));
        assert!(descriptor
            .capabilities
            .iter()
            .any(|capability| capability == "tool-use"));
    }
}
