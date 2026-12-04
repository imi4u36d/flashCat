// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::path::PathBuf;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::logs::now_seconds;
use crate::paths::Paths;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Workspace {
    pub path: String,
    pub name: String,
    pub sort_index: u32,
    pub pinned_at: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Snapshot {
    version: Option<u32>,
    root_path: Option<String>,
    workspaces: Option<Vec<Workspace>>,
}

pub struct WorkspaceStore {
    path: PathBuf,
    workspaces: Mutex<Vec<Workspace>>,
}

impl WorkspaceStore {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.workspaces_file();
        let snapshot = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Snapshot>(&text).ok())
            .unwrap_or_default();
        let mut workspaces = snapshot.workspaces.unwrap_or_default();
        if snapshot.version.unwrap_or(1) < 2 {
            if let Some(root) = snapshot
                .root_path
                .filter(|root| std::path::Path::new(root).is_dir())
            {
                workspaces = vec![Workspace {
                    path: root.clone(),
                    name: std::path::Path::new(&root)
                        .file_name()
                        .map(|value| value.to_string_lossy().to_string())
                        .unwrap_or_else(|| root.clone()),
                    sort_index: 0,
                    pinned_at: None,
                }];
            }
        }
        workspaces.retain(|workspace| std::path::Path::new(&workspace.path).is_dir());
        workspaces.sort_by_key(|workspace| workspace.sort_index);
        for (index, workspace) in workspaces.iter_mut().enumerate() {
            workspace.sort_index = index as u32;
        }
        Self {
            path,
            workspaces: Mutex::new(workspaces),
        }
    }

    /// Resolve a relative path inside a working directory. Absolute paths,
    /// `..` components and symlinks that escape the root are rejected before
    /// the file system is touched.
    pub fn fenced(&self, id: &str, relative: &str) -> Result<PathBuf, String> {
        let workspace = self
            .workspaces
            .lock()
            .iter()
            .find(|workspace| workspace.path == id)
            .cloned()
            .ok_or_else(|| "工作目录已不在列表里".to_string())?;
        let root = std::path::Path::new(&workspace.path)
            .canonicalize()
            .map_err(|error| error.to_string())?;
        let candidate = std::path::Path::new(relative);
        if candidate.is_absolute()
            || candidate
                .components()
                .any(|component| matches!(component, std::path::Component::ParentDir))
        {
            return Err("只接受工作目录内的相对路径".into());
        }
        let mut resolved = root.clone();
        for component in candidate.components() {
            let std::path::Component::Normal(part) = component else {
                continue;
            };
            resolved.push(part);
            if let Ok(metadata) = std::fs::symlink_metadata(&resolved) {
                if metadata.file_type().is_symlink() {
                    let target = resolved.canonicalize().map_err(|error| error.to_string())?;
                    if !crate::paths::contains(&target, &root) {
                        return Err("符号链接指向工作目录之外".into());
                    }
                    resolved = target;
                }
            }
        }
        let normalized = normalize(&resolved);
        if !crate::paths::contains(&normalized, &root) {
            return Err("路径越出了工作目录".into());
        }
        Ok(normalized)
    }

    pub fn list(&self) -> Vec<Workspace> {
        self.workspaces.lock().clone()
    }

    pub fn contains(&self, id: &str) -> bool {
        self.workspaces
            .lock()
            .iter()
            .any(|workspace| workspace.path == id)
    }

    pub fn add(&self, path: &str) -> Result<Workspace, String> {
        let path = std::path::Path::new(path)
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if !path.is_dir() {
            return Err("工作目录不存在".into());
        }
        let display = path.display().to_string();
        let mut workspaces = self.workspaces.lock();
        if let Some(existing) = workspaces
            .iter()
            .find(|workspace| workspace.path == display)
        {
            return Ok(existing.clone());
        }
        let workspace = Workspace {
            name: path
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| display.clone()),
            path: display,
            sort_index: workspaces.len() as u32,
            pinned_at: None,
        };
        workspaces.push(workspace.clone());
        drop(workspaces);
        self.save();
        Ok(workspace)
    }

    pub fn remove(&self, id: &str) {
        let mut workspaces = self.workspaces.lock();
        workspaces.retain(|workspace| workspace.path != id);
        for (index, workspace) in workspaces.iter_mut().enumerate() {
            workspace.sort_index = index as u32;
        }
        drop(workspaces);
        self.save();
    }

    pub fn set_pinned(&self, id: &str, pinned: bool) {
        let mut workspaces = self.workspaces.lock();
        if let Some(workspace) = workspaces.iter_mut().find(|workspace| workspace.path == id) {
            workspace.pinned_at = if pinned { Some(now_seconds()) } else { None };
        }
        drop(workspaces);
        self.save();
    }

    fn save(&self) {
        let snapshot = Snapshot {
            version: Some(2),
            root_path: None,
            workspaces: Some(self.workspaces.lock().clone()),
        };
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(text) = serde_json::to_string(&snapshot) {
            let _ = std::fs::write(&self.path, text);
        }
    }
}

fn normalize(path: &std::path::Path) -> PathBuf {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::ParentDir => {
                result.pop();
            }
            std::path::Component::CurDir => {}
            other => result.push(other.as_os_str()),
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fenced_paths_cannot_escape_or_follow_symlinks_out() {
        let root =
            std::env::temp_dir().join(format!("flashcat-workspace-{}", uuid::Uuid::new_v4()));
        let support = root.join("support");
        let work = root.join("work");
        std::fs::create_dir_all(&support).unwrap();
        std::fs::create_dir_all(work.join("sub")).unwrap();
        std::fs::write(work.join("sub/file.txt"), b"ok").unwrap();
        let outside = root.join("outside.txt");
        std::fs::write(&outside, b"secret").unwrap();
        std::os::unix::fs::symlink(&outside, work.join("escape.txt")).unwrap();
        let snapshot = serde_json::json!({
            "version": 2,
            "workspaces": [
                {"path": work.display().to_string(), "name": "work", "sortIndex": 0}
            ]
        });
        std::fs::write(
            support.join("workspaces.json"),
            serde_json::to_string(&snapshot).unwrap(),
        )
        .unwrap();
        let paths = Paths {
            home: root.clone(),
            support,
            logs: root.join("logs"),
        };
        let store = WorkspaceStore::load(&paths);
        let id = work.display().to_string();
        assert!(store.contains(&id));
        assert!(!store.contains("/nonexistent/workspace"));
        assert!(store.fenced(&id, "sub/file.txt").is_ok());
        assert!(store.fenced(&id, "../outside.txt").is_err());
        assert!(store.fenced(&id, "/etc/passwd").is_err());
        assert!(store.fenced(&id, "escape.txt").is_err());
        store.remove(&id);
        assert!(!store.contains(&id));
        let _ = std::fs::remove_dir_all(root);
    }
}
