// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// 插件偏好的宿主侧持久化。Workspace 数据在 `workspaces.json`，这里只存
/// 「启用/停用、排序」这类能随时改回去的旋钮；停用不会清掉工作目录归属。
package final class PluginSettings {
    private let defaults: UserDefaults

    package init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    // MARK: - 通用启停

    /// 插件安装后默认启用：没有存过值时返回 true；被用户关掉才算停用。
    package func isEnabled(_ id: String) -> Bool {
        switch id {
        case PluginIdentity.workspaceOrganizer:
            return workspaceOrganizerEnabled
        case PluginIdentity.toolbox:
            return toolboxEnabled
        default:
            let key = Self.enabledKey(id)
            guard defaults.object(forKey: key) != nil else { return true }
            return defaults.bool(forKey: key)
        }
    }

    package func setEnabled(_ enabled: Bool, id: String) {
        switch id {
        case PluginIdentity.workspaceOrganizer:
            workspaceOrganizerEnabled = enabled
        case PluginIdentity.toolbox:
            toolboxEnabled = enabled
        default:
            defaults.set(enabled, forKey: Self.enabledKey(id))
        }
    }

    private static func enabledKey(_ id: String) -> String {
        "plugins.\(id).enabled"
    }

    // MARK: - 内置插件的既有键

    package var workspaceOrganizerEnabled: Bool {
        get {
            guard defaults.object(forKey: Keys.enabled) != nil else { return true }
            return defaults.bool(forKey: Keys.enabled)
        }
        set { defaults.set(newValue, forKey: Keys.enabled) }
    }

    /// true = 按名称；false = 按最近活动。默认按最近活动，先把有任务的
    /// 项目浮上来，空项目按名称排在后面。
    package var sortByName: Bool {
        get { defaults.bool(forKey: Keys.sortByName) }
        set { defaults.set(newValue, forKey: Keys.sortByName) }
    }

    package var toolboxEnabled: Bool {
        get {
            guard defaults.object(forKey: Keys.toolboxEnabled) != nil else { return true }
            return defaults.bool(forKey: Keys.toolboxEnabled)
        }
        set { defaults.set(newValue, forKey: Keys.toolboxEnabled) }
    }

    /// v1 让用户选过工作区根目录。v2 不再有根目录，但迁移需要知道它：
    /// 读一次后立即删掉旧键，避免以后被误当成有效设置。
    package func consumeLegacyRootPath() -> String? {
        let path = defaults.string(forKey: Keys.root)
        defaults.removeObject(forKey: Keys.root)
        guard let path, !path.isEmpty else { return nil }
        return path
    }

    private enum Keys {
        static let enabled = "plugins.workspaceOrganizer.enabled"
        static let root = "plugins.workspaceOrganizer.root"
        static let sortByName = "plugins.workspaceOrganizer.sortByName"
        static let toolboxEnabled = "plugins.toolbox.enabled"
    }
}
