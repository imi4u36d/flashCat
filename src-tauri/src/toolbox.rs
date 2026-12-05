// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Declarative tool definitions: plugin seeds plus user edits.
//!
//! The plugin manifest remains the source of the initial list; the toolbox file
//! is the source of truth afterwards. Edits, deletions and enable switches are
//! persisted at the native app's path so switching branches keeps the same
//! tools. Recipe execution lives in `tools.rs`; this module only owns data and
//! validation.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::logs::now_seconds;
use crate::paths::Paths;

pub const MAXIMUM_TOOLS: usize = 64;
pub const MAXIMUM_STEPS: usize = 12;
pub const ALLOWED_OPERATIONS: [&str; 13] = [
    "fs.list",
    "fs.read",
    "fs.search",
    "fs.write",
    "fs.copy",
    "fs.move",
    "fs.mkdir",
    "fs.delete",
    "fs.stat",
    "filter.extensions",
    "template",
    "web.search",
    "web.fetch",
];
pub const WRITE_OPERATIONS: [&str; 5] = ["fs.write", "fs.copy", "fs.move", "fs.mkdir", "fs.delete"];

/// Recipes that only touch the network do not need a workspace, so they stay
/// available in plain conversations that were never bound to a directory.
pub fn workspace_free(tool: &ToolDefinition) -> bool {
    !tool.steps.is_empty()
        && tool
            .steps
            .iter()
            .all(|step| step.operation.starts_with("web."))
}

fn default_parameter_type() -> String {
    "string".into()
}

fn default_true() -> bool {
    true
}

fn default_revision() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ToolParameter {
    pub name: String,
    pub detail: String,
    #[serde(rename = "type", default = "default_parameter_type")]
    pub kind: String,
    pub required: bool,
    pub default_value: Option<String>,
}

impl Default for ToolParameter {
    fn default() -> Self {
        Self {
            name: String::new(),
            detail: String::new(),
            kind: default_parameter_type(),
            required: false,
            default_value: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
#[derive(Default)]
pub struct ToolStep {
    pub id: String,
    pub operation: String,
    pub arguments: BTreeMap<String, String>,
    #[serde(rename = "forEach")]
    pub for_each: Option<String>,
    pub output: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ToolDefinition {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub parameters: Vec<ToolParameter>,
    pub steps: Vec<ToolStep>,
    pub meta_action: Option<String>,
    pub is_built_in: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_revision")]
    pub revision: u32,
    pub updated_at: f64,
}

impl Default for ToolDefinition {
    fn default() -> Self {
        Self {
            id: String::new(),
            title: String::new(),
            summary: String::new(),
            parameters: Vec::new(),
            steps: Vec::new(),
            meta_action: None,
            is_built_in: false,
            enabled: true,
            revision: 1,
            updated_at: 0.0,
        }
    }
}

impl ToolDefinition {
    pub fn is_meta(&self) -> bool {
        self.meta_action.is_some()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolboxView {
    pub tools: Vec<ToolDefinition>,
    pub available: bool,
    pub enabled: bool,
    pub path: String,
}

pub fn view(state: &crate::state::AppState) -> ToolboxView {
    ToolboxView {
        tools: state.toolbox.tools(),
        available: state.toolbox.available(),
        enabled: state.plugins.has_enabled_agent_tools(),
        path: state.toolbox.path().display().to_string(),
    }
}

#[derive(Debug, Clone, Default)]
pub struct ToolSeeds {
    pub tools: Vec<ToolDefinition>,
    pub version: String,
    pub available: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Snapshot {
    version: u32,
    seed_version: Option<String>,
    #[serde(rename = "seedIDs")]
    seed_ids: Option<Vec<String>>,
    tools: Option<Vec<ToolDefinition>>,
}

struct Inner {
    tools: Vec<ToolDefinition>,
    seeds: Vec<ToolDefinition>,
    seed_version: String,
    available: bool,
    persisted_seed_version: Option<String>,
    persisted_seed_ids: Vec<String>,
}

pub struct ToolboxStore {
    path: PathBuf,
    inner: Mutex<Inner>,
}

impl ToolboxStore {
    pub fn load(paths: &Paths, seeds: ToolSeeds) -> Self {
        Self::at(
            paths.toolbox_file(),
            seeds.tools,
            seeds.version,
            seeds.available,
        )
    }

    pub fn at(
        path: PathBuf,
        seeds: Vec<ToolDefinition>,
        seed_version: String,
        available: bool,
    ) -> Self {
        let (saved, saved_version, saved_ids) = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Snapshot>(&text).ok())
            .map(|snapshot| {
                (
                    snapshot.tools.unwrap_or_default(),
                    snapshot.seed_version,
                    snapshot.seed_ids.unwrap_or_default(),
                )
            })
            .unwrap_or_default();
        let tools = merge_tools(
            saved,
            saved_version.as_deref(),
            &saved_ids,
            &seeds,
            &seed_version,
        );
        let store = Self {
            path,
            inner: Mutex::new(Inner {
                tools,
                seeds,
                seed_version,
                available,
                persisted_seed_version: saved_version,
                persisted_seed_ids: saved_ids,
            }),
        };
        store.save();
        store
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn available(&self) -> bool {
        self.inner.lock().available
    }

    pub fn tools(&self) -> Vec<ToolDefinition> {
        self.inner.lock().tools.clone()
    }

    pub fn enabled_tools(&self) -> Vec<ToolDefinition> {
        self.inner
            .lock()
            .tools
            .iter()
            .filter(|tool| tool.enabled)
            .cloned()
            .collect()
    }

    pub fn tool(&self, id: &str) -> Option<ToolDefinition> {
        self.inner
            .lock()
            .tools
            .iter()
            .find(|tool| tool.id == id)
            .cloned()
    }

    pub fn apply_plugin_state(&self, seeds: ToolSeeds) {
        let mut inner = self.inner.lock();
        let tools = merge_tools(
            inner.tools.clone(),
            inner.persisted_seed_version.as_deref(),
            &inner.persisted_seed_ids,
            &seeds.tools,
            &seeds.version,
        );
        inner.tools = tools;
        inner.seeds = seeds.tools;
        inner.seed_version = seeds.version;
        inner.available = seeds.available;
        drop(inner);
        self.save();
    }

    pub fn create(&self, mut definition: ToolDefinition) -> Result<ToolDefinition, String> {
        let raw = definition.id.trim();
        let mut id = if raw.is_empty() {
            format!("custom.{}", &uuid::Uuid::new_v4().simple().to_string()[..8])
        } else {
            normalize_id(raw)?
        };
        if !id.starts_with("custom.") {
            id = format!("custom.{id}");
        }
        definition.id = id;
        definition.is_built_in = false;
        definition.meta_action = None;
        definition.revision = 1;
        definition.updated_at = now_seconds();
        normalize_definition(&mut definition);
        validate(&definition)?;
        let mut inner = self.inner.lock();
        if inner.tools.iter().any(|tool| tool.id == definition.id) {
            return Err(format!("工具 {} 已存在", definition.id));
        }
        if inner.tools.len() >= MAXIMUM_TOOLS {
            return Err(format!("工具数量已达上限 {MAXIMUM_TOOLS}"));
        }
        inner.tools.push(definition.clone());
        sort_tools(&mut inner.tools);
        drop(inner);
        self.save();
        Ok(definition)
    }

    pub fn update(&self, mut definition: ToolDefinition) -> Result<ToolDefinition, String> {
        let mut inner = self.inner.lock();
        let index = inner
            .tools
            .iter()
            .position(|tool| tool.id == definition.id)
            .ok_or_else(|| format!("找不到工具 {}", definition.id))?;
        let existing = &inner.tools[index];
        definition.is_built_in = existing.is_built_in;
        definition.meta_action = existing.meta_action.clone();
        definition.revision = existing.revision.saturating_add(1).max(2);
        definition.updated_at = now_seconds();
        normalize_definition(&mut definition);
        validate(&definition)?;
        inner.tools[index] = definition.clone();
        sort_tools(&mut inner.tools);
        drop(inner);
        self.save();
        Ok(definition)
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        {
            let mut inner = self.inner.lock();
            let before = inner.tools.len();
            inner.tools.retain(|tool| tool.id != id);
            if inner.tools.len() == before {
                return Err(format!("找不到工具 {id}"));
            }
        }
        self.save();
        Ok(())
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> Result<(), String> {
        {
            let mut inner = self.inner.lock();
            let tool = inner
                .tools
                .iter_mut()
                .find(|tool| tool.id == id)
                .ok_or_else(|| format!("找不到工具 {id}"))?;
            tool.enabled = enabled;
            tool.updated_at = now_seconds();
        }
        self.save();
        Ok(())
    }

    pub fn restore_builtins(&self) {
        {
            let mut inner = self.inner.lock();
            let mut tools: Vec<ToolDefinition> = inner
                .tools
                .iter()
                .filter(|tool| !tool.is_built_in && !tool.is_meta())
                .cloned()
                .collect();
            tools.extend(inner.seeds.iter().map(normalized_seed));
            if tools.len() > MAXIMUM_TOOLS {
                tools.truncate(MAXIMUM_TOOLS);
            }
            sort_tools(&mut tools);
            inner.tools = tools;
        }
        self.save();
    }

    fn save(&self) {
        let mut inner = self.inner.lock();
        inner.persisted_seed_version = Some(inner.seed_version.clone());
        inner.persisted_seed_ids = inner.seeds.iter().map(|tool| tool.id.clone()).collect();
        let snapshot = Snapshot {
            version: 2,
            seed_version: Some(inner.seed_version.clone()),
            seed_ids: Some(inner.seeds.iter().map(|tool| tool.id.clone()).collect()),
            tools: Some(inner.tools.clone()),
        };
        let Ok(text) = serde_json::to_string_pretty(&snapshot) else {
            return;
        };
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let temporary = self.path.with_extension("json.tmp");
        if std::fs::write(&temporary, text).is_ok() {
            let _ = std::fs::rename(&temporary, &self.path);
        }
    }
}

fn merge_tools(
    saved: Vec<ToolDefinition>,
    saved_seed_version: Option<&str>,
    known_seed_ids: &[String],
    seeds: &[ToolDefinition],
    seed_version: &str,
) -> Vec<ToolDefinition> {
    let saved_by_id: BTreeMap<String, ToolDefinition> = saved
        .into_iter()
        .map(|tool| (tool.id.clone(), tool))
        .collect();
    let same_version = saved_seed_version == Some(seed_version);
    let known: BTreeSet<String> = known_seed_ids
        .iter()
        .cloned()
        .chain(
            saved_by_id
                .values()
                .filter(|tool| tool.is_built_in)
                .map(|tool| tool.id.clone()),
        )
        .collect();
    let mut merged = Vec::new();
    for raw_seed in seeds {
        let seed = normalized_seed(raw_seed);
        let existing = saved_by_id.get(&seed.id);
        // A built-in the user deleted in this plugin version stays deleted.
        if same_version && existing.is_none() && known.contains(&seed.id) {
            continue;
        }
        let mut tool = seed.clone();
        if same_version {
            if let Some(existing) = existing {
                if existing.is_built_in || existing.is_meta() {
                    tool = existing.clone();
                    tool.is_built_in = true;
                    tool.meta_action = seed.meta_action.clone();
                }
            }
        }
        if let Some(existing) = existing {
            tool.enabled = existing.enabled;
        }
        merged.push(tool);
    }
    let seed_ids: BTreeSet<&str> = seeds.iter().map(|tool| tool.id.as_str()).collect();
    merged.extend(saved_by_id.into_values().filter(|tool| {
        !tool.is_built_in && !tool.is_meta() && !seed_ids.contains(tool.id.as_str())
    }));
    if merged.len() > MAXIMUM_TOOLS {
        merged.truncate(MAXIMUM_TOOLS);
    }
    sort_tools(&mut merged);
    merged
}

fn normalized_seed(tool: &ToolDefinition) -> ToolDefinition {
    let mut seed = tool.clone();
    seed.is_built_in = true;
    seed.revision = 1;
    seed.updated_at = 0.0;
    seed
}

fn sort_tools(tools: &mut [ToolDefinition]) {
    tools.sort_by(|left, right| {
        left.title
            .to_lowercase()
            .cmp(&right.title.to_lowercase())
            .then_with(|| left.id.cmp(&right.id))
    });
}

fn normalize_definition(definition: &mut ToolDefinition) {
    for parameter in &mut definition.parameters {
        let kind = parameter.kind.to_ascii_lowercase();
        parameter.kind = match kind.as_str() {
            "string" | "boolean" | "integer" | "object" => kind,
            _ => "string".into(),
        };
    }
    for step in &mut definition.steps {
        if step.id.trim().is_empty() {
            step.id = uuid::Uuid::new_v4().to_string();
        }
    }
}

pub fn validate(definition: &ToolDefinition) -> Result<(), String> {
    normalize_id(&definition.id)?;
    if definition.title.trim().is_empty() {
        return Err("工具名称不能为空".into());
    }
    if definition.summary.trim().is_empty() {
        return Err("工具描述不能为空".into());
    }
    if definition.summary.chars().count() > 600 {
        return Err("工具描述太长".into());
    }
    if definition.parameters.len() > 16 {
        return Err("参数太多".into());
    }
    let mut names = BTreeSet::new();
    for parameter in &definition.parameters {
        if parameter.name.trim().is_empty() {
            return Err("参数名不能为空".into());
        }
        if !names.insert(parameter.name.clone()) {
            return Err(format!("参数名重复：{}", parameter.name));
        }
        if !matches!(
            parameter.kind.as_str(),
            "string" | "boolean" | "integer" | "object"
        ) {
            return Err(format!("参数 {} 的类型不支持", parameter.name));
        }
    }
    if definition.is_meta() {
        if !definition.steps.is_empty() {
            return Err("元工具不能包含配方步骤".into());
        }
        if !matches!(
            definition.meta_action.as_deref(),
            Some("list" | "get" | "create" | "update" | "delete" | "test")
        ) {
            return Err("元工具动作不支持".into());
        }
        return Ok(());
    }
    if definition.steps.is_empty() {
        return Err("配方至少需要一个步骤".into());
    }
    if definition.steps.len() > MAXIMUM_STEPS {
        return Err("配方步骤太多".into());
    }
    let mut outputs = BTreeSet::new();
    for step in &definition.steps {
        if !ALLOWED_OPERATIONS.contains(&step.operation.as_str()) {
            return Err(format!("未知操作：{}", step.operation));
        }
        if let Some(output) = step.output.as_ref().filter(|value| !value.is_empty()) {
            if !outputs.insert(output.clone()) {
                return Err(format!("输出名重复：{output}"));
            }
        }
        if let Some(for_each) = step.for_each.as_ref().filter(|value| !value.is_empty()) {
            if !outputs.contains(for_each) {
                return Err(format!("forEach 引用了不存在的输出：{for_each}"));
            }
        }
    }
    Ok(())
}

fn normalize_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("工具 id 不能为空".into());
    }
    if trimmed.chars().count() > 64 {
        return Err("工具 id 太长".into());
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
    {
        return Err("工具 id 只能包含字母、数字、点、下划线和短横线".into());
    }
    Ok(trimmed.to_string())
}

pub fn from_manifest_values(values: &[serde_json::Value]) -> Vec<ToolDefinition> {
    values
        .iter()
        .filter_map(|value| serde_json::from_value::<ToolDefinition>(value.clone()).ok())
        .map(|mut tool| {
            tool.is_built_in = true;
            normalize_definition(&mut tool);
            tool
        })
        .filter(|tool| validate(tool).is_ok())
        .collect()
}

pub fn refusal(state: &Arc<crate::state::AppState>, tool: &str) -> String {
    if state.toolbox.tool(tool).is_some() {
        "工具已停用，或工具箱插件不可用。".into()
    } else {
        format!("工具不可用：{tool}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seeds() -> (Vec<ToolDefinition>, String) {
        let value: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.toolbox/plugin.json"
        ))
        .unwrap();
        let tools = from_manifest_values(
            value
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        (tools, "toolbox@0.1.0".into())
    }

    fn temp_path(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("flashcat-toolbox-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        root.join(name)
    }

    fn store(path: &Path, seeds: &[ToolDefinition], version: &str) -> ToolboxStore {
        ToolboxStore::at(path.to_path_buf(), seeds.to_vec(), version.into(), true)
    }

    #[test]
    fn seeds_builtins_and_persists_custom_tools() {
        let path = temp_path("tools.json");
        let (seeds, version) = seeds();
        let store = store(&path, &seeds, &version);
        assert!(store.tool("fs.read").is_some());
        assert!(store.tool("tool.create").is_some());

        let created = store
            .create(ToolDefinition {
                id: "hello".into(),
                title: "打招呼".into(),
                summary: "读取问候文件。".into(),
                steps: vec![ToolStep {
                    operation: "fs.read".into(),
                    arguments: BTreeMap::from([("path".into(), "hello.txt".into())]),
                    output: Some("content".into()),
                    ..ToolStep::default()
                }],
                ..ToolDefinition::default()
            })
            .unwrap();
        assert_eq!(created.id, "custom.hello");
        assert!(!created.is_built_in);
        assert_eq!(created.revision, 1);

        let reloaded = ToolboxStore::at(path.clone(), seeds.clone(), version.clone(), true);
        assert_eq!(reloaded.tool("custom.hello").unwrap().title, "打招呼");
        let mut edited = created;
        edited.title = "问候".into();
        assert_eq!(reloaded.update(edited).unwrap().revision, 2);
        assert_eq!(
            ToolboxStore::at(path.clone(), seeds.clone(), version.clone(), true)
                .tool("custom.hello")
                .unwrap()
                .title,
            "问候"
        );
    }

    #[test]
    fn deleted_builtins_stay_deleted_until_restored() {
        let path = temp_path("tools.json");
        let (seeds, version) = seeds();
        let store = store(&path, &seeds, &version);
        store.delete("fs.search").unwrap();
        assert!(store.tool("fs.search").is_none());
        store.apply_plugin_state(ToolSeeds {
            tools: seeds.clone(),
            version: version.clone(),
            available: true,
        });
        assert!(store.tool("fs.search").is_none());
        assert!(
            ToolboxStore::at(path.clone(), seeds.clone(), version.clone(), true)
                .tool("fs.search")
                .is_none()
        );
        ToolboxStore::at(path.clone(), seeds.clone(), version.clone(), true).restore_builtins();
        assert!(ToolboxStore::at(path, seeds, version, true)
            .tool("fs.search")
            .is_some());
    }

    #[test]
    fn disabling_the_plugin_hides_builtins_but_keeps_custom_tools() {
        let path = temp_path("tools.json");
        let (seeds, version) = seeds();
        let store = store(&path, &seeds, &version);
        let custom = store
            .create(ToolDefinition {
                id: "keep".into(),
                title: "保留".into(),
                summary: "自定义工具。".into(),
                steps: vec![ToolStep {
                    operation: "fs.read".into(),
                    arguments: BTreeMap::from([("path".into(), "a.txt".into())]),
                    ..ToolStep::default()
                }],
                ..ToolDefinition::default()
            })
            .unwrap();
        store.apply_plugin_state(ToolSeeds {
            tools: Vec::new(),
            version: String::new(),
            available: false,
        });
        assert!(!store.available());
        assert!(store.tool("fs.read").is_none());
        assert!(store.tool(&custom.id).is_some());
        store.apply_plugin_state(ToolSeeds {
            tools: seeds,
            version,
            available: true,
        });
        assert!(store.available());
        assert!(store.tool("fs.read").is_some());
        assert!(store.tool(&custom.id).is_some());
    }

    #[test]
    fn plugin_version_bump_replays_titles_but_keeps_enabled_preference() {
        let path = temp_path("tools.json");
        let (seeds, version) = seeds();
        let store = store(&path, &seeds, &version);
        let mut read = store.tool("fs.read").unwrap();
        read.title = "我的读取".into();
        store.update(read).unwrap();
        store.set_enabled("fs.read", false).unwrap();
        assert_eq!(store.tool("fs.read").unwrap().title, "我的读取");
        assert!(!store.tool("fs.read").unwrap().enabled);

        store.apply_plugin_state(ToolSeeds {
            tools: seeds,
            version: format!("{version}-next"),
            available: true,
        });
        assert_eq!(store.tool("fs.read").unwrap().title, "读取文件");
        assert!(!store.tool("fs.read").unwrap().enabled);
    }

    #[test]
    fn invalid_definitions_are_rejected() {
        let path = temp_path("tools.json");
        let (seeds, version) = seeds();
        let store = store(&path, &seeds, &version);
        let mut tool = ToolDefinition {
            id: "custom.bad".into(),
            title: "坏工具".into(),
            summary: "没有步骤。".into(),
            ..ToolDefinition::default()
        };
        assert!(store.create(tool.clone()).is_err());
        tool.steps.push(ToolStep {
            operation: "tool.create".into(),
            ..ToolStep::default()
        });
        assert!(store.create(tool).is_err());
    }

    #[test]
    fn web_search_manifest_exposes_both_tools_without_a_workspace() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(
            "../../plugins/com.flashcat.web-search/plugin.json"
        ))
        .unwrap();
        let tools = from_manifest_values(
            manifest
                .get("tools")
                .and_then(|tools| tools.as_array())
                .map(Vec::as_slice)
                .unwrap_or(&[]),
        );
        assert_eq!(tools.len(), 2);
        assert!(tools.iter().any(|tool| tool.id == "web.search"));
        assert!(tools.iter().any(|tool| tool.id == "web.fetch"));
        assert!(tools.iter().all(workspace_free));
    }
}
