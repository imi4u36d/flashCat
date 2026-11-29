// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Combine
import FlashCatCore
import Foundation

/// 插件侧的视图状态：启用/停用、打开过的工作目录、当前项目与排序。
///
/// 它只持有插件自己的数据，不碰 AppState / ChatStore；侧栏把 threads 传进来，
/// 这里用 `WorkspaceOrganizer` 投影成 `SidebarSnapshot`。启用状态与展示名都来自
/// 启动时扫描到的插件包：停用、卸载或换实现都不影响 Host 的会话存储，回退时
/// 仍走原来的 `ChatThreadSections`。
///
/// 没有工作区根目录，也没有扫描：`workspaces` 就是用户主动打开过的目录。
final class WorkspaceCoordinator: ObservableObject {
    @Published private(set) var isEnabled: Bool
    @Published private(set) var workspaces: [Workspace]
    @Published private(set) var sortByName: Bool
    /// 当前项目。新任务默认落在这里；nil = 普通对话（APP 对话根）。
    @Published private(set) var activeWorkspaceID: String?

    private let host: PluginHost
    private let settings: PluginSettings
    private let store: WorkspaceStore
    private var hostChanges: AnyCancellable?

    init(
        host: PluginHost,
        settings: PluginSettings = PluginSettings(),
        store: WorkspaceStore? = nil
    ) {
        self.host = host
        self.settings = settings
        let store = store ?? WorkspaceStore()
        self.store = store

        // v1 的根目录设置只用来兜底迁移；读完就删，v2 不再保存它。
        // WorkspaceStore 自己也会把旧文件里的 rootPath 转成一个工作目录。
        let legacyRoot = settings.consumeLegacyRootPath()
        if store.workspaces.isEmpty, let legacyRoot {
            store.addWorkingDirectory(atPath: legacyRoot)
        }

        self.workspaces = store.workspaces
        self.isEnabled = host.activeSidebarPackage != nil
        self.sortByName = settings.sortByName
        self.activeWorkspaceID = nil
        // 插件中心启停、重新扫描都会推进 host.revision；这里跟着刷新开关，
        // 不把插件状态复制成第二份真相。能力由清单声明，不认具体插件 id。
        hostChanges = host.$revision.sink { [weak self] _ in
            guard let self else { return }
            let enabled = host.activeSidebarPackage != nil
            if self.isEnabled != enabled {
                self.isEnabled = enabled
            }
            self.objectWillChange.send()
        }
    }

    /// 启停时优先作用于当前接管侧栏的插件；全部停用时找第一个仍带
    /// sidebar 能力的包，避免把开关写到一个已卸载的 id 上。
    private var sidebarPackageID: String? {
        host.activeSidebarPackage?.id
            ?? host.packages.first { $0.manifest.capabilities.contains(.sidebar) }?.id
    }

    // MARK: - 开关与工作目录

    func setEnabled(_ enabled: Bool) {
        guard isEnabled != enabled, let id = sidebarPackageID else { return }
        host.setEnabled(enabled, id: id)
    }

    @discardableResult
    func addWorkingDirectory(atPath path: String) -> Bool {
        guard let workspace = store.addWorkingDirectory(atPath: path) else { return false }
        workspaces = store.workspaces
        activeWorkspaceID = workspace.path
        return true
    }

    func removeProject(_ id: String) {
        store.removeProject(id: id)
        workspaces = store.workspaces
        if activeWorkspaceID == id {
            activeWorkspaceID = nil
        }
    }

    func togglePin(_ id: String) {
        guard let workspace = workspaces.first(where: { $0.path == id }) else { return }
        store.setPinned(!workspace.pinned, id: id)
        workspaces = store.workspaces
    }

    // MARK: - 当前项目与排序

    func activate(_ workspaceID: String?) {
        if let workspaceID, !workspaces.contains(where: { $0.path == workspaceID }) {
            activeWorkspaceID = nil
            return
        }
        activeWorkspaceID = workspaceID
    }

    func toggleSort() {
        sortByName.toggle()
        settings.sortByName = sortByName
    }

    var activeWorkspaceName: String {
        guard let activeWorkspaceID,
            let workspace = workspaces.first(where: { $0.path == activeWorkspaceID })
        else {
            return L10n.t(host.sidebarPresentation?.generalGroupTitle ?? "普通对话")
        }
        return workspace.name
    }

    // MARK: - Snapshot

    func snapshot(threads: [ChatThread], search: String, filter: SidebarFilter) -> SidebarSnapshot {
        WorkspaceOrganizer(
            presentation: host.sidebarPresentation ?? PluginSidebarManifest()
        ).snapshot(
            threads: threads,
            workspaces: workspaces,
            query: SidebarQuery(
                search: search, filter: filter,
                currentWorkspaceID: activeWorkspaceID, sortByName: sortByName))
    }
}
