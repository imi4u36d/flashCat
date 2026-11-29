// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

enum ToolApprovalKind: Equatable {
    case fileWrite
    case fileDelete
    case toolbox
}

/// 一次写盘 / 工具箱改动的审批请求。`preview` 是给用户看的摘要，
/// 不是发给模型的；模型只看到最终的工具结果。
struct ToolApprovalRequest: Identifiable {
    let id = UUID()
    let toolName: String
    let path: String
    let summary: String
    let preview: String
    var kind: ToolApprovalKind = .fileWrite
    var title: String?
    var confirmTitle: String?
    var note: String?
}

struct WorkspaceEntry: Sendable {
    let name: String
    let path: String
    let isDirectory: Bool
    let size: Int

    var ext: String {
        let value = (name as NSString).pathExtension.lowercased()
        return value.isEmpty ? "other" : value
    }
}

struct WorkspaceReadError: Error {
    let message: String
}

/// 工作目录文件工具的执行器。所有路径先规范化并锁在工作目录内；读取自动执行，
/// 写入先走审批闭包。工具结果是纯文本，由模型继续消化。
@MainActor
struct WorkspaceToolRunner {
    static let toolNames: Set<String> = [
        "fs.list", "fs.read", "fs.search", "fs.write", "fs.copy", "fs.move", "fs.mkdir",
        "fs.delete", "fs.stat",
    ]
    static let maximumRounds = 8

    let rootPath: String
    let approve: (ToolApprovalRequest) async -> Bool
    private let fileManager: FileManager

    init(
        rootPath: String, fileManager: FileManager = .default,
        approve: @escaping (ToolApprovalRequest) async -> Bool
    ) {
        self.rootPath = rootPath
        self.fileManager = fileManager
        self.approve = approve
    }

    var rootURL: URL {
        URL(fileURLWithPath: rootPath, isDirectory: true).standardizedFileURL
    }

    var isUsable: Bool {
        var isDirectory: ObjCBool = false
        return fileManager.fileExists(atPath: rootURL.path, isDirectory: &isDirectory)
            && isDirectory.boolValue
    }

    // MARK: - Schema

    static func schema() -> ChatToolSchema {
        ChatToolSchema([
            tool(
                name: "fs.list", description: "列出工作目录内某个目录的文件与子目录。路径相对工作目录，省略时为根目录。",
                properties: [
                    "path": [
                        "type": "string",
                        "description": "相对工作目录的目录路径，例如 Sources/FlashCat；省略为 .",
                    ]
                ], required: []),
            tool(
                name: "fs.read", description: "读取工作目录内的 UTF-8 文本文件。大文件会截断。",
                properties: [
                    "path": [
                        "type": "string",
                        "description": "相对工作目录的文件路径，例如 README.md",
                    ]
                ], required: ["path"]),
            tool(
                name: "fs.search", description: "在工作目录内递归搜索文本，返回文件、行号与命中行。",
                properties: [
                    "query": ["type": "string", "description": "要搜索的文本，不区分大小写"],
                    "path": ["type": "string", "description": "相对工作目录的搜索起点，省略为 ."],
                ], required: ["query"]),
            tool(
                name: "fs.write", description: "写入或覆盖工作目录内的文本文件。执行前会请用户确认 diff。",
                properties: [
                    "path": ["type": "string", "description": "相对工作目录的文件路径"],
                    "content": ["type": "string", "description": "完整的新文件内容"],
                ], required: ["path", "content"]),
        ])
    }

    private static func tool(
        name: String, description: String,
        properties: [String: Any], required: [String]
    ) -> [String: Any] {
        [
            "type": "function",
            "function": [
                "name": name,
                "description": description,
                "parameters": [
                    "type": "object",
                    "properties": properties,
                    "required": required,
                ],
            ],
        ]
    }

    // MARK: - Execute

    func execute(_ call: ChatToolCall) async -> ChatToolResult {
        guard let arguments = call.object else {
            return result(call, "工具参数不是合法 JSON。")
        }
        switch call.name {
        case "fs.list":
            return list(call, arguments: arguments)
        case "fs.read":
            return read(call, arguments: arguments)
        case "fs.search":
            return search(call, arguments: arguments)
        case "fs.write":
            return await write(call, arguments: arguments)
        case "fs.copy":
            return await copy(call, arguments: arguments)
        case "fs.move":
            return await move(call, arguments: arguments)
        case "fs.mkdir":
            return await mkdir(call, arguments: arguments)
        case "fs.delete":
            return await delete(call, arguments: arguments)
        case "fs.stat":
            return stat(call, arguments: arguments)
        default:
            return result(call, "未知工具：\(call.name)。")
        }
    }

    /// 配方循环用的结构化目录列表。只读，不触发审批。
    func listEntries(at raw: String) -> Result<[WorkspaceEntry], WorkspaceReadError> {
        guard let directory = resolve(raw) else {
            return .failure(WorkspaceReadError(message: "路径越出工作目录，已拒绝。"))
        }
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: directory.path, isDirectory: &isDirectory),
            isDirectory.boolValue
        else {
            return .failure(WorkspaceReadError(message: "目录不存在：\(displayPath(directory))"))
        }
        guard
            let entries = try? fileManager.contentsOfDirectory(
                at: directory,
                includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey],
                options: [.skipsHiddenFiles])
        else {
            return .failure(WorkspaceReadError(message: "无法读取目录：\(displayPath(directory))"))
        }
        let result: [WorkspaceEntry] = entries.compactMap { url in
            let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
            return WorkspaceEntry(
                name: url.lastPathComponent,
                path: displayPath(url),
                isDirectory: values?.isDirectory == true,
                size: values?.fileSize ?? 0)
        }
        .sorted { lhs, rhs in
            if lhs.isDirectory != rhs.isDirectory { return lhs.isDirectory }
            return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
        }
        return .success(result)
    }

    private func list(_ call: ChatToolCall, arguments: [String: Any]) -> ChatToolResult {
        guard let directory = resolve(arguments["path"] as? String ?? ".") else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: directory.path, isDirectory: &isDirectory),
            isDirectory.boolValue
        else {
            return result(call, "目录不存在：\(displayPath(directory))")
        }
        guard
            let entries = try? fileManager.contentsOfDirectory(
                at: directory,
                includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey],
                options: [])
        else {
            return result(call, "无法读取目录：\(displayPath(directory))")
        }

        let sorted = entries.sorted { lhs, rhs in
            let leftDirectory =
                (try? lhs.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
            let rightDirectory =
                (try? rhs.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
            if leftDirectory != rightDirectory { return leftDirectory }
            return lhs.lastPathComponent.localizedStandardCompare(rhs.lastPathComponent)
                == .orderedAscending
        }
        var lines = ["目录 \(displayPath(directory))"]
        for entry in sorted.prefix(200) {
            let isDir = (try? entry.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
            if isDir {
                lines.append("[dir]  \(entry.lastPathComponent)/")
            } else {
                let size = (try? entry.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                lines.append("[file] \(entry.lastPathComponent)  \(formatBytes(size))")
            }
        }
        if sorted.count > 200 { lines.append("… 还有 \(sorted.count - 200) 项") }
        return result(call, lines.joined(separator: "\n"))
    }

    private func read(_ call: ChatToolCall, arguments: [String: Any]) -> ChatToolResult {
        guard let raw = arguments["path"] as? String, !raw.trimmingCharacters(in: .whitespaces).isEmpty
        else {
            return result(call, "fs.read 需要 path 参数。")
        }
        guard let url = resolve(raw) else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: url.path, isDirectory: &isDirectory),
            !isDirectory.boolValue
        else {
            return result(call, "文件不存在：\(displayPath(url))")
        }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size <= 1_000_000 else {
            return result(call, "文件太大（\(formatBytes(size))），拒绝读取；请先缩小范围。")
        }
        guard let text = try? String(contentsOf: url, encoding: .utf8) else {
            return result(call, "无法以 UTF-8 读取 \(displayPath(url))，可能是二进制文件。")
        }
        let lineCount = text.split(separator: "\n", omittingEmptySubsequences: false).count
        let clipped = text.count > 80_000 ? String(text.prefix(80_000)) + "\n…（已截断）" : text
        return result(
            call,
            "文件 \(displayPath(url)) · \(lineCount) 行 · \(formatBytes(size))\n\n\(clipped)")
    }

    private func search(_ call: ChatToolCall, arguments: [String: Any]) -> ChatToolResult {
        guard let query = arguments["query"] as? String,
            !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            return result(call, "fs.search 需要 query 参数。")
        }
        let start = resolve(arguments["path"] as? String ?? ".") ?? rootURL
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: start.path, isDirectory: &isDirectory) else {
            return result(call, "搜索起点不存在：\(displayPath(start))")
        }
        guard isDirectory.boolValue else {
            return read(call, arguments: ["path": displayPath(start)])
        }
        guard
            let enumerator = fileManager.enumerator(
                at: start,
                includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey, .isSymbolicLinkKey],
                options: [.skipsHiddenFiles, .skipsPackageDescendants])
        else {
            return result(call, "无法遍历 \(displayPath(start))")
        }

        let ignored: Set<String> = [
            ".git", "node_modules", ".build", "DerivedData", "Pods", "venv", ".venv", "dist",
        ]
        var matches: [String] = []
        var visited = 0
        for case let url as URL in enumerator {
            if Task.isCancelled { break }
            visited += 1
            if visited > 2_500 { break }
            let values = try? url.resourceValues(
                forKeys: [.isDirectoryKey, .fileSizeKey, .isSymbolicLinkKey])
            if values?.isSymbolicLink == true {
                if values?.isDirectory == true {
                    enumerator.skipDescendants()
                }
                continue
            }
            let isDir = values?.isDirectory == true
            if isDir {
                if ignored.contains(url.lastPathComponent) {
                    enumerator.skipDescendants()
                }
                continue
            }
            let size = values?.fileSize ?? 0
            guard size <= 1_000_000 else { continue }
            guard let text = try? String(contentsOf: url, encoding: .utf8) else { continue }
            for (index, line) in text.split(separator: "\n", omittingEmptySubsequences: false)
                .enumerated()
            {
                guard line.localizedCaseInsensitiveContains(query) else { continue }
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                matches.append("\(displayPath(url)):\(index + 1): \(trimmed.prefix(220))")
                if matches.count >= 40 { break }
            }
            if matches.count >= 40 { break }
        }
        guard !matches.isEmpty else {
            return result(call, "在 \(displayPath(start)) 下没有找到「\(query)」。")
        }
        return result(
            call,
            "搜索「\(query)」命中 \(matches.count) 条：\n" + matches.joined(separator: "\n"))
    }

    private func write(_ call: ChatToolCall, arguments: [String: Any]) async -> ChatToolResult {
        guard let raw = arguments["path"] as? String, !raw.trimmingCharacters(in: .whitespaces).isEmpty
        else {
            return result(call, "fs.write 需要 path 参数。")
        }
        guard let content = arguments["content"] as? String else {
            return result(call, "fs.write 需要 content 参数。")
        }
        guard content.utf8.count <= 1_000_000 else {
            return result(call, "新内容太大（\(formatBytes(content.utf8.count))），拒绝写入。")
        }
        guard let url = resolve(raw) else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        var isDirectory: ObjCBool = false
        if fileManager.fileExists(atPath: url.path, isDirectory: &isDirectory), isDirectory.boolValue {
            return result(call, "目标是目录，不能写入：\(displayPath(url))")
        }
        let old = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        let summary =
            old.isEmpty
            ? "新建文件 · \(formatBytes(content.utf8.count))"
            : "覆盖文件 · \(formatBytes(old.utf8.count)) → \(formatBytes(content.utf8.count))"
        let request = ToolApprovalRequest(
            toolName: call.name, path: displayPath(url), summary: summary,
            preview: diffPreview(old: old, new: content, path: displayPath(url)))
        let approved = await approve(request)
        guard approved else {
            return result(call, "用户拒绝写入 \(displayPath(url))。文件没有修改；不要重复请求，先向用户说明。")
        }
        do {
            try fileManager.createDirectory(
                at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try content.write(to: url, atomically: true, encoding: .utf8)
            return result(
                call,
                "已写入 \(displayPath(url))（\(formatBytes(content.utf8.count))，\(lineCount(content)) 行）。")
        } catch {
            return result(call, "写入失败：\(error.localizedDescription)")
        }
    }

    private func copy(_ call: ChatToolCall, arguments: [String: Any]) async -> ChatToolResult {
        guard let sourceRaw = arguments["source"] as? String,
            let destinationRaw = arguments["destination"] as? String,
            !sourceRaw.isEmpty, !destinationRaw.isEmpty
        else {
            return result(call, "fs.copy 需要 source 与 destination 参数。")
        }
        guard let source = resolve(sourceRaw), let destination = resolve(destinationRaw) else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        guard fileManager.fileExists(atPath: source.path) else {
            return result(call, "源路径不存在：\(displayPath(source))")
        }
        guard !fileManager.fileExists(atPath: destination.path) else {
            return result(call, "目标已存在，不覆盖：\(displayPath(destination))")
        }
        let summary = "复制 \(displayPath(source)) → \(displayPath(destination))"
        let approved = await approve(
            ToolApprovalRequest(
                toolName: call.name, path: displayPath(destination), summary: summary,
                preview: summary))
        guard approved else {
            return result(call, "用户拒绝复制到 \(displayPath(destination))。")
        }
        do {
            try fileManager.createDirectory(
                at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            try fileManager.copyItem(at: source, to: destination)
            return result(call, "已复制到 \(displayPath(destination))。")
        } catch {
            return result(call, "复制失败：\(error.localizedDescription)")
        }
    }

    private func move(_ call: ChatToolCall, arguments: [String: Any]) async -> ChatToolResult {
        guard let sourceRaw = arguments["source"] as? String,
            let destinationRaw = arguments["destination"] as? String,
            !sourceRaw.isEmpty, !destinationRaw.isEmpty
        else {
            return result(call, "fs.move 需要 source 与 destination 参数。")
        }
        guard let source = resolve(sourceRaw), let destination = resolve(destinationRaw) else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        guard fileManager.fileExists(atPath: source.path) else {
            return result(call, "源路径不存在：\(displayPath(source))")
        }
        guard !fileManager.fileExists(atPath: destination.path) else {
            return result(call, "目标已存在，不覆盖：\(displayPath(destination))")
        }
        let summary = "移动 \(displayPath(source)) → \(displayPath(destination))"
        let approved = await approve(
            ToolApprovalRequest(
                toolName: call.name, path: displayPath(destination), summary: summary,
                preview: summary))
        guard approved else {
            return result(call, "用户拒绝移动到 \(displayPath(destination))。")
        }
        do {
            try fileManager.createDirectory(
                at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            try fileManager.moveItem(at: source, to: destination)
            return result(call, "已移动到 \(displayPath(destination))。")
        } catch {
            return result(call, "移动失败：\(error.localizedDescription)")
        }
    }

    private func mkdir(_ call: ChatToolCall, arguments: [String: Any]) async -> ChatToolResult {
        guard let raw = arguments["path"] as? String, !raw.isEmpty else {
            return result(call, "fs.mkdir 需要 path 参数。")
        }
        guard let url = resolve(raw) else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        var isDirectory: ObjCBool = false
        if fileManager.fileExists(atPath: url.path, isDirectory: &isDirectory) {
            if isDirectory.boolValue {
                return result(call, "目录已存在：\(displayPath(url))")
            }
            return result(call, "同名文件已存在：\(displayPath(url))")
        }
        let approved = await approve(
            ToolApprovalRequest(
                toolName: call.name, path: displayPath(url), summary: "创建目录",
                preview: "创建目录 \(displayPath(url))"))
        guard approved else { return result(call, "用户拒绝创建目录。") }
        do {
            try fileManager.createDirectory(at: url, withIntermediateDirectories: true)
            return result(call, "已创建目录 \(displayPath(url))。")
        } catch {
            return result(call, "创建目录失败：\(error.localizedDescription)")
        }
    }

    private func delete(_ call: ChatToolCall, arguments: [String: Any]) async -> ChatToolResult {
        guard let raw = arguments["path"] as? String, !raw.isEmpty else {
            return result(call, "fs.delete 需要 path 参数。")
        }
        guard let url = resolve(raw), url.path != rootURL.path else {
            return result(call, "不能删除工作目录本身。")
        }
        guard fileManager.fileExists(atPath: url.path) else {
            return result(call, "路径不存在：\(displayPath(url))")
        }
        var isDirectory: ObjCBool = false
        _ = fileManager.fileExists(atPath: url.path, isDirectory: &isDirectory)
        let recursive: Bool
        if let value = arguments["recursive"] as? Bool {
            recursive = value
        } else if let value = arguments["recursive"] as? String {
            recursive = value.lowercased() == "true"
        } else {
            recursive = false
        }
        if isDirectory.boolValue, !recursive {
            let children = (try? fileManager.contentsOfDirectory(atPath: url.path)) ?? []
            guard children.isEmpty else {
                return result(call, "目录非空；需要 recursive=true 才能删除：\(displayPath(url))")
            }
        }
        var preview = "删除 \(displayPath(url))"
        let children =
            isDirectory.boolValue
            ? (try? fileManager.contentsOfDirectory(atPath: url.path)) ?? []
            : []
        let note: String
        if isDirectory.boolValue {
            preview += "\n目录内 \(children.count) 项"
            preview += "\n" + children.prefix(20).map { "  \($0)" }.joined(separator: "\n")
            note = "将删除这个目录及其中 \(children.count) 项内容，无法撤销。"
        } else {
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            let lines = (try? String(contentsOf: url, encoding: .utf8)).map(lineCount) ?? 0
            if lines > 0 {
                note = "将删除这个文件（\(formatBytes(size))，\(lines) 行），无法撤销。"
            } else {
                note = "将删除这个文件（\(formatBytes(size))），无法撤销。"
            }
        }
        guard
            await approve(
                ToolApprovalRequest(
                    toolName: call.name, path: displayPath(url),
                    summary: isDirectory.boolValue ? "删除目录" : "删除文件",
                    preview: preview, kind: .fileDelete, note: note))
        else {
            return result(call, "用户拒绝删除 \(displayPath(url))。")
        }
        do {
            try fileManager.removeItem(at: url)
            return result(call, "已删除 \(displayPath(url))。")
        } catch {
            return result(call, "删除失败：\(error.localizedDescription)")
        }
    }

    private func stat(_ call: ChatToolCall, arguments: [String: Any]) -> ChatToolResult {
        guard let raw = arguments["path"] as? String, !raw.isEmpty else {
            return result(call, "fs.stat 需要 path 参数。")
        }
        guard let url = resolve(raw) else {
            return result(call, "路径越出工作目录，已拒绝。")
        }
        guard fileManager.fileExists(atPath: url.path) else {
            return result(call, "路径不存在：\(displayPath(url))")
        }
        let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey])
        let kind = values?.isDirectory == true ? "目录" : "文件"
        let size = values?.fileSize ?? 0
        let date =
            values?.contentModificationDate.map {
                ISO8601DateFormatter().string(from: $0)
            } ?? "—"
        return result(
            call,
            "\(displayPath(url)) · \(kind) · \(formatBytes(size)) · \(date)")
    }

    // MARK: - Paths

    /// 所有工具路径都相对工作目录。绝对路径也按相对处理，任何 `..` 逃逸在
    /// 规范化后被前缀检查挡住；已存在的符号链接再解析一次。
    private func resolve(_ raw: String) -> URL? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var relative = text.isEmpty ? "." : text
        while relative.hasPrefix("/") { relative.removeFirst() }
        guard !relative.isEmpty else { return nil }
        let candidate = URL(fileURLWithPath: relative, relativeTo: rootURL).standardizedFileURL
        let root = rootURL
        guard isInside(candidate, root: root) else { return nil }

        let canonicalRoot = root.resolvingSymlinksInPath().standardizedFileURL
        let canonical =
            candidate.resolvingSymlinksInPath().standardizedFileURL
        guard isInside(canonical, root: canonicalRoot) else { return nil }
        return candidate
    }

    private func isInside(_ url: URL, root: URL) -> Bool {
        let path = url.standardizedFileURL.path
        let rootPath = root.standardizedFileURL.path
        return path == rootPath || path.hasPrefix(rootPath + "/")
    }

    private func displayPath(_ url: URL) -> String {
        let root = rootURL.path
        let path = url.standardizedFileURL.path
        guard path != root else { return "." }
        guard path.hasPrefix(root + "/") else { return url.lastPathComponent }
        return String(path.dropFirst(root.count + 1))
    }

    // MARK: - Helpers

    private func result(_ call: ChatToolCall, _ content: String) -> ChatToolResult {
        ChatToolResult(callID: call.id, content: content)
    }

    private func formatBytes(_ value: Int) -> String {
        if value < 1_024 { return "\(value) B" }
        if value < 1_048_576 { return String(format: "%.1f KB", Double(value) / 1_024) }
        return String(format: "%.1f MB", Double(value) / 1_048_576)
    }

    private func lineCount(_ text: String) -> Int {
        text.split(separator: "\n", omittingEmptySubsequences: false).count
    }

    /// 给审批弹层看的简要 diff：公共前后缀之外的变化行，最多各 24 行。
    private func diffPreview(old: String, new: String, path: String) -> String {
        if old == new { return "\(path) 的内容没有变化。" }
        let oldLines = old.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let newLines = new.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var prefix = 0
        while prefix < oldLines.count, prefix < newLines.count,
            oldLines[prefix] == newLines[prefix]
        {
            prefix += 1
        }
        var suffix = 0
        while suffix < oldLines.count - prefix, suffix < newLines.count - prefix,
            oldLines[oldLines.count - 1 - suffix] == newLines[newLines.count - 1 - suffix]
        {
            suffix += 1
        }
        let removed = oldLines[prefix..<(oldLines.count - suffix)]
        let added = newLines[prefix..<(newLines.count - suffix)]
        var lines = [
            "\(path) · 旧 \(oldLines.count) 行 → 新 \(newLines.count) 行",
            "第 \(prefix + 1) 行起：",
        ]
        lines.append(contentsOf: removed.prefix(24).map { "- \($0)" })
        if removed.count > 24 { lines.append("… 还有 \(removed.count - 24) 行删除") }
        lines.append(contentsOf: added.prefix(24).map { "+ \($0)" })
        if added.count > 24 { lines.append("… 还有 \(added.count - 24) 行新增") }
        return lines.joined(separator: "\n")
    }
}
