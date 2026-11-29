// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// 侧栏插件交给 Host 的只读快照。插件不画视图、不碰 UI 状态；它只决定
/// 项目与任务的层级、顺序和过滤结果，行高 / 字体 / 菜单仍由原生视图负责。
package struct SidebarSnapshot: Sendable {
    package let title: String
    package let projects: [SidebarProject]
    /// 全部会话数（不受搜索 / 过滤影响），用于标题右侧的计数。
    package let totalTasks: Int
    /// 有搜索词或筛选时，视图应忽略折叠与「显示更多」，直接铺完所有命中。
    package let isFiltered: Bool

    package init(
        title: String, projects: [SidebarProject], totalTasks: Int, isFiltered: Bool
    ) {
        self.title = title
        self.projects = projects
        self.totalTasks = totalTasks
        self.isFiltered = isFiltered
    }
}

package struct SidebarProject: Identifiable, Sendable {
    package let id: String
    package let name: String
    /// 工作目录路径；「普通对话」这个 APP 对话根没有路径。
    package let path: String?
    /// true 表示 APP 托管的普通对话组，不是用户打开的工作目录。
    package let isGeneral: Bool
    package let isPinned: Bool
    package let tasks: [SidebarTask]

    package init(
        id: String, name: String, path: String?, isGeneral: Bool,
        isPinned: Bool = false, tasks: [SidebarTask]
    ) {
        self.id = id
        self.name = name
        self.path = path
        self.isGeneral = isGeneral
        self.isPinned = isPinned
        self.tasks = tasks
    }
}

package struct SidebarTask: Identifiable, Sendable {
    package let id: String
    package let title: String
    package let updatedAt: Date
    package let isPinned: Bool
    package let isDraft: Bool

    package init(
        id: String, title: String, updatedAt: Date, isPinned: Bool, isDraft: Bool
    ) {
        self.id = id
        self.title = title
        self.updatedAt = updatedAt
        self.isPinned = isPinned
        self.isDraft = isDraft
    }
}

package enum SidebarFilter: String, CaseIterable, Identifiable, Sendable {
    case all
    case pinned
    case current
    case general

    package var id: String { rawValue }

    package var title: String {
        switch self {
        case .all: return "全部任务"
        case .pinned: return "只看置顶"
        case .current: return "当前项目"
        case .general: return "普通对话"
        }
    }
}

package struct SidebarQuery: Sendable {
    package var search: String
    package var filter: SidebarFilter
    package var currentWorkspaceID: String?
    package var sortByName: Bool

    package init(
        search: String = "", filter: SidebarFilter = .all,
        currentWorkspaceID: String? = nil, sortByName: Bool = false
    ) {
        self.search = search
        self.filter = filter
        self.currentWorkspaceID = currentWorkspaceID
        self.sortByName = sortByName
    }
}

package protocol SidebarProvider {
    func snapshot(
        threads: [ChatThread], workspaces: [Workspace], query: SidebarQuery
    ) -> SidebarSnapshot
}

/// 「优化工作区目录结构」provider。纯函数，不读盘、不持有状态：
/// 项目来自用户打开过的工作目录，任务来自 ChatStore，过滤只做投影。
///
/// 标题与「普通对话」这两个展示名来自插件清单；分组算法由 Host 实现，
/// 所以插件包被删掉时侧栏能直接回退到时间分组。
///
/// 「普通对话」不是回收站：它代表 APP 托管的对话根，收纳没有工作目录或
/// 工作目录已从侧栏移除的任务。它永远排在真实项目后面，除非没有项目。
package struct WorkspaceOrganizer: SidebarProvider {
    package static let generalID = PluginSidebarManifest().generalGroupID
    package static let generalName = PluginSidebarManifest().generalGroupTitle

    private let presentation: PluginSidebarManifest

    package init(presentation: PluginSidebarManifest = PluginSidebarManifest()) {
        self.presentation = presentation
    }

    /// 「普通对话」在英文界面显示为 General；默认名与英文别名都能命中。
    private var generalSearchNames: [String] {
        Array(Set([presentation.generalGroupTitle, "普通对话", "General"]))
    }

    package func snapshot(
        threads: [ChatThread], workspaces: [Workspace], query: SidebarQuery
    ) -> SidebarSnapshot {
        let needle = query.search.trimmingCharacters(in: .whitespacesAndNewlines)
        let filtered = !needle.isEmpty || query.filter != .all
        let matchedIDs: Set<String>? =
            needle.isEmpty
            ? nil
            : Set(ChatThreadSections.matching(threads, query: needle).map(\.id))
        let workspacePaths = Set(workspaces.map(\.path))

        var projects: [SidebarProject] = []
        for workspace in workspaces {
            let all = threads.filter { $0.workspaceID == workspace.path }
            let nameMatches =
                !needle.isEmpty
                && workspace.name.localizedCaseInsensitiveContains(needle)
            let candidates =
                matchedIDs.map { ids in
                    nameMatches ? all : all.filter { ids.contains($0.id) }
                } ?? all
            let visible = apply(
                query.filter, to: candidates, workspacePath: workspace.path,
                isGeneral: false, currentWorkspaceID: query.currentWorkspaceID)
            let tasks = sortedTasks(visible)
            if !tasks.isEmpty || !filtered || nameMatches {
                projects.append(
                    SidebarProject(
                        id: workspace.path, name: workspace.name, path: workspace.path,
                        isGeneral: false, isPinned: workspace.pinned, tasks: map(tasks)))
            }
        }

        sortProjects(&projects, byName: query.sortByName)

        // 没有工作目录、或工作目录已从侧栏移除的任务，都归 APP 对话根。
        // 它们的 workspaceID 不删：重新打开那个目录时，任务会回到项目下。
        let general = threads.filter { thread in
            guard let workspaceID = thread.workspaceID else { return true }
            return !workspacePaths.contains(workspaceID)
        }
        let generalNameMatches =
            !needle.isEmpty
            && generalSearchNames.contains {
                $0.localizedCaseInsensitiveContains(needle)
            }
        let generalCandidates =
            matchedIDs.map { ids in
                generalNameMatches ? general : general.filter { ids.contains($0.id) }
            } ?? general
        let visibleGeneral = apply(
            query.filter, to: generalCandidates, workspacePath: nil,
            isGeneral: true, currentWorkspaceID: query.currentWorkspaceID)
        let generalTasks = sortedTasks(visibleGeneral)
        if !generalTasks.isEmpty || generalNameMatches {
            projects.append(
                SidebarProject(
                    id: presentation.generalGroupID, name: presentation.generalGroupTitle, path: nil,
                    isGeneral: true, tasks: map(generalTasks)))
        }

        return SidebarSnapshot(
            title: presentation.title, projects: projects, totalTasks: threads.count,
            isFiltered: filtered)
    }

    private func apply(
        _ filter: SidebarFilter, to threads: [ChatThread], workspacePath: String?,
        isGeneral: Bool, currentWorkspaceID: String?
    ) -> [ChatThread] {
        switch filter {
        case .all:
            return threads
        case .pinned:
            return threads.filter(\.pinned)
        case .current:
            if isGeneral { return currentWorkspaceID == nil ? threads : [] }
            return workspacePath == currentWorkspaceID ? threads : []
        case .general:
            return isGeneral ? threads : []
        }
    }

    private func sortedTasks(_ threads: [ChatThread]) -> [ChatThread] {
        threads.sorted { lhs, rhs in
            switch (lhs.pinnedAt, rhs.pinnedAt) {
            case (let left?, let right?):
                if left != right { return left > right }
            case (_?, nil):
                return true
            case (nil, _?):
                return false
            case (nil, nil):
                break
            }
            if lhs.updatedAt != rhs.updatedAt { return lhs.updatedAt > rhs.updatedAt }
            return lhs.title.localizedStandardCompare(rhs.title) == .orderedAscending
        }
    }

    private func map(_ threads: [ChatThread]) -> [SidebarTask] {
        threads.map { thread in
            SidebarTask(
                id: thread.id,
                title: thread.title.isEmpty ? "新对话" : thread.title,
                updatedAt: thread.updatedAt,
                isPinned: thread.pinned,
                isDraft: thread.title.isEmpty)
        }
    }

    private func sortProjects(_ projects: inout [SidebarProject], byName: Bool) {
        projects.sort { lhs, rhs in
            if lhs.isPinned != rhs.isPinned { return lhs.isPinned }
            if byName {
                return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
            }
            let leftLatest = lhs.tasks.map(\.updatedAt).max()
            let rightLatest = rhs.tasks.map(\.updatedAt).max()
            switch (leftLatest, rightLatest) {
            case (let left?, let right?):
                if left != right { return left > right }
            case (_?, nil):
                return true
            case (nil, _?):
                return false
            case (nil, nil):
                break
            }
            return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
        }
    }
}
