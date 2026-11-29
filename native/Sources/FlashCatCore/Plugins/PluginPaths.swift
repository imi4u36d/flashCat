// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatKit
import Foundation

/// 插件包的两个搜索位置：App 内置一份，用户目录可以增删一份。
///
/// `FLASHCAT_PLUGINS_DIR` 会整体替换搜索位置（冒号分隔），
/// `FLASHCAT_PLUGINS_DISABLE=1` 则不加载任何插件——两者都只用于部署验证。
package enum PluginPaths {
    package static var userPluginsDirectory: URL {
        URL(fileURLWithPath: FlashCatPaths.pluginsDirectory, isDirectory: true)
    }

    /// `Bundle.main.resourceURL` 在 App 里是 `Contents/Resources`；
    /// 在测试进程里指向测试 bundle，没有 `plugins/` 时扫描结果自然为空。
    package static var bundledPluginsDirectory: URL? {
        Bundle.main.resourceURL?.appendingPathComponent("plugins", isDirectory: true)
    }

    package static var defaultRoots: [PluginRoot] {
        let environment = ProcessInfo.processInfo.environment
        if environment["FLASHCAT_PLUGINS_DISABLE"] == "1" { return [] }
        if let raw = environment["FLASHCAT_PLUGINS_DIR"] {
            return raw.split(separator: ":").map { path in
                PluginRoot(
                    url: URL(fileURLWithPath: String(path), isDirectory: true),
                    origin: .user)
            }
        }
        var roots: [PluginRoot] = []
        if let bundled = bundledPluginsDirectory {
            roots.append(PluginRoot(url: bundled, origin: .bundled))
        }
        roots.append(PluginRoot(url: userPluginsDirectory, origin: .user))
        return roots
    }

    /// 用户插件目录必须存在：Finder 里能直接拖入插件包，卸载就是删目录。
    package static func prepareUserDirectory(fileManager: FileManager = .default) {
        try? fileManager.createDirectory(
            at: userPluginsDirectory, withIntermediateDirectories: true)
    }

    /// 旧版把工具箱数据写在 `plugins/toolbox/tools.json`，那个目录会被
    /// 扫描器当成没有清单的插件包。启动时先搬到 `plugin-data`，再删空目录。
    package static func migrateLegacyToolboxData(fileManager: FileManager = .default) {
        let legacy = URL(fileURLWithPath: FlashCatPaths.legacyToolboxFile)
        let target = URL(fileURLWithPath: FlashCatPaths.toolboxFile)
        if fileManager.fileExists(atPath: legacy.path),
            !fileManager.fileExists(atPath: target.path)
        {
            do {
                try fileManager.createDirectory(
                    at: target.deletingLastPathComponent(),
                    withIntermediateDirectories: true)
                try fileManager.moveItem(at: legacy, to: target)
                AppLog.info(.persistence, "迁移工具箱数据到 \(target.path)")
            } catch {
                AppLog.warning(.persistence, "迁移工具箱数据失败：\(error.localizedDescription)")
            }
        }
        // 只删除确实是旧布局的空壳：有 plugin.json 的目录是用户插件，不能动。
        let legacyDirectory = legacy.deletingLastPathComponent()
        let manifest = legacyDirectory.appendingPathComponent(PluginScanner.manifestName)
        if !fileManager.fileExists(atPath: legacy.path),
            !fileManager.fileExists(atPath: manifest.path),
            let contents = try? fileManager.contentsOfDirectory(
                atPath: legacyDirectory.path),
            contents.allSatisfy({ $0 == "tools.json" || $0.hasPrefix(".") })
        {
            try? fileManager.removeItem(at: legacyDirectory)
        }
    }
}
