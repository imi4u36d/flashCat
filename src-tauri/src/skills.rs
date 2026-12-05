// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Skills are instruction packs: one directory with a `SKILL.md` whose YAML
//! frontmatter carries `name` and `description`. Scanning only reads files —
//! nothing in a skill is executed by the app.
//!
//! The chat loop publishes enabled skills as a compact catalog (name +
//! description) in the system prompt and exposes `skill.read` for progressive
//! disclosure. A message that starts with `/skill-name` gets that skill's body
//! injected for the turn, so the same convention works with small models that
//! never call tools.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::paths::Paths;
use crate::workspaces::Workspace;

pub const TOOL_NAME: &str = "skill.read";
const ENTRY: &str = "SKILL.md";
const MAX_SKILL_BYTES: u64 = 512 * 1024;
const MAX_RESOURCE_BYTES: u64 = 400 * 1024;
const MAX_INJECT_CHARS: usize = 48_000;
const MAX_TOOL_CHARS: usize = 60_000;
const MAX_CATALOG: usize = 60;
const MAX_DESCRIPTION_CHARS: usize = 240;

const BUILTIN_SKILLS: &[(&str, &str)] = &[
    (
        "persona-craft",
        include_str!("../skills/persona-craft/SKILL.md"),
    ),
    (
        "voice-craft",
        include_str!("../skills/voice-craft/SKILL.md"),
    ),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    User,
    Project,
    Claude,
}

impl Scope {
    fn as_str(self) -> &'static str {
        match self {
            Scope::User => "user",
            Scope::Project => "project",
            Scope::Claude => "claude",
        }
    }

    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "user" => Ok(Scope::User),
            "project" => Ok(Scope::Project),
            "claude" => Ok(Scope::Claude),
            other => Err(format!("未知的技能来源：{other}")),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Skill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub scope: Scope,
    pub root: PathBuf,
    pub workspace_id: Option<String>,
    pub removable: bool,
    pub bytes: u64,
    pub body: String,
    /// Canonical roots of nested skills under `<root>/.skills/*` or
    /// `<root>/skills/*`. Meta-skill routers (magpie-skills) symlink these to a
    /// shared library outside the skill directory, so resource reads are
    /// allowed inside them — but only when the directory actually carries a
    /// SKILL.md.
    pub nested_roots: Vec<PathBuf>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillView {
    pub id: String,
    pub name: String,
    pub description: String,
    pub scope: String,
    pub path: String,
    pub workspace_id: Option<String>,
    pub enabled: bool,
    pub removable: bool,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillResource {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDetail {
    pub skill: SkillView,
    pub body: String,
    pub resources: Vec<SkillResource>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct StateFile {
    disabled: BTreeSet<String>,
}

pub struct SkillRegistry {
    /// Environment override first, then the support directory.
    user_roots: Vec<(PathBuf, bool)>,
    claude_root: PathBuf,
    user: Mutex<Vec<Skill>>,
    claude: Mutex<Vec<Skill>>,
    state: Mutex<StateFile>,
    state_path: PathBuf,
    support_root: PathBuf,
    removed_root: PathBuf,
    issues: Mutex<Vec<String>>,
}

impl SkillRegistry {
    pub fn load(paths: &Paths) -> Self {
        let support_root = paths.skills_dir();
        let mut user_roots = Vec::new();
        if let Some(extra) = std::env::var_os("FLASHCAT_SKILLS_DIR") {
            if !extra.is_empty() {
                user_roots.push((PathBuf::from(extra), false));
            }
        }
        user_roots.push((support_root.clone(), true));
        let state_path = paths.support.join("skills-state.json");
        let state = std::fs::read_to_string(&state_path)
            .ok()
            .and_then(|text| serde_json::from_str::<StateFile>(&text).ok())
            .unwrap_or_default();
        let registry = Self {
            user_roots,
            claude_root: paths.home.join(".claude/skills"),
            user: Mutex::new(Vec::new()),
            claude: Mutex::new(Vec::new()),
            state: Mutex::new(state),
            state_path,
            support_root,
            removed_root: paths.plugin_data_dir().join("removed-skills"),
            issues: Mutex::new(Vec::new()),
        };
        registry.rescan();
        registry
    }

    /// Install bundled skills into the user skills root the first time they
    /// are seen. Existing directories and skills the user explicitly removed
    /// into `removed-skills/` are left untouched so user edits stick.
    pub fn seed_builtins(&self) {
        let mut seeded = false;
        for (id, content) in BUILTIN_SKILLS {
            let target = self.support_root.join(id);
            let removed = self.removed_root.join(id);
            if target.exists() || removed.exists() {
                continue;
            }
            if std::fs::create_dir_all(&target).is_err() {
                continue;
            }
            if std::fs::write(target.join(ENTRY), content).is_ok() {
                seeded = true;
            } else {
                let _ = std::fs::remove_dir_all(&target);
            }
        }
        if seeded {
            self.rescan();
        }
    }

    pub fn rescan(&self) {
        let mut issues = Vec::new();
        let mut user = Vec::new();
        let mut seen = BTreeSet::new();
        for (root, removable) in &self.user_roots {
            for skill in scan_root(root, Scope::User, None, *removable, &mut issues) {
                if seen.insert(skill.id.clone()) {
                    user.push(skill);
                }
            }
        }
        user.sort_by(|left, right| left.id.cmp(&right.id));
        let claude = scan_root(&self.claude_root, Scope::Claude, None, false, &mut issues);
        *self.user.lock() = user;
        *self.claude.lock() = claude;
        *self.issues.lock() = issues;
    }

    /// Every skill visible from any registered workspace, for the management UI.
    pub fn list(&self, workspaces: &[Workspace]) -> Vec<SkillView> {
        let mut rows = Vec::new();
        let mut seen = BTreeSet::new();
        for skill in self.user.lock().iter().chain(self.claude.lock().iter()) {
            if seen.insert((skill.id.clone(), None::<String>)) {
                rows.push(self.view(skill));
            }
        }
        for workspace in workspaces {
            let mut issues = Vec::new();
            for skill in scan_project(&workspace.path, &mut issues) {
                rows.push(self.view(&skill));
            }
        }
        rows
    }

    /// The enabled skills that apply to one turn: user skills plus the
    /// workspace's project skills, with project entries overriding by id.
    pub fn resolve(&self, workspace: Option<&str>) -> Vec<Skill> {
        let mut merged: BTreeMap<String, Skill> = BTreeMap::new();
        for skill in self.user.lock().iter().chain(self.claude.lock().iter()) {
            merged
                .entry(skill.id.clone())
                .or_insert_with(|| skill.clone());
        }
        if let Some(workspace) = workspace {
            let mut issues = Vec::new();
            for skill in scan_project(workspace, &mut issues) {
                merged.insert(skill.id.clone(), skill);
            }
        }
        merged
            .into_values()
            .filter(|skill| self.enabled(skill))
            .collect()
    }

    pub fn detail(
        &self,
        scope: &str,
        id: &str,
        workspace_id: Option<&str>,
    ) -> Result<SkillDetail, String> {
        let skill = self
            .find(scope, id, workspace_id)
            .ok_or_else(|| "没有这个技能".to_string())?;
        Ok(SkillDetail {
            skill: self.view(&skill),
            body: skill.body.clone(),
            resources: resources(&skill),
        })
    }

    pub fn set_enabled(
        &self,
        scope: &str,
        id: &str,
        workspace_id: Option<&str>,
        enabled: bool,
    ) -> Result<(), String> {
        let skill = self
            .find(scope, id, workspace_id)
            .ok_or_else(|| "没有这个技能".to_string())?;
        let key = state_key(&skill).ok_or_else(|| "技能来源无效".to_string())?;
        {
            let mut state = self.state.lock();
            if enabled {
                state.disabled.remove(&key);
            } else {
                state.disabled.insert(key);
            }
        }
        self.save();
        Ok(())
    }

    /// Create a user skill from a name + one-line description and open the
    /// template for editing. Collisions are refused so an import or an existing
    /// skill is never overwritten.
    pub fn create(&self, name: &str, description: &str) -> Result<Skill, String> {
        let name = name.replace(['\r', '\n'], " ");
        let name = name.trim();
        if name.is_empty() {
            return Err("技能名不能为空".into());
        }
        if name.chars().count() > 80 {
            return Err("技能名最长 80 个字符".into());
        }
        let id = slug(name);
        if id.is_empty() {
            return Err("技能名至少需要一个字母、数字或汉字".into());
        }
        let directory = self.support_root.join(&id);
        if directory.exists() {
            return Err(format!("已经有一个叫 {id} 的技能"));
        }
        let description = description.replace(['\r', '\n'], " ").trim().to_string();
        let description = if description.is_empty() {
            format!("{name} 的使用说明。")
        } else {
            description
        };
        std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        let text = format!(
            "---\nname: {name}\ndescription: {description}\n---\n\n# {name}\n\n在这里写清楚：\n\n1. 什么时候应该使用这个技能（触发条件）。\n2. 执行步骤与判断标准。\n3. 需要读取的参考文件、模板或注意事项。\n\n技能目录里的其它文件可以在对话中通过 `skill.read` 的 `path` 参数读取。\n"
        );
        std::fs::write(directory.join(ENTRY), text).map_err(|error| {
            let _ = std::fs::remove_dir_all(&directory);
            error.to_string()
        })?;
        self.state.lock().disabled.remove(&format!("user:{id}"));
        self.save();
        self.rescan();
        self.find("user", &id, None)
            .ok_or_else(|| "技能已创建，但重新扫描没有找到它".to_string())
    }

    /// Copy a directory that contains a SKILL.md into the user skills root.
    pub fn import(&self, source: &Path) -> Result<Skill, String> {
        if !source.is_dir() {
            return Err("技能来源必须是目录".into());
        }
        if !source.join(ENTRY).is_file() && !source.join("skill.md").is_file() {
            return Err("这个目录里没有 SKILL.md".into());
        }
        let name = source
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "无法读取来源目录名".to_string())?;
        let target = self.support_root.join(&name);
        if target.exists() {
            return Err(format!("技能目录 {name} 已经存在"));
        }
        std::fs::create_dir_all(&self.support_root).map_err(|error| error.to_string())?;
        if let Err(error) = copy_dir(source, &target) {
            let _ = std::fs::remove_dir_all(&target);
            return Err(error);
        }
        self.rescan();
        if let Some(skill) = self.user.lock().iter().find(|skill| skill.root == target) {
            self.state
                .lock()
                .disabled
                .remove(&format!("user:{}", skill.id));
            self.save();
        }
        let skill = self
            .user
            .lock()
            .iter()
            .find(|skill| skill.root == target)
            .cloned();
        skill.ok_or_else(|| "技能已复制，但重新扫描没有找到它".to_string())
    }

    /// Moves a user skill aside instead of deleting it, so the UI can restore.
    pub fn remove(&self, scope: &str, id: &str, workspace_id: Option<&str>) -> Result<(), String> {
        let skill = self
            .find(scope, id, workspace_id)
            .ok_or_else(|| "没有这个技能".to_string())?;
        if !skill.removable {
            return Err("这个技能目录是只读的，不能从应用里删除".into());
        }
        std::fs::create_dir_all(&self.removed_root).map_err(|error| error.to_string())?;
        let target = self.removed_root.join(&skill.id);
        if target.exists() {
            std::fs::remove_dir_all(&target).map_err(|error| error.to_string())?;
        }
        std::fs::rename(&skill.root, &target).map_err(|error| error.to_string())?;
        self.rescan();
        Ok(())
    }

    pub fn restore(&self, id: &str) -> Result<(), String> {
        let source = self.removed_root.join(safe_name(id)?);
        if !source.is_dir() {
            return Err("没有找到可恢复的技能目录".into());
        }
        std::fs::create_dir_all(&self.support_root).map_err(|error| error.to_string())?;
        let target = self.support_root.join(safe_name(id)?);
        if target.exists() {
            return Err("同名技能目录已经存在".into());
        }
        std::fs::rename(&source, &target).map_err(|error| error.to_string())?;
        self.rescan();
        Ok(())
    }

    pub fn removed(&self) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(&self.removed_root) else {
            return Vec::new();
        };
        let mut rows: Vec<String> = entries
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        rows.sort();
        rows
    }

    pub fn issues(&self) -> Vec<String> {
        self.issues.lock().clone()
    }

    /// Read a skill body or one of its files for the `skill.read` tool. Paths
    /// are canonicalized and must stay under the skill root.
    pub fn read_tool(&self, workspace: Option<&str>, args: &Value) -> Result<String, String> {
        let name = args
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "缺少技能名 name".to_string())?;
        let skills = self.resolve(workspace);
        let skill = skills
            .iter()
            .find(|skill| {
                skill.id.eq_ignore_ascii_case(name) || skill.name.eq_ignore_ascii_case(name)
            })
            .cloned()
            .or_else(|| {
                // Meta-skill routers list their entries by name while the files
                // live in nested `.skills/` directories. Accept the nested id
                // directly so a model that read the router can load the child.
                skills
                    .iter()
                    .flat_map(|parent| parent.nested_roots.iter())
                    .find_map(|root| {
                        let candidate = parse_skill(root, Scope::User, None, false).ok()?;
                        (candidate.id.eq_ignore_ascii_case(name)
                            || candidate.name.eq_ignore_ascii_case(name))
                        .then_some(candidate)
                    })
            })
            .ok_or_else(|| {
                let available = skills
                    .iter()
                    .map(|skill| skill.id.as_str())
                    .take(20)
                    .collect::<Vec<_>>()
                    .join("、");
                if available.is_empty() {
                    format!("没有可用的技能 {name}")
                } else {
                    format!(
                        "没有可用的技能 {name}。可用技能：{available}。如果它是某个技能里的子技能，用该技能的 path 参数读取。"
                    )
                }
            })?;
        match args
            .get("path")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            Some(relative) => read_resource(&skill, relative),
            None => Ok(format!(
                "技能 {} — {}\n\n{}",
                skill.id,
                skill.description,
                truncate(&skill.body, MAX_TOOL_CHARS)
            )),
        }
    }

    fn find(&self, scope: &str, id: &str, workspace_id: Option<&str>) -> Option<Skill> {
        let scope = Scope::parse(scope).ok()?;
        match scope {
            Scope::User => self
                .user
                .lock()
                .iter()
                .find(|skill| skill.id == id)
                .cloned(),
            Scope::Claude => self
                .claude
                .lock()
                .iter()
                .find(|skill| skill.id == id)
                .cloned(),
            Scope::Project => {
                let mut issues = Vec::new();
                scan_project(workspace_id?, &mut issues)
                    .into_iter()
                    .find(|skill| skill.id == id)
            }
        }
    }

    fn enabled(&self, skill: &Skill) -> bool {
        match state_key(skill) {
            Some(key) => !self.state.lock().disabled.contains(&key),
            None => true,
        }
    }

    fn view(&self, skill: &Skill) -> SkillView {
        SkillView {
            id: skill.id.clone(),
            name: skill.name.clone(),
            description: skill.description.clone(),
            scope: skill.scope.as_str().into(),
            path: skill.root.display().to_string(),
            workspace_id: skill.workspace_id.clone(),
            enabled: self.enabled(skill),
            removable: skill.removable,
            bytes: skill.bytes,
        }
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

/// `skill.read` is offered whenever at least one skill is enabled. It takes
/// the skill id and an optional file inside that skill's directory.
pub fn definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": TOOL_NAME,
            "description": "读取已启用技能的 SKILL.md 全文，或技能目录里的参考文件。用户要求使用某个技能、或目录里的说明提到参考文件时调用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {
                        "type": "string",
                        "description": "技能 id，例如 code-review"
                    },
                    "path": {
                        "type": "string",
                        "description": "可选：技能目录内的相对路径，包括 .skills/ 下的子技能；省略时返回 SKILL.md"
                    }
                },
                "required": ["name"]
            }
        }
    })
}

/// The compact catalog injected into the system prompt. Only names and
/// one-line descriptions; bodies stay behind `skill.read`.
pub fn guidance(skills: &[Skill], native: bool) -> String {
    let mut lines = vec!["可用技能（按需加载，正文不在提示里）：".to_string()];
    for skill in skills.iter().take(MAX_CATALOG) {
        lines.push(format!(
            "- {} — {}",
            skill.id,
            truncate(&skill.description, MAX_DESCRIPTION_CHARS)
        ));
    }
    if skills.len() > MAX_CATALOG {
        lines.push(format!(
            "（还有 {} 个技能未列出，可以用 skill.read 按名字读取）",
            skills.len() - MAX_CATALOG
        ));
    }
    if native {
        lines.push(
            "需要某个技能的完整说明或技能目录里的文件（包括 .skills/ 下的子技能）时，调用 skill.read。"
                .to_string(),
        );
    } else {
        lines.push(
            "需要某个技能的完整说明时，输出一个 ```tool 代码块：\n```tool\n{\"name\":\"skill.read\",\"arguments\":{\"name\":\"<技能 id>\"}}\n```"
                .to_string(),
        );
    }
    lines.join("\n")
}

/// The block injected when the user starts a message with `/skill-name`.
pub fn injection(skill: &Skill) -> String {
    format!(
        "用户调用了技能「{}」。以下是这次请求必须遵循的完整说明。\n\n{}\n\n（技能目录：{}。需要其中的参考文件时，用 skill.read 的 path 参数读取，不要猜文件内容。）",
        skill.name,
        truncate(&skill.body, MAX_INJECT_CHARS),
        skill.root.display()
    )
}

/// `/code-review 看看这个 diff` → Some("code-review").
pub fn parse_invocation(text: &str) -> Option<String> {
    let trimmed = text.trim_start();
    let rest = trimmed.strip_prefix('/')?;
    let token = rest.split(char::is_whitespace).next()?.trim();
    if token.is_empty() || token.contains('/') || token.contains('\\') {
        return None;
    }
    let token = token.to_lowercase();
    if token.chars().count() > 80 {
        return None;
    }
    Some(token)
}

/// Strip the `/skill-name` prefix before the text goes to the model. The
/// transcript keeps the original command for display.
pub fn strip_invocation(text: &str) -> String {
    let trimmed = text.trim_start();
    let Some(rest) = trimmed.strip_prefix('/') else {
        return text.to_string();
    };
    match rest.find(char::is_whitespace) {
        Some(index) => rest[index..].trim_start().to_string(),
        None => String::new(),
    }
}

fn state_key(skill: &Skill) -> Option<String> {
    match skill.scope {
        Scope::Project => skill
            .workspace_id
            .as_ref()
            .map(|workspace| format!("project:{workspace}:{}", skill.id)),
        Scope::User => Some(format!("user:{}", skill.id)),
        Scope::Claude => Some(format!("claude:{}", skill.id)),
    }
}

fn scan_root(
    root: &Path,
    scope: Scope,
    workspace_id: Option<String>,
    removable: bool,
    issues: &mut Vec<String>,
) -> Vec<Skill> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect();
    paths.sort();
    let mut skills = Vec::new();
    let mut seen = BTreeSet::new();
    for path in paths {
        if !has_entry(&path) {
            continue;
        }
        match parse_skill(&path, scope, workspace_id.clone(), removable) {
            Ok(skill) => {
                if seen.insert(skill.id.clone()) {
                    skills.push(skill);
                }
            }
            Err(error) => issues.push(format!("{}：{error}", path.display())),
        }
    }
    skills
}

fn scan_project(workspace: &str, issues: &mut Vec<String>) -> Vec<Skill> {
    let root = Path::new(workspace);
    let mut skills = Vec::new();
    let mut seen = BTreeSet::new();
    for candidate in [root.join(".flashcat/skills"), root.join(".claude/skills")] {
        for skill in scan_root(
            &candidate,
            Scope::Project,
            Some(workspace.to_string()),
            false,
            issues,
        ) {
            // `.flashcat/skills` wins over `.claude/skills` for the same id.
            if seen.insert(skill.id.clone()) {
                skills.push(skill);
            }
        }
    }
    skills
}

fn has_entry(path: &Path) -> bool {
    path.join(ENTRY).is_file() || path.join("skill.md").is_file()
}

fn parse_skill(
    root: &Path,
    scope: Scope,
    workspace_id: Option<String>,
    removable: bool,
) -> Result<Skill, String> {
    let entry = if root.join(ENTRY).is_file() {
        root.join(ENTRY)
    } else {
        root.join("skill.md")
    };
    let metadata = std::fs::metadata(&entry).map_err(|error| error.to_string())?;
    if metadata.len() > MAX_SKILL_BYTES {
        return Err(format!("SKILL.md 超过 {} KB", MAX_SKILL_BYTES / 1024));
    }
    let text = std::fs::read_to_string(&entry).map_err(|error| error.to_string())?;
    let (frontmatter, body) = split_frontmatter(&text);
    let meta = parse_frontmatter(frontmatter);
    let fallback_name = root
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "skill".into());
    let name = meta
        .name
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or(fallback_name);
    let mut id = slug(&name);
    if id.is_empty() {
        id = slug(
            &root
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| "skill".into()),
        );
    }
    if id.is_empty() {
        return Err("技能名无法生成 id".into());
    }
    let description = meta
        .description
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| first_paragraph(body));
    Ok(Skill {
        id,
        name,
        description,
        scope,
        root: root.to_path_buf(),
        workspace_id,
        removable,
        bytes: metadata.len(),
        body: body.trim().to_string(),
        nested_roots: nested_skill_roots(root),
    })
}

/// Meta-skill routers keep their entries under `.skills/` (or `skills/`) as
/// symlinks into a shared library. Only directories with their own SKILL.md
/// become readable resource roots, so a stray symlink (`passwd -> /etc`) stays
/// outside the fence.
fn nested_skill_roots(root: &Path) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for base in [root.join(".skills"), root.join("skills")] {
        let Ok(entries) = std::fs::read_dir(&base) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        paths.sort();
        for path in paths {
            if !has_entry(&path) {
                continue;
            }
            if let Ok(canonical) = path.canonicalize() {
                if !roots.contains(&canonical) {
                    roots.push(canonical);
                }
            }
        }
    }
    roots
}

#[derive(Debug, Default)]
struct Frontmatter {
    name: Option<String>,
    description: Option<String>,
}

/// Line-based YAML subset: `key: value` plus `|` / `>` block scalars. Skill
/// frontmatter only needs the two fields the catalog uses; everything else is
/// ignored, including nested maps, so no YAML dependency is pulled in.
fn parse_frontmatter(text: Option<&str>) -> Frontmatter {
    let Some(text) = text else {
        return Frontmatter::default();
    };
    let mut fields: BTreeMap<String, String> = BTreeMap::new();
    let mut current: Option<(String, BlockStyle)> = None;
    let mut buffer: Vec<String> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim_end();
        if let Some((key, style)) = current.clone() {
            let indented = line.starts_with(' ') || line.starts_with('\t');
            if indented || line.trim().is_empty() {
                let content = line.trim();
                buffer.push(match style {
                    BlockStyle::Folded if content.is_empty() => String::new(),
                    _ => content.to_string(),
                });
                continue;
            }
            finish_block(&mut fields, &key, style, &mut buffer);
            current = None;
        }
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim().to_string();
        if key.is_empty() || key.starts_with('#') {
            continue;
        }
        let value = value.trim();
        if value == "|" || value == "|-" || value == ">" || value == ">-" {
            current = Some((
                key,
                if value.starts_with('>') {
                    BlockStyle::Folded
                } else {
                    BlockStyle::Literal
                },
            ));
            buffer.clear();
            continue;
        }
        if value.is_empty() {
            continue;
        }
        fields.insert(key, unquote(value));
    }
    if let Some((key, style)) = current {
        finish_block(&mut fields, &key, style, &mut buffer);
    }
    Frontmatter {
        name: fields.get("name").cloned(),
        description: fields.get("description").cloned(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BlockStyle {
    Literal,
    Folded,
}

fn finish_block(
    fields: &mut BTreeMap<String, String>,
    key: &str,
    style: BlockStyle,
    buffer: &mut Vec<String>,
) {
    let text = match style {
        BlockStyle::Folded => buffer
            .iter()
            .map(|line| line.as_str())
            .collect::<Vec<_>>()
            .join(" ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        BlockStyle::Literal => buffer.join("\n").trim().to_string(),
    };
    if !text.is_empty() {
        fields.insert(key.to_string(), text);
    }
    buffer.clear();
}

fn unquote(value: &str) -> String {
    let value = value.trim();
    if value.len() >= 2 {
        let first = value.as_bytes()[0];
        let last = value.as_bytes()[value.len() - 1];
        if (first == b'"' && last == b'"') || (first == b'\'' && last == b'\'') {
            return value[1..value.len() - 1]
                .replace("\\\"", "\"")
                .replace("\\n", " ");
        }
    }
    value.to_string()
}

/// Returns `(frontmatter, body)` when the file starts with a `---` fence.
fn split_frontmatter(text: &str) -> (Option<&str>, &str) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(first_newline) = text.find('\n') else {
        return (None, text);
    };
    if text[..first_newline].trim_end() != "---" {
        return (None, text);
    }
    let front_start = first_newline + 1;
    let mut cursor = front_start;
    while cursor < text.len() {
        let end = text[cursor..]
            .find('\n')
            .map(|index| cursor + index)
            .unwrap_or(text.len());
        if text[cursor..end].trim_end() == "---" {
            let body_start = if end < text.len() { end + 1 } else { end };
            return (Some(&text[front_start..cursor]), &text[body_start..]);
        }
        if end >= text.len() {
            break;
        }
        cursor = end + 1;
    }
    (None, text)
}

fn first_paragraph(body: &str) -> String {
    let mut paragraph = Vec::new();
    let mut started = false;
    for line in body.lines() {
        let line = line.trim();
        if line.is_empty() {
            if started {
                break;
            }
            continue;
        }
        if line.starts_with('#') {
            if started {
                break;
            }
            continue;
        }
        started = true;
        paragraph.push(line);
    }
    let text = paragraph.join(" ");
    if text.is_empty() {
        "没有描述".into()
    } else {
        truncate(&text, MAX_DESCRIPTION_CHARS)
    }
}

fn resources(skill: &Skill) -> Vec<SkillResource> {
    let Ok(entries) = std::fs::read_dir(&skill.root) else {
        return Vec::new();
    };
    let mut rows: Vec<SkillResource> = entries
        .flatten()
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            name != "skill.md"
        })
        .map(|entry| {
            let path = entry.path();
            let metadata = entry.metadata().ok();
            SkillResource {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.display().to_string(),
                is_directory: metadata
                    .as_ref()
                    .map(|value| value.is_dir())
                    .unwrap_or(false),
                size: metadata.map(|value| value.len()).unwrap_or(0),
            }
        })
        .collect();
    rows.sort_by(|left, right| {
        right
            .is_directory
            .cmp(&left.is_directory)
            .then_with(|| left.name.cmp(&right.name))
    });
    rows
}

fn read_resource(skill: &Skill, relative: &str) -> Result<String, String> {
    let root = skill
        .root
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let candidate = root.join(relative);
    let path = candidate
        .canonicalize()
        .map_err(|_| format!("技能目录里没有 {relative}"))?;
    let allowed = path.starts_with(&root)
        || skill
            .nested_roots
            .iter()
            .any(|nested| path.starts_with(nested));
    if !allowed {
        return Err("路径越出了技能目录".into());
    }
    if path.is_dir() {
        let mut names: Vec<String> = std::fs::read_dir(&path)
            .map_err(|error| error.to_string())?
            .flatten()
            .map(|entry| {
                let suffix = if entry.path().is_dir() { "/" } else { "" };
                format!("{}{}", entry.file_name().to_string_lossy(), suffix)
            })
            .collect();
        names.sort();
        return Ok(format!("{relative} 是目录，包含：\n{}", names.join("\n")));
    }
    let metadata = std::fs::metadata(&path).map_err(|error| error.to_string())?;
    if metadata.len() > MAX_RESOURCE_BYTES {
        return Err(format!("文件超过 {} KB", MAX_RESOURCE_BYTES / 1024));
    }
    let bytes = std::fs::read(&path).map_err(|error| error.to_string())?;
    if bytes.iter().take(4096).any(|byte| *byte == 0) {
        return Err("这是二进制文件".into());
    }
    let text = String::from_utf8_lossy(&bytes).to_string();
    Ok(truncate(&text, MAX_TOOL_CHARS))
}

fn copy_dir(source: &Path, target: &Path) -> Result<(), String> {
    let mut total = 0u64;
    copy_dir_inner(source, target, &mut total)
}

fn copy_dir_inner(source: &Path, target: &Path, total: &mut u64) -> Result<(), String> {
    std::fs::create_dir_all(target).map_err(|error| error.to_string())?;
    for entry in std::fs::read_dir(source).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let from = entry.path();
        let to = target.join(entry.file_name());
        let metadata = std::fs::symlink_metadata(&from).map_err(|error| error.to_string())?;
        // A symlink can point back at a parent directory (endless recursion)
        // or outside the skill; imports copy plain files only.
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            copy_dir_inner(&from, &to, total)?;
        } else if metadata.is_file() {
            *total = total.saturating_add(metadata.len());
            if *total > 64 * 1024 * 1024 {
                return Err("技能目录超过 64 MB，导入已取消".into());
            }
            std::fs::copy(&from, &to).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn safe_name(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.starts_with('.')
        || value.contains('/')
        || value.contains('\\')
        || value.contains("..")
    {
        return Err("无效的技能目录名".into());
    }
    Ok(value)
}

fn slug(text: &str) -> String {
    let mut out = String::new();
    let mut pending_dash = false;
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            if pending_dash && !out.is_empty() {
                out.push('-');
            }
            pending_dash = false;
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
        } else if ch.is_whitespace() || matches!(ch, '-' | '_' | '.' | '/' | ':') {
            pending_dash = true;
        }
        if out.chars().count() >= 64 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        text.to_string()
    } else {
        let mut result: String = text.chars().take(limit).collect();
        result.push_str("…（已截断）");
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        std::env::temp_dir().join(format!("flashcat-skills-{}", uuid::Uuid::new_v4()))
    }

    fn write_skill(root: &Path, dir: &str, text: &str) {
        let path = root.join(dir);
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(path.join(ENTRY), text).unwrap();
    }

    fn skill_root(root: &Path) -> PathBuf {
        root.join("support/skills")
    }

    fn registry(root: &Path) -> SkillRegistry {
        let paths = Paths {
            home: root.to_path_buf(),
            support: root.join("support"),
            logs: root.join("logs"),
        };
        std::fs::create_dir_all(paths.skills_dir()).unwrap();
        SkillRegistry::load(&paths)
    }

    #[test]
    fn frontmatter_supplies_name_and_description() {
        let root = temp_root();
        write_skill(
            &skill_root(&root),
            "review",
            "---\nname: Code Review\ndescription: >-\n  审查 diff，\n  报告问题。\n---\n# Steps\n",
        );
        let store = registry(&root);
        let skills = store.resolve(None);
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].id, "code-review");
        assert_eq!(skills[0].description, "审查 diff， 报告问题。");
        assert!(skills[0].body.contains("# Steps"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn missing_frontmatter_falls_back_to_directory_and_first_paragraph() {
        let root = temp_root();
        write_skill(
            &skill_root(&root),
            "pdf-tools",
            "# PDF\n\n处理 PDF 文件。\n\n更多说明。\n",
        );
        let store = registry(&root);
        let skills = store.resolve(None);
        assert_eq!(skills[0].id, "pdf-tools");
        assert_eq!(skills[0].description, "处理 PDF 文件。");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn project_skills_override_user_skills_and_disabled_ones_disappear() {
        let root = temp_root();
        write_skill(
            &skill_root(&root),
            "review",
            "---\nname: review\ndescription: user\n---\nuser body\n",
        );
        let store = registry(&root);
        let workspace = root.join("work");
        std::fs::create_dir_all(workspace.join(".flashcat/skills/review")).unwrap();
        std::fs::write(
            workspace.join(".flashcat/skills/review/SKILL.md"),
            "---\nname: review\ndescription: project\n---\nproject body\n",
        )
        .unwrap();
        let workspace_id = workspace.display().to_string();
        let skills = store.resolve(Some(&workspace_id));
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].description, "project");
        assert_eq!(skills[0].scope, Scope::Project);

        store
            .set_enabled("project", "review", Some(&workspace_id), false)
            .unwrap();
        assert!(store.resolve(Some(&workspace_id)).is_empty());
        assert_eq!(store.resolve(None).len(), 1);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn skill_resources_cannot_escape_the_skill_directory() {
        let root = temp_root();
        write_skill(
            &skill_root(&root),
            "helper",
            "---\nname: helper\ndescription: test\n---\nbody\n",
        );
        std::fs::write(skill_root(&root).join("helper/reference.md"), "参考内容").unwrap();
        std::fs::write(skill_root(&root).join("secret.txt"), "outside").unwrap();
        let store = registry(&root);
        let skill = store.resolve(None).remove(0);
        assert!(read_resource(&skill, "reference.md")
            .unwrap()
            .contains("参考内容"));
        assert!(read_resource(&skill, "../secret.txt").is_err());
        assert!(read_resource(&skill, "missing.md").is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn meta_skill_reads_nested_skill_symlinks_but_not_stray_ones() {
        let root = temp_root();
        let library = root.join("library/agent-browser");
        std::fs::create_dir_all(&library).unwrap();
        std::fs::write(
            library.join(ENTRY),
            "---\nname: agent-browser\ndescription: nested\n---\nnested body\n",
        )
        .unwrap();
        let outside = root.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "outside").unwrap();

        let router = skill_root(&root).join("router");
        std::fs::create_dir_all(router.join(".skills")).unwrap();
        std::fs::write(
            router.join(ENTRY),
            "---\nname: router\ndescription: meta\n---\nread .skills/agent-browser/SKILL.md\n",
        )
        .unwrap();
        std::os::unix::fs::symlink(&library, router.join(".skills/agent-browser")).unwrap();
        std::os::unix::fs::symlink(&outside, router.join(".skills/escape")).unwrap();

        let store = registry(&root);
        let skill = store
            .resolve(None)
            .into_iter()
            .find(|skill| skill.id == "router")
            .unwrap();
        assert!(read_resource(&skill, ".skills/agent-browser/SKILL.md")
            .unwrap()
            .contains("nested body"));
        // The router lists the child by name; loading it by name should work
        // without adding every child to the catalog.
        assert!(store
            .read_tool(None, &json!({"name": "agent-browser"}))
            .unwrap()
            .contains("nested body"));
        // No SKILL.md in the target, so it is not a nested skill and stays out.
        assert!(read_resource(&skill, ".skills/escape/secret.txt").is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn unknown_skill_name_points_at_available_ids_and_path() {
        let root = temp_root();
        write_skill(
            &skill_root(&root),
            "review",
            "---\nname: review\ndescription: 审查代码\n---\nbody\n",
        );
        let store = registry(&root);
        let error = store
            .read_tool(None, &json!({"name": "agent-browser"}))
            .unwrap_err();
        assert!(error.contains("review"));
        assert!(error.contains("path"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn slash_invocation_is_parsed_and_stripped() {
        assert_eq!(
            parse_invocation("/code-review 看看这个 diff"),
            Some("code-review".into())
        );
        assert_eq!(parse_invocation("/Code-Review"), Some("code-review".into()));
        assert_eq!(parse_invocation("//absolute/path"), None);
        assert_eq!(parse_invocation("/"), None);
        assert_eq!(
            strip_invocation("/code-review 看看这个 diff"),
            "看看这个 diff"
        );
        assert_eq!(strip_invocation("/code-review"), "");
        assert_eq!(strip_invocation("普通消息"), "普通消息");
    }

    #[test]
    fn guidance_lists_names_and_teaches_the_text_protocol() {
        let root = temp_root();
        write_skill(
            &skill_root(&root),
            "review",
            "---\nname: review\ndescription: 审查代码\n---\nbody\n",
        );
        let store = registry(&root);
        let skills = store.resolve(None);
        let native = guidance(&skills, true);
        assert!(native.contains("- review — 审查代码"));
        assert!(native.contains("调用 skill.read"));
        let text = guidance(&skills, false);
        assert!(text.contains("```tool"));
        assert!(text.contains("\"name\":\"skill.read\""));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn create_and_remove_round_trip_through_the_support_directory() {
        let root = temp_root();
        let store = registry(&root);
        let created = store.create("我的技能", "做一件小事").unwrap();
        assert_eq!(created.id, "我的技能");
        assert!(store
            .resolve(None)
            .iter()
            .any(|skill| skill.id == created.id));
        store.remove("user", &created.id, None).unwrap();
        assert!(store.resolve(None).is_empty());
        assert_eq!(store.removed(), vec![created.id.clone()]);
        store.restore(&created.id).unwrap();
        assert!(store
            .resolve(None)
            .iter()
            .any(|skill| skill.id == created.id));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn frontmatter_split_ignores_horizontal_rules_in_the_body() {
        let text = "---\nname: a\ndescription: b\n---\n# body\n\n---\n\nmore\n";
        let (front, body) = split_frontmatter(text);
        assert_eq!(front, Some("name: a\ndescription: b\n"));
        assert!(body.contains("---"));
        assert!(body.contains("more"));
    }

    #[test]
    fn seed_builtins_installs_once_and_respects_user_edits_and_removal() {
        let root = temp_root();
        let store = registry(&root);
        assert!(store.resolve(None).is_empty());

        store.seed_builtins();
        let seeded = store.resolve(None);
        assert!(seeded.iter().any(|skill| skill.id == "persona-craft"));
        assert!(seeded.iter().any(|skill| skill.id == "voice-craft"));

        // User edits to the seeded skill must survive subsequent seed calls.
        let skill_md = skill_root(&root).join("persona-craft/SKILL.md");
        std::fs::write(
            &skill_md,
            "---\nname: persona-craft\ndescription: custom\n---\ncustom body\n",
        )
        .unwrap();
        store.rescan();
        store.seed_builtins();
        assert_eq!(
            store
                .resolve(None)
                .into_iter()
                .find(|s| s.id == "persona-craft")
                .unwrap()
                .description,
            "custom"
        );

        // Removing the skill moves it to removed_root; seeding must not force-reinstall it.
        store.remove("user", "persona-craft", None).unwrap();
        assert!(!store
            .resolve(None)
            .iter()
            .any(|skill| skill.id == "persona-craft"));
        store.seed_builtins();
        assert!(!store
            .resolve(None)
            .iter()
            .any(|skill| skill.id == "persona-craft"));

        let _ = std::fs::remove_dir_all(root);
    }
}
