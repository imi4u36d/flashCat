// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Combine
import Foundation

package enum ToolboxParameterType: String, Codable, CaseIterable, Sendable {
    case string
    case boolean
    case integer
    case object

    package var title: String {
        switch self {
        case .string: return "文本"
        case .boolean: return "开关"
        case .integer: return "整数"
        case .object: return "对象"
        }
    }
}

package struct ToolboxParameter: Codable, Identifiable, Hashable, Sendable {
    package var name: String
    package var detail: String
    package var type: ToolboxParameterType
    package var required: Bool
    package var defaultValue: String?

    package var id: String { name }

    package init(
        name: String, detail: String = "", type: ToolboxParameterType = .string,
        required: Bool = false, defaultValue: String? = nil
    ) {
        self.name = name
        self.detail = detail
        self.type = type
        self.required = required
        self.defaultValue = defaultValue
    }

    package init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        name = try container.decodeIfPresent(String.self, forKey: .name) ?? ""
        detail = try container.decodeIfPresent(String.self, forKey: .detail) ?? ""
        type = try container.decodeIfPresent(ToolboxParameterType.self, forKey: .type) ?? .string
        required = try container.decodeIfPresent(Bool.self, forKey: .required) ?? false
        defaultValue = try container.decodeIfPresent(String.self, forKey: .defaultValue)
    }
}

package struct ToolboxStep: Codable, Identifiable, Hashable, Sendable {
    package var id: String
    package var operation: String
    package var arguments: [String: String]
    package var forEach: String?
    package var output: String?

    package init(
        id: String = UUID().uuidString, operation: String,
        arguments: [String: String] = [:], forEach: String? = nil, output: String? = nil
    ) {
        self.id = id
        self.operation = operation
        self.arguments = arguments
        self.forEach = forEach
        self.output = output
    }

    package init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id) ?? UUID().uuidString
        operation = try container.decodeIfPresent(String.self, forKey: .operation) ?? ""
        arguments = try container.decodeIfPresent([String: String].self, forKey: .arguments) ?? [:]
        forEach = try container.decodeIfPresent(String.self, forKey: .forEach)
        output = try container.decodeIfPresent(String.self, forKey: .output)
    }
}

package enum ToolboxMetaAction: String, Codable, CaseIterable, Sendable {
    case list
    case get
    case create
    case update
    case delete
    case test
}

package struct ToolboxDefinition: Codable, Identifiable, Hashable, Sendable {
    package var id: String
    package var title: String
    package var summary: String
    package var parameters: [ToolboxParameter]
    package var steps: [ToolboxStep]
    package var metaAction: ToolboxMetaAction?
    package var isBuiltIn: Bool
    package var enabled: Bool
    package var revision: Int
    package var updatedAt: Date

    package init(
        id: String, title: String, summary: String,
        parameters: [ToolboxParameter] = [], steps: [ToolboxStep] = [],
        metaAction: ToolboxMetaAction? = nil, isBuiltIn: Bool = false,
        enabled: Bool = true, revision: Int = 1, updatedAt: Date = Date()
    ) {
        self.id = id
        self.title = title
        self.summary = summary
        self.parameters = parameters
        self.steps = steps
        self.metaAction = metaAction
        self.isBuiltIn = isBuiltIn
        self.enabled = enabled
        self.revision = revision
        self.updatedAt = updatedAt
    }

    package init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id) ?? ""
        title = try container.decodeIfPresent(String.self, forKey: .title) ?? ""
        summary = try container.decodeIfPresent(String.self, forKey: .summary) ?? ""
        parameters = try container.decodeIfPresent([ToolboxParameter].self, forKey: .parameters) ?? []
        steps = try container.decodeIfPresent([ToolboxStep].self, forKey: .steps) ?? []
        metaAction = try container.decodeIfPresent(ToolboxMetaAction.self, forKey: .metaAction)
        isBuiltIn = try container.decodeIfPresent(Bool.self, forKey: .isBuiltIn) ?? false
        enabled = try container.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
        revision = try container.decodeIfPresent(Int.self, forKey: .revision) ?? 1
        updatedAt =
            try container.decodeIfPresent(Date.self, forKey: .updatedAt) ?? Date()
    }

    package var isMeta: Bool { metaAction != nil }
    package var inputSummary: String {
        parameters.map { parameter in
            "\(parameter.name): \(parameter.type.rawValue)"
        }.joined(separator: ", ")
    }
}

/// 工具箱的持久化与工具 CRUD。工具是数据，执行器在 App 侧；这里不碰文件系统。
package final class ToolboxStore: ObservableObject {
    package struct ValidationError: LocalizedError, Equatable {
        package let message: String
        package var errorDescription: String? { message }
    }

    private struct Snapshot: Codable {
        var version: Int?
        var seedVersion: String?
        var seedIDs: [String]?
        var tools: [ToolboxDefinition]?
    }

    package static let maximumTools = 64
    package static let maximumSteps = 12
    package static let readableOperations: Set<String> = [
        "fs.list", "fs.read", "fs.search", "fs.stat", "filter.extensions", "template",
    ]
    package static let writeOperations: Set<String> = [
        "fs.write", "fs.copy", "fs.move", "fs.mkdir", "fs.delete",
    ]
    package static let allowedOperations: Set<String> =
        readableOperations.union(writeOperations)

    @Published package private(set) var tools: [ToolboxDefinition] = []
    /// 插件包是否还在。插件被卸载后运行时不再注册工具，但自定义工具
    /// 仍留在文件里，重新装回插件就能继续用。
    @Published package private(set) var isAvailable: Bool

    private let settings: PluginSettings
    private let fileURL: URL
    private let fileManager: FileManager
    /// 插件清单一侧的工具种子，由 `PluginHost` 在扫描后注入。
    private var seeds: [ToolboxDefinition]
    private var seedVersion: String
    /// 上次落盘时对应的清单版本与种子 id：用来区分「插件升级」和
    /// 「用户删了内置工具」，决定种子要不要重放。
    private var persistedSeedVersion: String?
    private var persistedSeedIDs: [String]?
    /// 启停状态归插件中心；没有宿主时（测试、CLI）退回本地偏好键。
    private let isEnabledProvider: (() -> Bool)?

    package var isEnabled: Bool {
        guard isAvailable else { return false }
        return isEnabledProvider?() ?? settings.toolboxEnabled
    }

    package init(
        settings: PluginSettings = PluginSettings(),
        fileURL: URL = URL(fileURLWithPath: Paths.toolboxFile),
        seeds: [ToolboxDefinition] = [],
        seedVersion: String = "",
        isAvailable: Bool = true,
        isEnabledProvider: (() -> Bool)? = nil,
        fileManager: FileManager = .default
    ) {
        self.settings = settings
        self.fileURL = fileURL
        self.seeds = seeds
        self.seedVersion = seedVersion
        self.isAvailable = isAvailable
        self.isEnabledProvider = isEnabledProvider
        self.fileManager = fileManager
        load()
    }

    // MARK: - Toggle

    /// 兼容入口：没有宿主时直接改偏好键。装了插件中心之后开关由
    /// `PluginHost.setEnabled` 负责，运行时读的是同一个键。
    package func setEnabled(_ enabled: Bool) {
        guard settings.toolboxEnabled != enabled else { return }
        settings.toolboxEnabled = enabled
    }

    // MARK: - Plugin seeds

    /// 插件扫描 / 重新加载后同步种子；只有清单定义变化才重放，
    /// 用户对自定义工具的增删改始终保持。
    package func applyPluginState(
        seeds: [ToolboxDefinition], seedVersion: String, isAvailable: Bool
    ) {
        self.seeds = seeds
        self.seedVersion = seedVersion
        self.isAvailable = isAvailable
        tools = mergedTools(
            saved: tools, savedSeedVersion: persistedSeedVersion,
            knownSeedIDs: persistedSeedIDs)
        save()
    }

    // MARK: - Reads

    package var enabledTools: [ToolboxDefinition] {
        tools.filter(\.enabled)
    }

    package var customTools: [ToolboxDefinition] {
        tools.filter { !$0.isBuiltIn && !$0.isMeta }
    }

    package var metaTools: [ToolboxDefinition] {
        tools.filter(\.isMeta)
    }

    package func tool(id: String) -> ToolboxDefinition? {
        tools.first { $0.id == id }
    }

    // MARK: - CRUD

    @discardableResult
    package func create(_ definition: ToolboxDefinition) throws -> ToolboxDefinition {
        var tool = definition
        let rawID = tool.id.trimmingCharacters(in: .whitespacesAndNewlines)
        var id =
            rawID.isEmpty
            ? "custom.\(UUID().uuidString.prefix(8).lowercased())"
            : try Self.normalizedID(rawID)
        if !id.hasPrefix("custom.") { id = "custom." + id }
        tool.id = id
        guard self.tool(id: tool.id) == nil else {
            throw ValidationError(message: "工具 \(tool.id) 已存在")
        }
        guard tools.count < Self.maximumTools else {
            throw ValidationError(message: "工具数量已达上限 \(Self.maximumTools)")
        }
        tool.isBuiltIn = false
        tool.metaAction = nil
        tool.revision = 1
        tool.updatedAt = Date()
        try validate(tool)
        tools.append(tool)
        tools.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        save()
        return tool
    }

    @discardableResult
    package func update(_ definition: ToolboxDefinition) throws -> ToolboxDefinition {
        guard let index = tools.firstIndex(where: { $0.id == definition.id }) else {
            throw ValidationError(message: "找不到工具 \(definition.id)")
        }
        var tool = definition
        tool.isBuiltIn = tools[index].isBuiltIn
        tool.metaAction = tools[index].metaAction
        tool.revision = max(tools[index].revision + 1, 2)
        tool.updatedAt = Date()
        try validate(tool)
        tools[index] = tool
        tools.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        save()
        return tool
    }

    package func delete(id: String) {
        guard let index = tools.firstIndex(where: { $0.id == id }) else { return }
        tools.remove(at: index)
        save()
    }

    package func setToolEnabled(_ enabled: Bool, id: String) {
        guard let index = tools.firstIndex(where: { $0.id == id }) else { return }
        tools[index].enabled = enabled
        save()
    }

    /// 恢复插件声明的工具：补回被删的，重置被改的；自定义工具不动。
    package func restoreBuiltIns() {
        let custom = tools.filter { !$0.isBuiltIn && !$0.isMeta }
        tools = Self.sorted(custom + seeds.map(Self.normalizedSeed))
        if tools.count > Self.maximumTools {
            tools = Array(tools.prefix(Self.maximumTools))
        }
        save()
    }

    // MARK: - Validation

    package static func validationMessage(for tool: ToolboxDefinition) -> String? {
        do {
            try validateDefinition(tool)
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    private func validate(_ tool: ToolboxDefinition) throws {
        try Self.validateDefinition(tool)
    }

    private static func validateDefinition(_ tool: ToolboxDefinition) throws {
        _ = try normalizedID(tool.id)
        guard !tool.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ValidationError(message: "工具名称不能为空")
        }
        guard !tool.summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ValidationError(message: "工具描述不能为空")
        }
        guard tool.summary.count <= 600 else {
            throw ValidationError(message: "工具描述太长")
        }
        guard tool.parameters.count <= 16 else {
            throw ValidationError(message: "参数太多")
        }
        var names: Set<String> = []
        for parameter in tool.parameters {
            guard !parameter.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw ValidationError(message: "参数名不能为空")
            }
            guard names.insert(parameter.name).inserted else {
                throw ValidationError(message: "参数名重复：\(parameter.name)")
            }
        }
        if tool.isMeta {
            guard tool.steps.isEmpty else {
                throw ValidationError(message: "元工具不能包含配方步骤")
            }
            return
        }
        guard !tool.steps.isEmpty else {
            throw ValidationError(message: "配方至少需要一个步骤")
        }
        guard tool.steps.count <= maximumSteps else {
            throw ValidationError(message: "配方步骤太多")
        }
        var outputs: Set<String> = []
        for step in tool.steps {
            guard allowedOperations.contains(step.operation) else {
                throw ValidationError(message: "未知操作：\(step.operation)")
            }
            if let output = step.output, !output.isEmpty {
                guard outputs.insert(output).inserted else {
                    throw ValidationError(message: "输出名重复：\(output)")
                }
            }
            if let forEach = step.forEach, !forEach.isEmpty,
                !outputs.contains(forEach)
            {
                throw ValidationError(message: "forEach 引用了不存在的输出：\(forEach)")
            }
        }
    }

    private static func normalizedID(_ raw: String) throws -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw ValidationError(message: "工具 id 不能为空")
        }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        guard trimmed.unicodeScalars.allSatisfy(allowed.contains) else {
            throw ValidationError(message: "工具 id 只能包含字母、数字、点、下划线和短横线")
        }
        guard trimmed.count <= 64 else {
            throw ValidationError(message: "工具 id 太长")
        }
        return trimmed
    }

    // MARK: - Persistence

    private func load() {
        let savedTools: [ToolboxDefinition]
        if let data = try? Data(contentsOf: fileURL),
            let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data)
        {
            savedTools = snapshot.tools ?? []
            persistedSeedVersion = snapshot.seedVersion
            persistedSeedIDs = snapshot.seedIDs
        } else {
            savedTools = []
            persistedSeedVersion = nil
            persistedSeedIDs = nil
        }
        tools = mergedTools(
            saved: savedTools, savedSeedVersion: persistedSeedVersion,
            knownSeedIDs: persistedSeedIDs)
        save()
    }

    /// 种子来自插件清单，自定义工具来自用户。合并规则：
    /// - 清单版本没变：保留用户对内置工具的编辑与删除；
    /// - 版本变了：重放新定义，只保留启停偏好；
    /// - 插件被卸载（种子为空）：隐藏内置工具，自定义工具照常保留。
    private func mergedTools(
        saved: [ToolboxDefinition], savedSeedVersion: String?, knownSeedIDs: [String]?
    ) -> [ToolboxDefinition] {
        let savedByID = Dictionary(
            saved.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let sameVersion = savedSeedVersion == seedVersion
        let known =
            Set(knownSeedIDs ?? saved.filter(\.isBuiltIn).map(\.id))
        var merged: [ToolboxDefinition] = []
        for rawSeed in seeds {
            let seed = Self.normalizedSeed(rawSeed)
            let existing = savedByID[seed.id]
            // 同一版本里用户删掉的内置工具保持删除，不因重启又冒出来。
            guard !sameVersion || existing != nil || !known.contains(seed.id) else { continue }
            var tool = seed
            if sameVersion, let existing, existing.isBuiltIn || existing.isMeta {
                tool = existing
                tool.isBuiltIn = true
                tool.metaAction = seed.metaAction
            }
            if let existing { tool.enabled = existing.enabled }
            merged.append(tool)
        }
        let seedIDs = Set(seeds.map(\.id))
        merged.append(
            contentsOf: saved.filter {
                !$0.isBuiltIn && !$0.isMeta && !seedIDs.contains($0.id)
            })
        if merged.count > Self.maximumTools {
            merged = Array(merged.prefix(Self.maximumTools))
        }
        return Self.sorted(merged)
    }

    private func save() {
        persistedSeedVersion = seedVersion
        persistedSeedIDs = seeds.map(\.id)
        let snapshot = Snapshot(
            version: 2, seedVersion: seedVersion, seedIDs: persistedSeedIDs, tools: tools)
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? fileManager.createDirectory(
            at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: fileURL, options: .atomic)
    }

    private static func normalizedSeed(_ tool: ToolboxDefinition) -> ToolboxDefinition {
        var seed = tool
        seed.isBuiltIn = true
        seed.revision = 1
        return seed
    }

    private static func sorted(_ tools: [ToolboxDefinition]) -> [ToolboxDefinition] {
        tools.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }
}
