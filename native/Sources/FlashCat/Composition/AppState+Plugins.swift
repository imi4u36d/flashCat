// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

/// 插件侧栏对会话元数据的动作。放在扩展里，不占 `AppState.swift` 的
/// 900 行预算，也不把项目树的分组逻辑搬回装配根。
extension AppState {
    /// 把一条会话移动到某个工作目录；传 nil 表示移回「普通对话」。
    /// 只改元数据，正文与当前对话都不动。
    func moveThread(_ threadID: String, to workspaceID: String?) {
        runner.setWorkspace(workspaceID, for: threadID)
    }
}
