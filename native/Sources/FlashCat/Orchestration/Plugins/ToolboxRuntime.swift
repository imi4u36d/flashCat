// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

/// 工具箱的执行入口。工具定义来自 ToolboxStore；这里只做三件事：
/// 生成 Agent 工具表、执行配方、处理工具管理（增删改查/测试）。
@MainActor
final class ToolboxRuntime {
    static let maximumRounds = 8
    private static let maximumLogCharacters = 12_000

    let rootPath: String
    let store: ToolboxStore
    private let approve: (ToolApprovalRequest) async -> Bool
    private let directRunner: WorkspaceToolRunner

    init(
        rootPath: String,
        store: ToolboxStore,
        approve: @escaping (ToolApprovalRequest) async -> Bool
    ) {
        self.rootPath = rootPath
        self.store = store
        self.approve = approve
        self.directRunner = WorkspaceToolRunner(rootPath: rootPath, approve: approve)
    }

    // MARK: - Agent-facing surface

    var enabledTools: [ToolboxDefinition] {
        store.enabledTools
    }

    var isUsable: Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(
            atPath: URL(fileURLWithPath: rootPath, isDirectory: true).path,
            isDirectory: &isDirectory) && isDirectory.boolValue
    }

    func schema() -> ChatToolSchema {
        ChatToolSchema(
            enabledTools.map { tool in
                var properties: [String: Any] = [:]
                for parameter in tool.parameters {
                    var value: [String: Any] = [
                        "type": wireType(parameter.type),
                        "description": parameter.detail,
                    ]
                    if parameter.type == .object {
                        value["additionalProperties"] = true
                    }
                    if let defaultValue = parameter.defaultValue {
                        value["default"] = defaultValue
                    }
                    properties[parameter.name] = value
                }
                let required = tool.parameters.filter(\.required).map(\.name)
                return [
                    "type": "function",
                    "function": [
                        "name": tool.id,
                        "description": tool.summary,
                        "parameters": [
                            "type": "object",
                            "properties": properties,
                            "required": required,
                        ],
                    ],
                ] as [String: Any]
            })
    }

    /// 轮次预算用完后的最后一轮：工具表和文本格式都不再下发，只让它总结。
    /// 否则提示里还写着「可用工具」和调用格式，模型会继续发调用，而这一轮
    /// 已经不会解析，只能整段落进正文。
    static let exhaustedGuidance =
        "本轮的工具调用轮次已用完。不要再调用任何工具，也不要输出任何工具标记；"
        + "请根据已有结果直接用自然语言回答用户。"

    /// 文本协议兜底与工具管理说明。原生协议下也保留工具管理提示，
    /// 因为 tool.* 是模型创建工具的唯一入口。
    func guidance(native: Bool) -> String {
        var lines: [String] = [
            "你正在工作目录「\(rootPath)」里工作。文件工具只能访问这个目录。",
            "写入、移动、删除文件前会请用户确认；被拒绝后不要重复请求。",
        ]
        if !native {
            lines.append("若原生工具调用不可用，每次只输出一个 ```tool 代码块，JSON 使用双引号：")
            lines.append("```tool\n{\"name\":\"fs.list\",\"arguments\":{\"path\":\".\"}}\n```")
        }
        lines.append("可用工具：")
        for tool in enabledTools {
            let inputs = tool.parameters.map { parameter in
                "\(parameter.name):\(parameter.type.rawValue)\(parameter.required ? "" : "?")"
            }.joined(separator: ", ")
            lines.append("- \(tool.id) — \(tool.summary)\(inputs.isEmpty ? "" : "（\(inputs)）")")
        }
        if enabledTools.contains(where: { $0.metaAction != nil }) {
            lines.append(
                "用户要求新建、修改或删除工具时，使用 tool.create / tool.update / tool.delete。工具定义是 JSON；steps 只允许 fs.list/read/search/write/copy/move/mkdir/delete、filter.extensions、template，不能把 tool.* 写进 steps。修改要提交完整定义，并等待用户批准。"
            )
            lines.append(
                "工具定义示例：{\"id\":\"todo\",\"title\":\"找 TODO\",\"summary\":\"在当前目录搜索 TODO。\",\"parameters\":[{\"name\":\"path\",\"type\":\"string\"}],\"steps\":[{\"operation\":\"fs.search\",\"arguments\":{\"query\":\"TODO\",\"path\":\"{{path}}\"},\"output\":\"hits\"}]}"
            )
        }
        return lines.joined(separator: "\n")
    }

    // MARK: - Execute

    func execute(_ call: ChatToolCall) async -> ChatToolResult {
        guard let tool = store.tool(id: call.name), tool.enabled else {
            return result(call, "工具不可用：\(call.name)")
        }
        if let action = tool.metaAction {
            return await executeMeta(action, tool: tool, call: call)
        }
        return await executeRecipe(tool, call: call)
    }

    private func executeMeta(
        _ action: ToolboxMetaAction, tool: ToolboxDefinition, call: ChatToolCall
    ) async -> ChatToolResult {
        let arguments = call.object ?? [:]
        switch action {
        case .list:
            let lines = store.tools.map { item in
                let state = item.enabled ? "启用" : "停用"
                let input = item.inputSummary
                return "\(item.id) · \(item.title) · \(state)\(input.isEmpty ? "" : " · \(input)")"
            }
            return result(call, lines.isEmpty ? "工具箱是空的。" : lines.joined(separator: "\n"))

        case .get:
            guard let id = arguments["id"] as? String,
                let target = store.tool(id: id)
            else { return result(call, "缺少有效的工具 id。") }
            return result(call, prettyJSON(target))

        case .create, .update:
            var definition: ToolboxDefinition
            do {
                definition = try decodeDefinition(from: arguments["definition"])
            } catch {
                return result(call, error.localizedDescription)
            }
            if action == .update {
                guard let id = arguments["id"] as? String, !id.isEmpty else {
                    return result(call, "缺少要修改的工具 id。")
                }
                definition.id = id
            } else if definition.id.trimmingCharacters(in: .whitespaces).isEmpty {
                definition.id = "custom.\(UUID().uuidString.prefix(8).lowercased())"
            }
            if action == .create {
                definition.isBuiltIn = false
            }
            let verb = action == .create ? "创建" : "修改"
            let approved = await approve(
                ToolApprovalRequest(
                    toolName: call.name,
                    path: definition.id,
                    summary: "\(verb)工具 · \(definition.title.isEmpty ? definition.id : definition.title)",
                    preview: humanPreview(definition),
                    kind: .toolbox,
                    title: "\(verb)工具？",
                    confirmTitle: action == .create ? "允许创建" : "保存修订",
                    note: "只修改工具箱，不写入工作目录。"))
            guard approved else {
                return result(call, "用户拒绝\(verb)工具。")
            }
            do {
                if action == .create {
                    let created = try store.create(definition)
                    return result(call, "已创建工具 \(created.id)。")
                } else {
                    let updated = try store.update(definition)
                    return result(call, "已保存工具 \(updated.id) 的 v\(updated.revision)。")
                }
            } catch {
                return result(call, error.localizedDescription)
            }

        case .delete:
            guard let id = arguments["id"] as? String,
                let target = store.tool(id: id)
            else { return result(call, "找不到工具。") }
            let approved = await approve(
                ToolApprovalRequest(
                    toolName: call.name, path: target.id,
                    summary: "删除工具 · \(target.title)",
                    preview: "\(target.id)\n\(target.summary)\n步骤 \(target.steps.count) 个",
                    kind: .toolbox, title: "删除工具？", confirmTitle: "确认删除",
                    note: "历史消息不受影响；内置工具可以用「恢复内置」找回。"))
            guard approved else { return result(call, "用户拒绝删除工具。") }
            store.delete(id: id)
            return result(call, "已删除工具 \(id)。")

        case .test:
            guard let id = arguments["id"] as? String,
                let target = store.tool(id: id)
            else { return result(call, "找不到工具。") }
            let summary =
                target.steps.isEmpty
                ? "元工具，无配方步骤。"
                : target.steps.map { "\($0.operation) → \($0.output ?? "结果")" }
                    .joined(separator: " · ")
            return result(call, "\(target.title) 校验通过：\(summary)")
        }
    }

    // MARK: - Recipe execution

    private func executeRecipe(_ tool: ToolboxDefinition, call: ChatToolCall) async -> ChatToolResult {
        var inputs = call.object ?? [:]
        for parameter in tool.parameters where inputs[parameter.name] == nil {
            guard let defaultValue = parameter.defaultValue else { continue }
            inputs[parameter.name] =
                parameter.type == .boolean ? (defaultValue.lowercased() == "true") : defaultValue
        }
        for parameter in tool.parameters where parameter.required {
            guard let value = inputs[parameter.name], !(value is NSNull) else {
                return result(call, "缺少参数：\(parameter.name)")
            }
        }

        let dryRun = boolValue(inputs["dryRun"])
        let writes = tool.steps.filter {
            ToolboxStore.writeOperations.contains($0.operation) && !dryRun
        }
        if !tool.isBuiltIn, !writes.isEmpty {
            let preview =
                tool.steps.map { step in
                    "\(step.operation) \(step.arguments)"
                }.joined(separator: "\n") + "\n输入：\(inputs)"
            let approved = await approve(
                ToolApprovalRequest(
                    toolName: call.name, path: tool.title,
                    summary: "执行工具 · \(writes.count) 个写入步骤",
                    preview: preview, kind: .fileWrite, title: "执行工具？",
                    confirmTitle: "允许执行",
                    note: "本次会写入当前工作目录；每次执行都需要确认。"))
            guard approved else { return result(call, "用户拒绝执行工具 \(tool.title)。") }
        }

        let runner =
            !tool.isBuiltIn && !writes.isEmpty
            ? WorkspaceToolRunner(rootPath: rootPath) { _ in true }
            : directRunner

        var outputs: [String: Any] = [:]
        var logs: [String] = []
        let variables: [String: Any] = inputs

        for step in tool.steps {
            if let forEach = step.forEach, !forEach.isEmpty {
                guard let entries = outputs[forEach] as? [WorkspaceEntry] else {
                    return result(call, "步骤 \(step.operation) 的 forEach 没有文件列表：\(forEach)")
                }
                var collected: [String] = []
                for entry in entries.prefix(200) {
                    var itemVariables = variables
                    itemVariables["item"] =
                        [
                            "name": entry.name, "path": entry.path, "ext": entry.ext,
                            "isDirectory": entry.isDirectory, "size": entry.size,
                        ] as [String: Any]
                    do {
                        let arguments = try resolve(step.arguments, variables: itemVariables)
                        if dryRun, ToolboxStore.writeOperations.contains(step.operation) {
                            collected.append("预览：\(step.operation) \(arguments)")
                            continue
                        }
                        let executed = await executeOperation(
                            step.operation, arguments: arguments, runner: runner)
                        collected.append(executed)
                    } catch {
                        return result(call, error.localizedDescription)
                    }
                }
                if let output = step.output, !output.isEmpty {
                    outputs[output] = collected
                }
                logs.append(contentsOf: collected)
                continue
            }

            switch step.operation {
            case "filter.extensions":
                guard let from = step.arguments["from"], let source = outputs[from] as? [WorkspaceEntry]
                else {
                    return result(call, "filter.extensions 引用的输出不存在。")
                }
                let extensions = Set(
                    (step.arguments["extensions"] ?? "")
                        .split(separator: ",")
                        .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
                        .filter { !$0.isEmpty })
                let filtered = source.filter {
                    !$0.isDirectory && (extensions.isEmpty || extensions.contains($0.ext))
                }
                if let output = step.output, !output.isEmpty {
                    outputs[output] = filtered
                }
                logs.append("筛选 \(from)：\(filtered.count) 项")
            case "template":
                do {
                    let raw = step.arguments["text"] ?? step.arguments.values.first ?? ""
                    let text = try resolveTemplate(raw, variables: variables)
                    logs.append(text)
                    if let output = step.output, !output.isEmpty { outputs[output] = text }
                } catch {
                    return result(call, error.localizedDescription)
                }
            default:
                do {
                    let arguments = try resolve(step.arguments, variables: variables)
                    let executed = await executeOperation(
                        step.operation, arguments: arguments, runner: runner, dryRun: dryRun)
                    if let output = step.output, !output.isEmpty {
                        if step.operation == "fs.list" {
                            outputs[output] = lastEntries
                        } else {
                            outputs[output] = executed
                        }
                    }
                    logs.append(executed)
                } catch {
                    return result(call, error.localizedDescription)
                }
            }
        }

        let content = logs.filter { !$0.isEmpty }.joined(separator: "\n")
        let clipped =
            content.count > Self.maximumLogCharacters
            ? String(content.prefix(Self.maximumLogCharacters)) + "\n…（截断）"
            : content
        return result(call, clipped.isEmpty ? "\(tool.title) 完成。" : clipped)
    }

    private var lastEntries: [WorkspaceEntry] = []

    private func executeOperation(
        _ operation: String, arguments: [String: Any], runner: WorkspaceToolRunner,
        dryRun: Bool = false
    ) async -> String {
        if operation == "fs.list" {
            let path = arguments["path"] as? String ?? "."
            switch runner.listEntries(at: path) {
            case .success(let entries):
                lastEntries = entries
                if entries.isEmpty { return "目录为空。\(path)" }
                return entries.map {
                    $0.isDirectory ? "[dir] \($0.name)/" : "[file] \($0.name)"
                }.joined(separator: "\n")
            case .failure(let error):
                return error.message
            }
        }
        if dryRun, ToolboxStore.writeOperations.contains(operation) {
            return "预览：\(operation) \(arguments)"
        }
        guard
            let data = try? JSONSerialization.data(withJSONObject: arguments),
            let json = String(data: data, encoding: .utf8)
        else { return "参数无法编码。" }
        let result = await runner.execute(
            ChatToolCall(id: UUID().uuidString, name: operation, arguments: json))
        return result.content
    }

    // MARK: - Template & input helpers

    private func resolve(
        _ arguments: [String: String], variables: [String: Any]
    ) throws -> [String: Any] {
        var result: [String: Any] = [:]
        for (key, value) in arguments {
            let resolved = try resolveTemplate(value, variables: variables)
            if key == "recursive", resolved == "true" || resolved == "false" {
                result[key] = resolved == "true"
            } else {
                result[key] = resolved
            }
        }
        return result
    }

    private func resolveTemplate(_ template: String, variables: [String: Any]) throws -> String {
        let regex = try NSRegularExpression(pattern: "\\{\\{\\s*([A-Za-z0-9_.]+)\\s*\\}\\}")
        let range = NSRange(template.startIndex..., in: template)
        var result = template
        for match in regex.matches(in: template, range: range).reversed() {
            guard let tokenRange = Range(match.range(at: 1), in: template),
                let wholeRange = Range(match.range, in: result)
            else { continue }
            let token = String(template[tokenRange])
            guard let value = lookup(token, variables: variables) else {
                throw ToolboxRuntimeError(message: "缺少变量：\(token)")
            }
            result.replaceSubrange(wholeRange, with: stringValue(value))
        }
        return result
    }

    private func lookup(_ token: String, variables: [String: Any]) -> Any? {
        let parts = token.split(separator: ".").map(String.init)
        guard let first = parts.first else { return nil }
        var value: Any? = variables[first]
        for part in parts.dropFirst() {
            guard let object = value as? [String: Any] else { return nil }
            value = object[part]
        }
        return value
    }

    private func stringValue(_ value: Any) -> String {
        switch value {
        case let value as String: return value
        case let value as Bool: return value ? "true" : "false"
        case let value as Int: return String(value)
        case let value as Double: return String(value)
        default: return String(describing: value)
        }
    }

    private func boolValue(_ value: Any?) -> Bool {
        if let value = value as? Bool { return value }
        if let value = value as? String { return value.lowercased() == "true" }
        return false
    }

    private func wireType(_ type: ToolboxParameterType) -> String {
        switch type {
        case .string: return "string"
        case .boolean: return "boolean"
        case .integer: return "integer"
        case .object: return "object"
        }
    }

    // MARK: - Definition & output helpers

    private func decodeDefinition(from raw: Any?) throws -> ToolboxDefinition {
        let object: Any
        if let dictionary = raw as? [String: Any] {
            object = dictionary
        } else if let text = raw as? String,
            let data = text.data(using: .utf8),
            let value = try? JSONSerialization.jsonObject(with: data)
        {
            object = value
        } else {
            throw ToolboxRuntimeError(message: "definition 必须是 JSON 对象。")
        }
        guard JSONSerialization.isValidJSONObject(object),
            let data = try? JSONSerialization.data(withJSONObject: object)
        else {
            throw ToolboxRuntimeError(message: "definition 不是合法 JSON。")
        }
        do {
            return try JSONDecoder().decode(ToolboxDefinition.self, from: data)
        } catch {
            throw ToolboxRuntimeError(message: "工具定义无法解析：\(error.localizedDescription)")
        }
    }

    private func prettyJSON(_ tool: ToolboxDefinition) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? encoder.encode(tool),
            let text = String(data: data, encoding: .utf8)
        else { return tool.id }
        return text
    }

    private func humanPreview(_ tool: ToolboxDefinition) -> String {
        let inputs =
            tool.parameters.isEmpty
            ? "无"
            : tool.parameters.map { parameter in
                "\(parameter.name): \(parameter.type.rawValue)\(parameter.required ? "（必填）" : "")"
            }.joined(separator: "、")
        let steps =
            tool.steps.isEmpty
            ? "无"
            : tool.steps.enumerated().map { index, step in
                "\(index + 1). \(step.operation) \(step.arguments)"
            }.joined(separator: "\n")
        return "\(tool.title)\n\(tool.summary)\n\n输入：\(inputs)\n步骤：\n\(steps)"
    }

    private func result(_ call: ChatToolCall, _ content: String) -> ChatToolResult {
        ChatToolResult(callID: call.id, content: content)
    }
}

struct ToolboxRuntimeError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}
