// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::path::Path;

use serde::Serialize;

use crate::engine::descriptor::{EngineDescriptor, ModelLayout};
use crate::engine::manifest::Manifest;
use crate::engine::store::InstalledPack;
use crate::paths::{self, Paths};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    pub id: String,
    pub engine: String,
    pub name: String,
    pub path: String,
    pub bytes: u64,
    pub modified: f64,
    pub quantization: Option<String>,
    pub family: Option<String>,
    pub capabilities: Vec<String>,
    /// A symlink into `shared-models`, or (for Splash) a shared copy read via
    /// `--target`. The row is still engine-specific; the weights are not.
    pub shared: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub id: String,
    pub engine: String,
    pub name: String,
    pub detail: String,
    pub memory_gb: u32,
    pub size_gb: u32,
    pub installed: bool,
    pub repo: String,
    pub variant: Option<String>,
    pub quant: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    pub chip: String,
    pub cpu_cores: usize,
    pub memory_bytes: u64,
    pub disk_free_bytes: u64,
    pub platform: String,
}

pub fn installed_model_ids(paths: &Paths, engine: &str, layout: ModelLayout) -> Vec<String> {
    installed_models(paths, engine, layout)
        .into_iter()
        .map(|row| row.id)
        .collect()
}

pub fn installed_models(paths: &Paths, engine: &str, layout: ModelLayout) -> Vec<ModelRow> {
    let root = paths.engine_models_dir(engine);
    let mut rows = Vec::new();
    let shared_root = paths.shared_models_dir();
    let entries = std::fs::read_dir(&root).ok();
    if let Some(entries) = entries {
        match layout {
            ModelLayout::Nested => {
                for owner in entries.flatten() {
                    let owner_path = owner.path();
                    let Some(owner_name) = clean_name(&owner_path) else {
                        continue;
                    };
                    if !owner_path.is_dir() {
                        continue;
                    }
                    let Ok(repos) = std::fs::read_dir(&owner_path) else {
                        continue;
                    };
                    for repo in repos.flatten() {
                        let repo_path = repo.path();
                        if !repo_path.is_dir() {
                            continue;
                        }
                        let Some(repo_name) = clean_name(&repo_path) else {
                            continue;
                        };
                        let id = format!("{owner_name}/{repo_name}");
                        let shared = crate::sharing::is_shared_link(&repo_path, &shared_root);
                        rows.push(row_for(&id, engine, &repo_path, shared));
                    }
                }
            }
            ModelLayout::Flat | ModelLayout::External => {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_dir() {
                        continue;
                    }
                    let Some(name) = clean_name(&path) else {
                        continue;
                    };
                    let shared = crate::sharing::is_shared_link(&path, &shared_root);
                    rows.push(row_for(&name, engine, &path, shared));
                }
            }
        }
        if engine == "splash" {
            // Splash keeps prepared assemblies in hidden `.resolved/<hash>` (and a
            // selected copy under `.selections/<hash>`). Their `model.json` carries
            // the hub id the launcher takes, so the app must surface them instead of
            // treating the folder as empty.
            let mut roots = vec![paths.engine_models_dir(engine)];
            if paths.models_dir(engine) != paths.engine_models_dir(engine) {
                roots.push(paths.models_dir(engine));
            }
            for root in roots {
                for folder in [".resolved", ".selections"] {
                    let root = root.join(folder);
                    let Ok(entries) = std::fs::read_dir(&root) else {
                        continue;
                    };
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if !path.is_dir() {
                            continue;
                        }
                        let Ok(text) = std::fs::read_to_string(path.join("model.json")) else {
                            continue;
                        };
                        let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
                            continue;
                        };
                        let Some(id) = value.get("model").and_then(serde_json::Value::as_str)
                        else {
                            continue;
                        };
                        if rows.iter().any(|row| row.id == id) {
                            continue;
                        }
                        let bytes = value
                            .get("files")
                            .and_then(serde_json::Value::as_object)
                            .map(|files| {
                                files
                                    .values()
                                    .filter_map(|file| {
                                        file.get("bytes").and_then(serde_json::Value::as_u64)
                                    })
                                    .sum()
                            })
                            .unwrap_or_else(|| directory_size(&path));
                        let modified = std::fs::metadata(&path)
                            .and_then(|metadata| metadata.modified())
                            .ok()
                            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|duration| duration.as_secs_f64())
                            .unwrap_or_default();
                        let base = id.rsplit('/').next().unwrap_or(id);
                        rows.push(ModelRow {
                            id: id.to_string(),
                            engine: engine.to_string(),
                            name: base.to_string(),
                            path: path.display().to_string(),
                            bytes,
                            modified,
                            quantization: quant_token(base),
                            family: Some(
                                value
                                    .get("family")
                                    .and_then(serde_json::Value::as_str)
                                    .map(str::to_string)
                                    .or_else(|| family_name(base))
                                    .unwrap_or_else(|| "Splash".to_string()),
                            ),
                            capabilities: model_capabilities(&path, base),
                            shared: false,
                        });
                    }
                }
            }
        }
    }
    if engine == "splash" {
        // Splash never gets a link row: shared weights are read in place with
        // `--target`, so surface them as rows of their own.
        for row in crate::sharing::rows_for(paths, engine) {
            if !rows.iter().any(|existing| existing.id == row.id) {
                rows.push(row);
            }
        }
    }
    rows.sort_by(|left, right| {
        right
            .modified
            .partial_cmp(&left.modified)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    rows
}

fn clean_name(path: &Path) -> Option<String> {
    let name = path.file_name()?.to_string_lossy().to_string();
    if name.is_empty()
        || name.starts_with('.')
        || name.starts_with('_')
        || name == "models"
        || name == "shared"
    {
        None
    } else {
        Some(name)
    }
}

fn row_for(id: &str, engine: &str, path: &Path, shared: bool) -> ModelRow {
    let bytes = directory_size(path);
    let modified = std::fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs_f64())
        .unwrap_or_default();
    let base = id.rsplit('/').next().unwrap_or(id);
    let quantization = quant_token(base);
    ModelRow {
        id: id.to_string(),
        engine: engine.to_string(),
        name: base.replace("--", "/"),
        path: path.display().to_string(),
        bytes,
        modified,
        quantization,
        family: family_name(base),
        capabilities: model_capabilities(path, base),
        shared,
    }
}

/// What a weights directory can do, inferred without the engine running. The
/// names mirror the capability tokens the engine reports when it is up.
pub fn model_capabilities(path: &Path, name: &str) -> Vec<String> {
    let lower_name = name.to_ascii_lowercase();
    let directory = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    let index = std::fs::read_to_string(directory.join("model_index.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    let config = std::fs::read_to_string(directory.join("config.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    if directory.join("video_vae.safetensors").exists() {
        return vec!["video".into()];
    }
    if let Some(index) = index.as_ref() {
        let class = index
            .get("_class_name")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if class.contains("video") {
            return vec!["video".into()];
        }
        if class.contains("image")
            || (index.get("transformer").is_some() && index.get("vae").is_some())
        {
            return vec!["image".into()];
        }
    }
    if let Some(config) = config.as_ref() {
        let kind = config
            .get("model_type")
            .or_else(|| config.get("architecture"))
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if kind.contains("video")
            || ["wan", "ltx", "hunyuan"]
                .iter()
                .any(|token| kind.contains(token))
        {
            return vec!["video".into()];
        }
        if kind.contains("image") || kind.contains("diffusion") || kind.contains("flux") {
            return vec!["image".into()];
        }
        if config.get("vision_config").is_some() {
            return vec!["chat".into(), "vision".into()];
        }
        if kind.contains("vl") || kind.contains("vision") {
            return vec!["chat".into(), "vision".into()];
        }
    }
    if ["image", "flux", "diffusion", "qwen-image", "sd3", "sdxl"]
        .iter()
        .any(|token| lower_name.contains(token))
    {
        return vec!["image".into()];
    }
    if [
        "video",
        "wan2",
        "wan-2",
        "ltx",
        "hunyuanvideo",
        "fl2va",
        "t2v",
        "i2v",
    ]
    .iter()
    .any(|token| lower_name.contains(token))
    {
        return vec!["video".into()];
    }
    let has_mmproj = std::fs::read_dir(directory)
        .map(|entries| {
            entries.flatten().any(|entry| {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                name.contains("mmproj") && name.ends_with(".gguf")
            })
        })
        .unwrap_or(false)
        || directory.join("vision").exists();
    if has_mmproj {
        return vec!["chat".into(), "vision".into()];
    }
    vec!["chat".into()]
}

pub fn quant_token(name: &str) -> Option<String> {
    let upper = name.to_ascii_uppercase();
    let known = [
        "UD-Q4_K_M",
        "UD-Q4_K_XL",
        "UD-Q2_K_XL",
        "UD-IQ3_XXS",
        "Q4_K_M",
        "Q4_K_S",
        "Q5_K_M",
        "Q6_K",
        "Q8_0",
        "IQ3_S",
        "IQ4_XS",
        "Q2_0",
        "BF16",
        "FP16",
        "8BIT",
        "6BIT",
        "4BIT",
        "3BIT",
        "2BIT",
    ];
    for token in known {
        if upper.contains(token) {
            return Some(token.replace("BIT", "-bit"));
        }
    }
    let lower = name.to_ascii_lowercase();
    for token in ["8-bit", "6-bit", "4-bit", "3-bit", "2-bit", "4bit", "8bit"] {
        if lower.contains(token) {
            return Some(
                token
                    .trim_end_matches("bit")
                    .trim_end_matches('-')
                    .to_string()
                    + "-bit",
            );
        }
    }
    None
}

pub fn family_name(name: &str) -> Option<String> {
    let lower = name.to_ascii_lowercase();
    let families = [
        "qwen3.8", "qwen3.6", "qwen3.5", "qwen3", "qwen", "inkling", "flint", "mimo", "llama",
        "gemma", "mistral", "deepseek", "glm",
    ];
    for family in families {
        if lower.contains(family) {
            return Some(family.to_string());
        }
    }
    None
}

pub fn directory_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            total = total.saturating_add(directory_size(&entry.path()));
        } else if let Ok(metadata) = entry.metadata() {
            total = total.saturating_add(metadata.len());
        }
    }
    total
}

pub fn model_argument(
    _descriptor: &EngineDescriptor,
    manifest: &Manifest,
    selected: &str,
    path: &Path,
) -> String {
    match manifest.model_argument() {
        "path" => path.display().to_string(),
        "id" => selected.to_string(),
        _ => {
            if selected.contains("--") {
                selected.to_string()
            } else if paths::is_safe_repository(selected) {
                paths::model_folder_name(selected)
            } else {
                selected.to_string()
            }
        }
    }
}

pub fn hardware() -> Hardware {
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    system.refresh_cpu_all();
    let brand = system
        .cpus()
        .first()
        .map(|cpu| cpu.brand().trim().to_string())
        .unwrap_or_default();
    let chip = if brand.is_empty() {
        "Apple Silicon".to_string()
    } else {
        brand
    };
    let disk_free_bytes = disk_free();
    Hardware {
        chip,
        cpu_cores: system.cpus().len(),
        memory_bytes: system.total_memory(),
        disk_free_bytes,
        platform: format!("macOS {}", os_version()),
    }
}

fn disk_free() -> u64 {
    let paths = Paths::discover();
    let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    let c_path = std::ffi::CString::new(paths.support.display().to_string())
        .unwrap_or_else(|_| std::ffi::CString::new("/").unwrap());
    unsafe {
        if libc::statvfs(c_path.as_ptr(), stats.as_mut_ptr()) == 0 {
            let stats = stats.assume_init();
            return (stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64);
        }
    }
    0
}

fn os_version() -> String {
    let output = std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output();
    output
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|text| text.trim().to_string())
        .unwrap_or_else(|| "26".into())
}

pub fn recommendations(
    paths: &Paths,
    packs: &crate::engine::store::InstalledPacks,
    engine: &str,
) -> Vec<Recommendation> {
    let Some(pack) = packs.latest(engine) else {
        return Vec::new();
    };
    match engine {
        "splash" => splash_recommendations(paths, pack),
        "mtplx" => mtplx_recommendations(paths, pack),
        _ => Vec::new(),
    }
}

fn splash_recommendations(paths: &Paths, pack: &InstalledPack) -> Vec<Recommendation> {
    let path = pack.root.join("install/suggested-models.tsv");
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let memory_gb = (hardware().memory_bytes as f64 / 1_073_741_824.0).floor() as u32;
    let installed = installed_model_ids(paths, "splash", ModelLayout::Nested);
    let mut best: std::collections::BTreeMap<String, Recommendation> = Default::default();
    for row in text.lines() {
        let row = row.trim();
        if row.is_empty() || row.starts_with('#') {
            continue;
        }
        let columns: Vec<&str> = row.split('\t').collect();
        if columns.len() < 5 {
            continue;
        }
        let Ok(min_memory) = columns[2].trim().parse::<u32>() else {
            continue;
        };
        if min_memory > memory_gb {
            continue;
        }
        let id = columns[0].trim().to_string();
        let name = columns[1].trim().to_string();
        let size = columns[3].trim().parse::<u32>().unwrap_or(0);
        let detail = columns[4].trim().to_string();
        let entry = Recommendation {
            installed: installed.iter().any(|model| model == &id)
                || installed
                    .iter()
                    .any(|model| model.replace('/', "--") == paths::model_folder_name(&id)),
            variant: id
                .split_once(':')
                .map(|(_, variant)| variant.to_string())
                .filter(|variant| !variant.is_empty()),
            quant: quant_token(&name).or_else(|| quant_token(&id)),
            repo: id.clone(),
            id,
            engine: "splash".into(),
            name,
            detail,
            memory_gb: min_memory,
            size_gb: size,
        };
        let replace = best
            .get(&entry.name)
            .map(|current| entry.memory_gb > current.memory_gb)
            .unwrap_or(true);
        if replace {
            best.insert(entry.name.clone(), entry);
        }
    }
    let mut rows: Vec<Recommendation> = best.into_values().collect();
    rows.sort_by(|left, right| {
        right
            .memory_gb
            .cmp(&left.memory_gb)
            .then_with(|| left.name.cmp(&right.name))
    });
    rows
}

fn mtplx_recommendations(paths: &Paths, pack: &InstalledPack) -> Vec<Recommendation> {
    let catalog_path = pack
        .root
        .join("python/lib/python3.13/site-packages/mtplx/model_catalog.py");
    let Ok(text) = std::fs::read_to_string(catalog_path) else {
        return Vec::new();
    };
    let hw = hardware();
    let memory_gib = hw.memory_bytes as f64 / 1_073_741_824.0;
    let tier = chip_tier(&hw.chip);
    let installed = installed_model_ids(paths, "mtplx", ModelLayout::Flat);
    let mut rows = Vec::new();
    for block in text.split("CatalogModel(").skip(1) {
        let block = block.split("\n    ),").next().unwrap_or(block);
        let Some(id) = py_string(block, "id") else {
            continue;
        };
        let Some(hf_model_id) = py_string(block, "hf_model_id") else {
            continue;
        };
        let Some(peak) = py_number(block, "peak_memory_gib") else {
            continue;
        };
        if peak * 1.5 + 5.0 > memory_gib {
            continue;
        }
        let tier_constant = match tier {
            "modern" => "MODERN_TIER",
            "legacy" => "LEGACY_TIER",
            "intel" => "INTEL_TIER",
            _ => "",
        };
        if !tier_constant.is_empty() && !block.contains(tier_constant) {
            continue;
        }
        let display_name = py_string(block, "display_name").unwrap_or_else(|| id.clone());
        let detail = py_string(block, "detail").unwrap_or_default();
        let quant = detail
            .split_whitespace()
            .next()
            .filter(|value| value.contains("bit"))
            .map(str::to_string);
        let size_bytes = py_number(block, "size_bytes").unwrap_or(0.0);
        let folder = paths::model_folder_name(&hf_model_id);
        rows.push(Recommendation {
            id: folder.clone(),
            engine: "mtplx".into(),
            name: display_name,
            detail,
            memory_gb: peak.ceil() as u32,
            size_gb: (size_bytes / 1_073_741_824.0).ceil() as u32,
            installed: installed.iter().any(|model| model == &folder),
            repo: hf_model_id.clone(),
            variant: None,
            quant,
        });
    }
    rows.sort_by(|left, right| left.memory_gb.cmp(&right.memory_gb));
    rows
}

fn chip_tier(chip: &str) -> &'static str {
    let upper = chip.to_ascii_uppercase();
    if upper.contains("M3") || upper.contains("M4") || upper.contains("M5") {
        "modern"
    } else if upper.contains("M1") || upper.contains("M2") {
        "legacy"
    } else if upper.contains("INTEL") {
        "intel"
    } else {
        "modern"
    }
}

fn py_string(block: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=\"");
    let start = block.find(&needle)? + needle.len();
    let rest = &block[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn py_number(block: &str, key: &str) -> Option<f64> {
    let needle = format!("{key}=");
    let start = block.find(&needle)? + needle.len();
    let rest = &block[start..];
    let end = rest
        .find(|ch: char| !(ch.is_ascii_digit() || ch == '.' || ch == '_'))
        .unwrap_or(rest.len());
    rest[..end].replace('_', "").parse().ok()
}

/// The prepared Splash assembly for a hub id, if the pack already installed it.
pub fn resolved_assembly(paths: &Paths, model: &str) -> Option<std::path::PathBuf> {
    for root in [paths.models_dir("splash"), paths.splash_models_dir()] {
        for folder in [".resolved", ".selections"] {
            let dir = root.join(folder);
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let Ok(text) = std::fs::read_to_string(path.join("model.json")) else {
                    continue;
                };
                let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
                    continue;
                };
                if value.get("model").and_then(serde_json::Value::as_str) == Some(model) {
                    return Some(path);
                }
            }
        }
    }
    None
}

pub fn path_within_models(paths: &Paths, target: &Path) -> bool {
    paths::contains(target, &paths.models_root())
        || paths::contains(target, &paths.splash_models_dir())
}

pub fn remove_model(paths: &Paths, engine: &str, model: &str) -> Result<(), String> {
    let pack_layout = pack_layout(paths, engine);
    let path = crate::engine::store::model_path(paths, engine, pack_layout, model);
    if !path_within_models(paths, &path) || !path.exists() {
        return Err("模型路径不在模型目录内".into());
    }
    let shared = crate::sharing::is_shared_link(&path, &paths.shared_models_dir());
    if shared {
        // Never touch the shared copy when unlinking an engine: remove this
        // engine's link, then drop only its authorization.
        std::fs::remove_file(&path).map_err(|error| error.to_string())?;
        crate::sharing::revoke(paths, model, engine)?;
        return Ok(());
    }
    if paths::contains(&path, &paths.shared_models_dir()) {
        return Err("这是共享副本，请在共享模型里删除".into());
    }
    std::fs::remove_dir_all(&path).map_err(|error| error.to_string())
}

pub fn pack_layout(paths: &Paths, engine: &str) -> ModelLayout {
    let packs = crate::engine::store::InstalledPacks::scan(paths);
    packs
        .latest(engine)
        .map(|pack| pack.descriptor().model_layout)
        .unwrap_or_else(|| crate::engine::descriptor::descriptor(engine).model_layout)
}

/// Find which engine owns a model id. The active engine is preferred so a
/// model installed in two layouts still routes to the one serving requests.
pub fn resolve_engine(
    paths: &Paths,
    model: &str,
    active: Option<&str>,
) -> Option<(String, ModelLayout)> {
    let packs = crate::engine::store::InstalledPacks::scan(paths);
    let mut candidates: Vec<String> = packs.by_engine.keys().cloned().collect();
    if let Some(active) = active {
        candidates.sort_by_key(|id| if id == active { 0 } else { 1 });
    }
    for id in candidates {
        let layout = packs
            .latest(&id)
            .map(|pack| pack.descriptor().model_layout)
            .unwrap_or(ModelLayout::Flat);
        let path = crate::engine::store::model_path(paths, &id, layout, model);
        if path.exists() {
            return Some((id, layout));
        }
        let ids = installed_model_ids(paths, &id, layout);
        if ids.iter().any(|item| item == model) {
            return Some((id, layout));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quant_tokens_are_recognized() {
        assert_eq!(
            quant_token("Qwen3.8-27B-GGUF:UD-Q4_K_M").as_deref(),
            Some("UD-Q4_K_M")
        );
        assert_eq!(quant_token("Qwen3.8-27B-4bit").as_deref(), Some("4-bit"));
    }
}
