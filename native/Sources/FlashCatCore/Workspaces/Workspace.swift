// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// 一个用户打开的工作目录。侧栏里的「项目」就是它，Agent 也只在这里工作。
///
/// 路径同时是稳定 id：从侧栏移除再重新打开同一个目录，已有会话的归属会
/// 恢复；改文件夹名会改 id（任务随之落回「普通对话」）。名称只用于显示，
/// 排序索引只用于没有最近活动时的兜底顺序。
package struct Workspace: Identifiable, Codable, Hashable, Sendable {
    package let path: String
    package var name: String
    package var sortIndex: Int
    package var createdAt: Date
    /// 置顶时间；nil 表示未置顶。项目行悬浮菜单用它把工作目录排到前面。
    package var pinnedAt: Date?

    package var id: String { path }
    package var pinned: Bool { pinnedAt != nil }

    package init(
        path: String, name: String, sortIndex: Int, createdAt: Date = Date(),
        pinnedAt: Date? = nil
    ) {
        self.path = path
        self.name = name
        self.sortIndex = sortIndex
        self.createdAt = createdAt
        self.pinnedAt = pinnedAt
    }
}
