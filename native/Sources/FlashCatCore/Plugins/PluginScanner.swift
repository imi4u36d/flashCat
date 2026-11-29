// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// 启动扫描器：只读每个插件目录里的 `plugin.json`，把解析失败、
/// 校验失败和未知能力都收成 issue，绝不让单个坏包挡住其余插件或 App 启动。
package enum PluginScanner {
    package static let manifestName = "plugin.json"
    package static let maximumManifestBytes = 2 * 1024 * 1024

    package static func scan(
        roots: [PluginRoot], fileManager: FileManager = .default
    ) -> PluginScanReport {
        var packagesByID: [String: PluginPackage] = [:]
        var order: [String] = []
        var issues: [PluginIssue] = []

        for root in roots {
            for directory in directories(in: root, fileManager: fileManager, issues: &issues) {
                let manifestURL = directory.appendingPathComponent(manifestName)
                guard fileManager.fileExists(atPath: manifestURL.path) else {
                    issues.append(
                        PluginIssue(
                            directory: directory, message: "缺少 \(manifestName)",
                            severity: .warning))
                    continue
                }
                do {
                    let data = try Data(contentsOf: manifestURL, options: [.mappedIfSafe])
                    guard data.count <= maximumManifestBytes else {
                        issues.append(
                            PluginIssue(
                                directory: directory,
                                message: "\(manifestName) 超过 \(maximumManifestBytes / 1024) KB",
                                severity: .error))
                        continue
                    }
                    let decoder = JSONDecoder()
                    decoder.dateDecodingStrategy = .iso8601
                    let manifest = try decoder.decode(PluginManifest.self, from: data)
                    let validation = PluginManifestValidator.validate(manifest)
                    for warning in validation.warnings {
                        issues.append(
                            PluginIssue(
                                directory: directory, message: warning, severity: .warning))
                    }
                    guard validation.errors.isEmpty else {
                        for error in validation.errors {
                            issues.append(
                                PluginIssue(
                                    directory: directory, message: error, severity: .error))
                        }
                        continue
                    }
                    let package = PluginPackage(
                        manifest: manifest, directory: directory, origin: root.origin)
                    if packagesByID[manifest.id] != nil {
                        issues.append(
                            PluginIssue(
                                directory: directory,
                                message: "插件 id \(manifest.id) 重复，后扫描到的包覆盖前一个",
                                severity: .warning))
                    } else {
                        order.append(manifest.id)
                    }
                    packagesByID[manifest.id] = package
                } catch let error as DecodingError {
                    issues.append(
                        PluginIssue(
                            directory: directory,
                            message: "\(manifestName) 解析失败：\(describe(error))",
                            severity: .error))
                } catch {
                    issues.append(
                        PluginIssue(
                            directory: directory,
                            message: "读取 \(manifestName) 失败：\(error.localizedDescription)",
                            severity: .error))
                }
            }
        }

        return PluginScanReport(
            packages: order.compactMap { packagesByID[$0] }, issues: issues)
    }

    private static func directories(
        in root: PluginRoot, fileManager: FileManager, issues: inout [PluginIssue]
    ) -> [URL] {
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: root.url.path, isDirectory: &isDirectory) else {
            return []
        }
        guard isDirectory.boolValue else {
            issues.append(
                PluginIssue(
                    directory: root.url, message: "插件根目录不是文件夹", severity: .error))
            return []
        }
        do {
            let children = try fileManager.contentsOfDirectory(
                at: root.url,
                includingPropertiesForKeys: [.isDirectoryKey],
                options: [.skipsHiddenFiles])
            return children.filter { child in
                (try? child.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true
            }.sorted {
                $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent)
                    == .orderedAscending
            }
        } catch {
            issues.append(
                PluginIssue(
                    directory: root.url,
                    message: "无法读取插件目录：\(error.localizedDescription)",
                    severity: .error))
            return []
        }
    }

    /// JSONDecoder 的默认文案对用户没有信息量；这里把出错字段路径拼出来，
    /// 插件作者看设置页就能定位到是哪一行。
    private static func describe(_ error: DecodingError) -> String {
        switch error {
        case .keyNotFound(let key, let context):
            return "缺少字段 \(key.stringValue)\(path(context.codingPath))"
        case .typeMismatch(let type, let context):
            return "字段类型应为 \(type)\(path(context.codingPath))"
        case .valueNotFound(let type, let context):
            return "缺少值 \(type)\(path(context.codingPath))"
        case .dataCorrupted(let context):
            return "数据损坏\(path(context.codingPath))：\(context.debugDescription)"
        @unknown default:
            return error.localizedDescription
        }
    }

    private static func path(_ codingPath: [CodingKey]) -> String {
        guard !codingPath.isEmpty else { return "" }
        return "（" + codingPath.map(\.stringValue).joined(separator: ".") + "）"
    }
}
