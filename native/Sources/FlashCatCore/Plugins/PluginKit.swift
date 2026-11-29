// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatKit
import Foundation

/// Host 与插件中心共用的稳定身份。插件包里的 id 必须与这里一致，
/// 才能接管 Host 已实现的扩展点。
package enum PluginIdentity {
    package static let workspaceOrganizer = "com.flashcat.workspace-organizer"
    package static let toolbox = "com.flashcat.toolbox"
}

/// 插件声明能做什么，以及它对文件系统的权限边界。
///
/// 能力与权限都是可序列化的值，不包含任意视图或闭包：插件包只描述
/// 「要什么」，渲染、授权与执行始终由 Host 负责。
package enum PluginCapability: String, Codable, CaseIterable, Sendable {
    case sidebar
    case agentTools
    case toolManagement
    case context

    package var title: String {
        switch self {
        case .sidebar: return "任务列表"
        case .agentTools: return "Agent 工具"
        case .toolManagement: return "工具管理"
        case .context: return "项目上下文"
        }
    }
}

package enum PluginPermissionMode: String, Codable, Sendable {
    case automatic
    case ask
    case denied

    package var title: String {
        switch self {
        case .automatic: return "自动"
        case .ask: return "询问"
        case .denied: return "关闭"
        }
    }
}

package struct PluginPermission: Identifiable, Codable, Hashable, Sendable {
    package let id: String
    package let title: String
    package let detail: String
    package let mode: PluginPermissionMode

    package init(id: String, title: String, detail: String, mode: PluginPermissionMode) {
        self.id = id
        self.title = title
        self.detail = detail
        self.mode = mode
    }
}

/// 插件详情页用哪一种 Host 原生版式。插件只能选登记过的版式，
/// 不能塞 SwiftUI / WebView。
package enum PluginDetailKind: String, Codable, Hashable, Sendable {
    case toolbox
    case workspaces
    case generic
}

package enum PluginOrigin: String, Codable, Hashable, Sendable {
    /// 随 App 一起分发（`Contents/Resources/plugins`）。
    case bundled
    /// 用户安装（`~/Library/Application Support/flashCat/plugins`）。
    case user

    package var title: String {
        switch self {
        case .bundled: return "内置"
        case .user: return "外部"
        }
    }
}

/// 侧栏插件交给 Host 的展示参数。分组算法仍在 Host 侧，插件只声明
/// 标题与「普通对话」这一组的名字，避免插件自己画像素。
package struct PluginSidebarManifest: Decodable, Hashable, Sendable {
    package var title: String
    package var generalGroupTitle: String
    package var generalGroupID: String

    package init(
        title: String = "任务列表",
        generalGroupTitle: String = "普通对话",
        generalGroupID: String = "com.flashcat.conversations.general"
    ) {
        self.title = title
        self.generalGroupTitle = generalGroupTitle
        self.generalGroupID = generalGroupID
    }

    package init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = try container.decodeIfPresent(String.self, forKey: .title) ?? "任务列表"
        generalGroupTitle =
            try container.decodeIfPresent(String.self, forKey: .generalGroupTitle) ?? "普通对话"
        generalGroupID =
            try container.decodeIfPresent(String.self, forKey: .generalGroupID)
            ?? "com.flashcat.conversations.general"
    }

    private enum CodingKeys: String, CodingKey {
        case title
        case generalGroupTitle
        case generalGroupID
    }
}

/// `plugin.json` 的完整内容。Host 只读包里的这一个入口文件。
package struct PluginManifest: Decodable, Sendable {
    package static let supportedSchemaVersion = 1

    package let schemaVersion: Int
    package let id: String
    package let name: String
    package let version: String
    package let summary: String
    package let icon: String?
    package let detail: PluginDetailKind?
    package let permissions: [PluginPermission]
    package let sidebar: PluginSidebarManifest?
    package let tools: [ToolboxDefinition]

    /// 未知能力不参与渲染，但保留原始值用于诊断。
    package let capabilityIDs: [String]
    package var capabilities: [PluginCapability] {
        capabilityIDs.compactMap(PluginCapability.init(rawValue:))
    }

    package var unknownCapabilityIDs: [String] {
        capabilityIDs.filter { PluginCapability(rawValue: $0) == nil }
    }

    private enum CodingKeys: String, CodingKey {
        case schemaVersion
        case id
        case name
        case version
        case summary
        case icon
        case detail
        case capabilities
        case permissions
        case sidebar
        case tools
    }

    package init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        schemaVersion =
            try container.decodeIfPresent(Int.self, forKey: .schemaVersion)
            ?? Self.supportedSchemaVersion
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        version = try container.decode(String.self, forKey: .version)
        summary = try container.decodeIfPresent(String.self, forKey: .summary) ?? ""
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        detail = try container.decodeIfPresent(PluginDetailKind.self, forKey: .detail)
        capabilityIDs =
            try container.decodeIfPresent([String].self, forKey: .capabilities) ?? []
        permissions =
            try container.decodeIfPresent([PluginPermission].self, forKey: .permissions) ?? []
        sidebar = try container.decodeIfPresent(PluginSidebarManifest.self, forKey: .sidebar)
        tools = try container.decodeIfPresent([ToolboxDefinition].self, forKey: .tools) ?? []
    }
}

/// Host 侧展示用的插件身份。由清单派生，不落盘。
package struct PluginDescriptor: Identifiable, Hashable, Sendable {
    package let id: String
    package let name: String
    package let version: String
    package let summary: String
    package let icon: String?
    package let detailKind: PluginDetailKind
    package let capabilities: [PluginCapability]
    package let permissions: [PluginPermission]
    package let origin: PluginOrigin

    package var isBuiltIn: Bool { origin == .bundled }
}

package struct PluginPackage: Identifiable, Sendable {
    package let manifest: PluginManifest
    package let directory: URL
    package let origin: PluginOrigin

    package var id: String { manifest.id }

    package var descriptor: PluginDescriptor {
        var kind = manifest.detail ?? .generic
        if manifest.detail == nil {
            if manifest.capabilities.contains(.agentTools) {
                kind = .toolbox
            } else if manifest.capabilities.contains(.sidebar) {
                kind = .workspaces
            }
        }
        return PluginDescriptor(
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            summary: manifest.summary,
            icon: manifest.icon,
            detailKind: kind,
            capabilities: manifest.capabilities,
            permissions: manifest.permissions,
            origin: origin)
    }
}

package struct PluginRoot: Hashable, Sendable {
    package let url: URL
    package let origin: PluginOrigin

    package init(url: URL, origin: PluginOrigin) {
        self.url = url
        self.origin = origin
    }
}

package struct PluginIssue: Identifiable, Hashable, Sendable {
    package enum Severity: String, Hashable, Sendable {
        case warning
        case error
    }

    package let id: String
    package let directory: URL
    package let message: String
    package let severity: Severity

    package init(directory: URL, message: String, severity: Severity) {
        self.id = directory.path + "|" + message
        self.directory = directory
        self.message = message
        self.severity = severity
    }
}

package struct PluginScanReport: Sendable {
    package let packages: [PluginPackage]
    package let issues: [PluginIssue]

    package init(packages: [PluginPackage], issues: [PluginIssue]) {
        self.packages = packages
        self.issues = issues
    }
}

/// 清单校验与文件系统无关：扫描器只负责把错误转成可展示的 issue。
package enum PluginManifestValidator {
    package struct Result: Sendable {
        package var errors: [String] = []
        package var warnings: [String] = []
    }

    package static func validate(_ manifest: PluginManifest) -> Result {
        var result = Result()
        guard manifest.schemaVersion == PluginManifest.supportedSchemaVersion else {
            result.errors.append(
                "不支持 schemaVersion \(manifest.schemaVersion)，本版本只读取 "
                    + "\(PluginManifest.supportedSchemaVersion)")
            return result
        }
        if !isSafeID(manifest.id) {
            result.errors.append("插件 id 只能包含字母、数字、点、下划线和短横线（最长 128）")
        }
        if manifest.version.isEmpty || !FlashCatPaths.isSafeVersion(manifest.version) {
            result.errors.append("版本号不合法：\(manifest.version)")
        }
        if manifest.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            result.errors.append("插件名称不能为空")
        } else if manifest.name.count > 80 {
            result.errors.append("插件名称太长")
        }
        if manifest.summary.count > 600 {
            result.errors.append("插件描述太长")
        }
        if manifest.capabilities.isEmpty, manifest.unknownCapabilityIDs.isEmpty {
            result.warnings.append("插件没有声明任何能力")
        }
        for id in manifest.unknownCapabilityIDs {
            result.warnings.append("未知能力已忽略：\(id)")
        }
        if manifest.capabilities.contains(.sidebar), manifest.sidebar == nil {
            result.errors.append("sidebar 能力缺少 sidebar 配置")
        }
        if manifest.capabilities.contains(.agentTools), manifest.tools.isEmpty {
            result.errors.append("agentTools 能力至少需要一个工具定义")
        }
        var permissionIDs: Set<String> = []
        for permission in manifest.permissions {
            if permission.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                result.errors.append("权限 id 不能为空")
            } else if !permissionIDs.insert(permission.id).inserted {
                result.errors.append("权限 id 重复：\(permission.id)")
            }
        }
        var toolIDs: Set<String> = []
        for tool in manifest.tools {
            if !toolIDs.insert(tool.id).inserted {
                result.errors.append("工具 id 重复：\(tool.id)")
            }
            if let message = ToolboxStore.validationMessage(for: tool) {
                result.errors.append("工具 \(tool.id) 不合法：\(message)")
            }
        }
        return result
    }

    private static func isSafeID(_ id: String) -> Bool {
        guard (1...128).contains(id.count) else { return false }
        let pattern = #"^[A-Za-z0-9][A-Za-z0-9._-]*$"#
        return id.range(of: pattern, options: .regularExpression) != nil
    }
}
