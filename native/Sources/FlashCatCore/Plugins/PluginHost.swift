// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Combine
import Foundation

/// 插件宿主：启动时扫描插件目录，持有扫描结果与启停状态。
///
/// 这里不加载任何可执行代码，插件包只有声明式清单。因此：
/// - 加载一个坏包只会多一条 issue，不会影响 App 启动；
/// - 删除一个插件目录，下一次扫描后对应能力消失，Host 代码照常运行；
/// - 每个插件的能力、权限、工具都来自自己的目录，互不引用。
package final class PluginHost: ObservableObject {
    @Published package private(set) var packages: [PluginPackage] = []
    @Published package private(set) var issues: [PluginIssue] = []
    @Published package private(set) var lastScanDate: Date?
    /// 启停与扫描都会推进它，订阅方据此重新读取 `packages` / `isEnabled`。
    @Published package private(set) var revision = 0

    package let roots: [PluginRoot]
    private let settings: PluginSettings
    /// 扫描完成后通知装配根把工具种子同步给 ToolboxStore。
    package var onReload: (() -> Void)?

    package init(
        settings: PluginSettings = PluginSettings(),
        roots: [PluginRoot]? = nil
    ) {
        self.settings = settings
        if let roots {
            self.roots = roots
        } else {
            PluginPaths.prepareUserDirectory()
            PluginPaths.migrateLegacyToolboxData()
            self.roots = PluginPaths.defaultRoots
        }
        reload()
    }

    // MARK: - Scan

    package func reload() {
        let report = PluginScanner.scan(roots: roots)
        packages = report.packages
        issues = report.issues
        lastScanDate = Date()
        revision &+= 1
        AppLog.info(
            .app,
            "插件扫描完成：\(packages.count) 个，问题 \(issues.count) 条"
                + "（\(roots.map(\.url.path).joined(separator: ":"))）")
        for issue in report.issues {
            let isError = issue.severity == .error
            AppLog.log(
                isError ? .error : .warning, .app,
                "插件 \(issue.directory.lastPathComponent)：\(issue.message)")
        }
        onReload?()
    }

    // MARK: - Queries

    package func package(_ id: String) -> PluginPackage? {
        packages.first { $0.id == id }
    }

    package func isLoaded(_ id: String) -> Bool {
        package(id) != nil
    }

    /// 未安装的插件一律视为不可用；安装后默认启用，用户在插件中心关掉才停用。
    package func isEnabled(_ id: String) -> Bool {
        guard isLoaded(id) else { return false }
        return settings.isEnabled(id)
    }

    package func isActive(_ id: String) -> Bool {
        isLoaded(id) && settings.isEnabled(id)
    }

    package func setEnabled(_ enabled: Bool, id: String) {
        guard isLoaded(id) else { return }
        settings.setEnabled(enabled, id: id)
        revision &+= 1
    }

    package var activePackages: [PluginPackage] {
        packages.filter { settings.isEnabled($0.id) }
    }

    package var activeSidebarPackage: PluginPackage? {
        activePackages.first { $0.manifest.capabilities.contains(.sidebar) }
    }

    package var activeAgentToolPackages: [PluginPackage] {
        activePackages.filter { $0.manifest.capabilities.contains(.agentTools) }
    }

    package var hasActiveAgentTools: Bool {
        !activeAgentToolPackages.isEmpty
    }

    /// 只要插件还在（哪怕被停用），工具定义就保留在工具箱里；
    /// 运行时是否可用由 `hasActiveAgentTools` 决定。
    package var hasAgentToolPackages: Bool {
        packages.contains { $0.manifest.capabilities.contains(.agentTools) }
    }

    /// 所有已加载插件贡献的工具。Host 统一执行，权限仍走同一套审批。
    package var toolSeeds: [ToolboxDefinition] {
        packages.filter { $0.manifest.capabilities.contains(.agentTools) }
            .flatMap { package in
                package.manifest.tools.map { tool in
                    var seed = tool
                    seed.isBuiltIn = true
                    return seed
                }
            }
    }

    /// 清单版本变化时工具箱会重放种子定义；把参与来源都编进来，
    /// 任一插件升级都能触发刷新。
    package var toolSeedVersion: String {
        packages.filter { $0.manifest.capabilities.contains(.agentTools) }
            .map { "\($0.id)@\($0.manifest.version)" }
            .joined(separator: "+")
    }

    package var sidebarPresentation: PluginSidebarManifest? {
        activeSidebarPackage?.manifest.sidebar
    }

    package var userPluginsDirectory: URL {
        roots.first { $0.origin == .user }?.url ?? PluginPaths.userPluginsDirectory
    }

    package var bundledPluginsDirectory: URL? {
        roots.first { $0.origin == .bundled }?.url
    }
}
