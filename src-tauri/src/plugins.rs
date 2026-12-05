// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::paths::Paths;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct PluginPermission {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct PluginManifest {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub summary: String,
    pub icon: String,
    pub detail: String,
    pub capabilities: Vec<String>,
    pub permissions: Vec<PluginPermission>,
    pub tools: Vec<Value>,
    pub sidebar: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginView {
    pub id: String,
    pub name: String,
    pub version: String,
    pub summary: String,
    pub icon: String,
    pub detail: String,
    pub capabilities: Vec<String>,
    pub permissions: Vec<PluginPermission>,
    pub tools: Vec<Value>,
    pub sidebar: Option<Value>,
    pub enabled: bool,
    pub bundled: bool,
    pub path: String,
}

struct Loaded {
    manifest: PluginManifest,
    root: PathBuf,
    bundled: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct StateFile {
    enabled: BTreeMap<String, bool>,
    removed: Vec<String>,
}

pub struct PluginRegistry {
    plugins: Mutex<Vec<Loaded>>,
    state: Mutex<StateFile>,
    state_path: PathBuf,
    user_root: PathBuf,
    removed_root: PathBuf,
    issues: Mutex<Vec<String>>,
}

impl PluginRegistry {
    pub fn load(paths: &Paths) -> Self {
        let state_path = paths.support.join("plugins-state.json");
        let state = std::fs::read_to_string(&state_path)
            .ok()
            .and_then(|text| serde_json::from_str::<StateFile>(&text).ok())
            .unwrap_or_default();
        let registry = Self {
            plugins: Mutex::new(Vec::new()),
            state: Mutex::new(state),
            state_path,
            user_root: paths.support.join("plugins"),
            removed_root: paths.plugin_data_dir().join("removed-plugins"),
            issues: Mutex::new(Vec::new()),
        };
        registry.rescan(paths);
        registry
    }

    pub fn rescan(&self, paths: &Paths) {
        let mut loaded: Vec<Loaded> = Vec::new();
        let mut issues = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        let mut roots: Vec<(PathBuf, bool)> = Vec::new();
        if let Some(extra) = std::env::var_os("FLASHCAT_PLUGINS_DIR") {
            roots.push((PathBuf::from(extra), false));
        }
        roots.push((paths.support.join("plugins"), false));
        roots.push((
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins"),
            true,
        ));
        if let Ok(resource) = std::env::var("FLASHCAT_RESOURCE_DIR") {
            roots.push((PathBuf::from(resource).join("plugins"), true));
        }
        let removed = self.state.lock().removed.clone();
        for (root, bundled) in roots {
            let Ok(entries) = std::fs::read_dir(&root) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let manifest_path = path.join("plugin.json");
                if !manifest_path.is_file() {
                    continue;
                }
                match std::fs::read_to_string(&manifest_path)
                    .ok()
                    .and_then(|text| serde_json::from_str::<PluginManifest>(&text).ok())
                {
                    Some(manifest) if !manifest.id.is_empty() => {
                        if !seen.insert(manifest.id.clone()) {
                            continue;
                        }
                        if removed.iter().any(|id| id == &manifest.id) {
                            continue;
                        }
                        loaded.push(Loaded {
                            manifest,
                            root: path,
                            bundled,
                        });
                    }
                    _ => issues.push(format!("{} 无法解析 plugin.json", path.display())),
                }
            }
        }
        // First-party packs are also embedded so a release bundle never loses
        // them just because Resources/plugins is missing.
        for (id, text) in [
            (
                "com.flashcat.toolbox",
                include_str!("../../plugins/com.flashcat.toolbox/plugin.json"),
            ),
            (
                "com.flashcat.workspace-organizer",
                include_str!("../../plugins/com.flashcat.workspace-organizer/plugin.json"),
            ),
            (
                "com.flashcat.web-search",
                include_str!("../../plugins/com.flashcat.web-search/plugin.json"),
            ),
        ] {
            if seen.contains(id) || removed.iter().any(|removed| removed == id) {
                continue;
            }
            if let Ok(manifest) = serde_json::from_str::<PluginManifest>(text) {
                let root = std::env::current_exe()
                    .ok()
                    .and_then(|exe| exe.parent().and_then(Path::parent).map(Path::to_path_buf))
                    .unwrap_or_else(|| PathBuf::from("/"))
                    .join("Resources/plugins")
                    .join(id);
                loaded.push(Loaded {
                    manifest,
                    root,
                    bundled: true,
                });
            }
        }
        *self.plugins.lock() = loaded;
        *self.issues.lock() = issues;
    }

    pub fn list(&self) -> Vec<PluginView> {
        let state = self.state.lock();
        self.plugins
            .lock()
            .iter()
            .map(|loaded| PluginView {
                id: loaded.manifest.id.clone(),
                name: loaded.manifest.name.clone(),
                version: loaded.manifest.version.clone(),
                summary: loaded.manifest.summary.clone(),
                icon: loaded.manifest.icon.clone(),
                detail: loaded.manifest.detail.clone(),
                capabilities: loaded.manifest.capabilities.clone(),
                permissions: loaded.manifest.permissions.clone(),
                tools: loaded.manifest.tools.clone(),
                sidebar: loaded.manifest.sidebar.clone(),
                enabled: *state.enabled.get(&loaded.manifest.id).unwrap_or(&true),
                bundled: loaded.bundled,
                path: loaded.root.display().to_string(),
            })
            .collect()
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) {
        {
            let mut state = self.state.lock();
            state.enabled.insert(id.to_string(), enabled);
            state.removed.retain(|removed| removed != id);
        }
        self.save();
    }

    /// Removing a user plugin moves its directory aside instead of deleting it,
    /// so the plugin center can offer a restore. Bundled plugins cannot be
    /// removed (doing so would break the app signature).
    pub fn remove(&self, id: &str) -> Result<(), String> {
        let loaded = self
            .plugins
            .lock()
            .iter()
            .find(|plugin| plugin.manifest.id == id)
            .map(|plugin| (plugin.root.clone(), plugin.bundled))
            .ok_or_else(|| "没有这个插件".to_string())?;
        if loaded.1 {
            return Err("随应用分发的插件不能删除，只能停用".into());
        }
        if !loaded.0.starts_with(&self.user_root) {
            return Err("这个插件不在用户插件目录里".into());
        }
        std::fs::create_dir_all(&self.removed_root).map_err(|error| error.to_string())?;
        let target = self.removed_root.join(id);
        if target.exists() {
            let _ = std::fs::remove_dir_all(&target);
        }
        std::fs::rename(&loaded.0, &target).map_err(|error| error.to_string())?;
        self.state.lock().removed.push(id.to_string());
        self.save();
        Ok(())
    }

    pub fn restore(&self, id: &str) -> Result<(), String> {
        let source = self.removed_root.join(id);
        if !source.is_dir() {
            return Err("没有找到可恢复的插件目录".into());
        }
        std::fs::create_dir_all(&self.user_root).map_err(|error| error.to_string())?;
        std::fs::rename(&source, self.user_root.join(id)).map_err(|error| error.to_string())?;
        {
            let mut state = self.state.lock();
            state.removed.retain(|removed| removed != id);
            state.enabled.insert(id.to_string(), true);
        }
        self.save();
        Ok(())
    }

    pub fn removed(&self) -> Vec<String> {
        self.state.lock().removed.clone()
    }

    pub fn tool_seed_state(&self) -> crate::toolbox::ToolSeeds {
        let mut tools = Vec::new();
        let mut versions = Vec::new();
        let mut available = false;
        let enabled = self.state.lock().enabled.clone();
        for loaded in self.plugins.lock().iter() {
            let agent_tools = loaded
                .manifest
                .capabilities
                .iter()
                .any(|capability| capability.eq_ignore_ascii_case("agentTools"));
            if !agent_tools || !*enabled.get(&loaded.manifest.id).unwrap_or(&true) {
                continue;
            }
            available = true;
            tools.extend(crate::toolbox::from_manifest_values(&loaded.manifest.tools));
            versions.push(format!(
                "{}@{}",
                loaded.manifest.id, loaded.manifest.version
            ));
        }
        crate::toolbox::ToolSeeds {
            tools,
            version: versions.join("+"),
            available,
        }
    }

    pub fn has_enabled_agent_tools(&self) -> bool {
        let enabled = self.state.lock().enabled.clone();
        self.plugins.lock().iter().any(|loaded| {
            loaded
                .manifest
                .capabilities
                .iter()
                .any(|capability| capability.eq_ignore_ascii_case("agentTools"))
                && *enabled.get(&loaded.manifest.id).unwrap_or(&true)
        })
    }

    pub fn issues(&self) -> Vec<String> {
        self.issues.lock().clone()
    }

    fn save(&self) {
        if let Some(parent) = self.state_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(text) = serde_json::to_string_pretty(&*self.state.lock()) {
            let _ = std::fs::write(&self.state_path, text);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_paths() -> (Paths, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!("flashcat-plugins-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let paths = Paths {
            home: root.clone(),
            support: root.clone(),
            logs: root.clone(),
        };
        (paths, root)
    }

    #[test]
    fn bundled_web_search_plugin_seeds_both_tools() {
        let (paths, root) = temp_paths();
        let registry = PluginRegistry::load(&paths);
        let seeds = registry.tool_seed_state();
        assert!(seeds.available);
        assert!(seeds.tools.iter().any(|tool| tool.id == "web.search"));
        assert!(seeds.tools.iter().any(|tool| tool.id == "web.fetch"));
        assert!(registry
            .list()
            .iter()
            .any(|plugin| plugin.id == "com.flashcat.web-search" && plugin.enabled));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn web_search_tools_reach_the_toolbox_schema() {
        let (paths, root) = temp_paths();
        let registry = PluginRegistry::load(&paths);
        let toolbox = crate::toolbox::ToolboxStore::load(&paths, registry.tool_seed_state());
        let rows = crate::tools::definitions_for(&toolbox.enabled_tools());
        assert!(rows
            .iter()
            .any(|row| row["function"]["name"] == "web.search"));
        assert!(rows
            .iter()
            .any(|row| row["function"]["name"] == "web.fetch"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn disabling_the_plugin_removes_its_seed_tools() {
        let (paths, root) = temp_paths();
        let registry = PluginRegistry::load(&paths);
        registry.set_enabled("com.flashcat.web-search", false);
        let seeds = registry.tool_seed_state();
        assert!(!seeds.tools.iter().any(|tool| tool.id == "web.search"));
        assert!(!seeds.tools.iter().any(|tool| tool.id == "web.fetch"));
        assert!(seeds.tools.iter().any(|tool| tool.id == "fs.read"));
        let _ = std::fs::remove_dir_all(root);
    }
}
