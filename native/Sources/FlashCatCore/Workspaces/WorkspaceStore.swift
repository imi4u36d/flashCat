// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// 用户主动打开过的工作目录列表。
///
/// 这里不再有「工作区根目录」，也不扫描子目录：用户打开哪个文件夹，哪个
/// 文件夹就是项目与 Agent 的工作目录。旧版本按根目录扫出来的项目在迁移时
/// 丢弃，只保留根目录本身；任务正文不动，失去归属的任务会在侧栏落回
/// 「普通对话」。
package final class WorkspaceStore {
    private struct Snapshot: Codable {
        /// 旧文件没有版本号；新文件写 2。
        var version: Int?
        /// 旧文件里的扫描根目录；只用于迁移。
        var rootPath: String?
        var workspaces: [Workspace]?
    }

    private let fileURL: URL
    private let fileManager: FileManager

    package private(set) var workspaces: [Workspace] = []

    package init(
        fileURL: URL = URL(fileURLWithPath: Paths.workspacesFile),
        fileManager: FileManager = .default
    ) {
        self.fileURL = fileURL
        self.fileManager = fileManager
        load()
    }

    /// 打开一个工作目录。已经打开过时原样返回；路径不存在或不是目录时拒绝。
    @discardableResult
    package func addWorkingDirectory(atPath path: String) -> Workspace? {
        let url = URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: url.path, isDirectory: &isDirectory),
            isDirectory.boolValue
        else { return nil }
        if let existing = workspaces.first(where: { $0.path == url.path }) {
            return existing
        }
        let workspace = Workspace(
            path: url.path, name: url.lastPathComponent, sortIndex: workspaces.count)
        workspaces.append(workspace)
        save()
        return workspace
    }

    /// 置顶 / 取消置顶。只影响项目列表的排序，不碰任务。
    package func setPinned(_ pinned: Bool, id: String, at date: Date = Date()) {
        guard let index = workspaces.firstIndex(where: { $0.path == id }) else { return }
        workspaces[index].pinnedAt = pinned ? date : nil
        save()
    }

    /// 从侧栏移除项目，不删任务、不碰磁盘上的目录。任务失去归属后回到
    /// 「普通对话」；重新打开同一路径时，按路径保存的归属会恢复。
    package func removeProject(id: String) {
        let before = workspaces.count
        workspaces.removeAll { $0.path == id }
        guard workspaces.count != before else { return }
        for index in workspaces.indices {
            workspaces[index].sortIndex = index
        }
        save()
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
            let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data)
        else { return }

        if (snapshot.version ?? 1) >= 2 {
            workspaces = normalized(snapshot.workspaces ?? [])
            return
        }

        // v1：rootPath 是用户选的工作区根，workspaces 是扫出来的子项目。
        // v2 只把根目录本身当成一个工作目录，子项目不再自动进入列表。
        let legacyRoot = snapshot.rootPath.flatMap { existingDirectory($0) }
        if let legacyRoot {
            workspaces = [
                Workspace(
                    path: legacyRoot,
                    name: URL(fileURLWithPath: legacyRoot).lastPathComponent,
                    sortIndex: 0)
            ]
        } else {
            // 没有根目录的旧文件可能是手动加过项目，保留这些路径；它们至少
            // 是用户主动选择过的目录。仍按新格式重写，去掉 rootPath。
            workspaces = normalized(snapshot.workspaces ?? [])
        }
        save()
    }

    private func existingDirectory(_ path: String) -> String? {
        let url = URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: url.path, isDirectory: &isDirectory),
            isDirectory.boolValue
        else { return nil }
        return url.path
    }

    private func normalized(_ entries: [Workspace]) -> [Workspace] {
        var seen: Set<String> = []
        var result: [Workspace] = []
        for entry in entries.sorted(by: { $0.sortIndex < $1.sortIndex }) {
            let path = URL(fileURLWithPath: entry.path, isDirectory: true)
                .standardizedFileURL.path
            guard seen.insert(path).inserted else { continue }
            var workspace = entry
            workspace.sortIndex = result.count
            result.append(workspace)
        }
        return result
    }

    private func save() {
        let snapshot = Snapshot(version: 2, rootPath: nil, workspaces: workspaces)
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? fileManager.createDirectory(
            at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: fileURL, options: .atomic)
    }
}
