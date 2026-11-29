// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

/// 测试直接读取仓库里的插件包，避免在 Swift 里再维护一份工具定义。
enum PluginFixtures {
    static var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    static func pluginManifestURL(_ id: String) -> URL {
        repositoryRoot.appendingPathComponent("plugins/\(id)/plugin.json")
    }

    static func manifest(_ id: String) throws -> PluginManifest {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(
            PluginManifest.self, from: Data(contentsOf: pluginManifestURL(id)))
    }

    /// 工具箱测试只需要种子与版本；与 App 启动扫描得到的形状一致。
    static func toolboxSeed() throws -> (seeds: [ToolboxDefinition], version: String) {
        let manifest = try manifest(PluginIdentity.toolbox)
        return (
            manifest.tools.map { tool in
                var seed = tool
                seed.isBuiltIn = true
                return seed
            },
            manifest.version
        )
    }
}
