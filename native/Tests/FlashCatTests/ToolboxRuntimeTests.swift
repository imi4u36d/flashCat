// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation
import XCTest

@testable import FlashCat
@testable import FlashCatCore
@testable import FlashCatKit

@MainActor
final class ToolboxRuntimeTests: XCTestCase {
    private var directory: URL!
    private var root: URL!
    private var seeds: [ToolboxDefinition] = []
    private var seedVersion = ""

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-toolbox-\(UUID().uuidString)", isDirectory: true)
        root = directory.appendingPathComponent("project", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let fixture = try PluginFixtures.toolboxSeed()
        seeds = fixture.seeds
        seedVersion = fixture.version
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    private func makeStore() -> ToolboxStore {
        ToolboxStore(
            fileURL: directory.appendingPathComponent("tools.json"),
            seeds: seeds, seedVersion: seedVersion)
    }

    func testRecipeFiltersAndMovesFilesWithOneBatchApproval() async throws {
        let input = root.appendingPathComponent("in", isDirectory: true)
        try FileManager.default.createDirectory(at: input, withIntermediateDirectories: true)
        try "a".write(to: input.appendingPathComponent("a.txt"), atomically: true, encoding: .utf8)
        try "b".write(to: input.appendingPathComponent("b.md"), atomically: true, encoding: .utf8)
        try "c".write(to: input.appendingPathComponent("c.png"), atomically: true, encoding: .utf8)

        let store = makeStore()
        let definition = ToolboxDefinition(
            id: "", title: "按扩展名归档",
            summary: "把文本文件按扩展名移到子目录。",
            parameters: [
                ToolboxParameter(name: "folder", required: true),
                ToolboxParameter(name: "dryRun", type: .boolean),
            ],
            steps: [
                ToolboxStep(operation: "fs.list", arguments: ["path": "{{folder}}"], output: "files"),
                ToolboxStep(
                    operation: "filter.extensions",
                    arguments: ["from": "files", "extensions": "txt,md"],
                    output: "matched"),
                ToolboxStep(
                    operation: "fs.move",
                    arguments: [
                        "source": "{{item.path}}",
                        "destination": "{{folder}}/{{item.ext}}/{{item.name}}",
                    ],
                    forEach: "matched", output: "moved"),
            ])
        let saved = try store.create(definition)
        var approvals = 0
        let runtime = ToolboxRuntime(rootPath: root.path, store: store) { request in
            approvals += 1
            XCTAssertEqual(request.kind, .fileWrite)
            return true
        }

        let result = await runtime.execute(
            ChatToolCall(
                id: "c1", name: saved.id,
                arguments: #"{"folder":"in","dryRun":false}"#))

        XCTAssertTrue(result.content.contains("已移动"), result.content)
        XCTAssertEqual(approvals, 1)
        XCTAssertTrue(FileManager.default.fileExists(atPath: input.appendingPathComponent("txt/a.txt").path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: input.appendingPathComponent("md/b.md").path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: input.appendingPathComponent("c.png").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: input.appendingPathComponent("a.txt").path))
    }

    func testRecipeDryRunSkipsWritesAndApproval() async throws {
        let input = root.appendingPathComponent("in", isDirectory: true)
        try FileManager.default.createDirectory(at: input, withIntermediateDirectories: true)
        try "a".write(to: input.appendingPathComponent("a.txt"), atomically: true, encoding: .utf8)

        let store = makeStore()
        let saved = try store.create(
            ToolboxDefinition(
                id: "", title: "预览归档", summary: "只预览。",
                parameters: [
                    ToolboxParameter(name: "folder", required: true),
                    ToolboxParameter(name: "dryRun", type: .boolean),
                ],
                steps: [
                    ToolboxStep(operation: "fs.list", arguments: ["path": "{{folder}}"], output: "files"),
                    ToolboxStep(
                        operation: "fs.move",
                        arguments: [
                            "source": "{{item.path}}",
                            "destination": "{{folder}}/{{item.ext}}/{{item.name}}",
                        ],
                        forEach: "files"),
                ]))
        var approvals = 0
        let runtime = ToolboxRuntime(rootPath: root.path, store: store) { _ in
            approvals += 1
            return true
        }
        let result = await runtime.execute(
            ChatToolCall(
                id: "c1", name: saved.id,
                arguments: #"{"folder":"in","dryRun":true}"#))

        XCTAssertTrue(result.content.contains("预览"), result.content)
        XCTAssertEqual(approvals, 0)
        XCTAssertTrue(FileManager.default.fileExists(atPath: input.appendingPathComponent("a.txt").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: input.appendingPathComponent("txt").path))
    }

    func testMetaCreatePublishesToolForNextRound() async throws {
        let store = makeStore()
        var approvals = 0
        let runtime = ToolboxRuntime(rootPath: root.path, store: store) { request in
            approvals += 1
            XCTAssertEqual(request.kind, .toolbox)
            return true
        }
        let definition: [String: Any] = [
            "id": "todo",
            "title": "找 TODO",
            "summary": "在当前目录搜索 TODO。",
            "parameters": [["name": "path", "type": "string"]],
            "steps": [
                [
                    "operation": "fs.search",
                    "arguments": ["query": "TODO", "path": "{{path}}"],
                    "output": "hits",
                ]
            ],
        ]
        let arguments = try String(
            data: JSONSerialization.data(withJSONObject: ["definition": definition]),
            encoding: .utf8)!

        let result = await runtime.execute(
            ChatToolCall(id: "c1", name: "tool.create", arguments: arguments))

        XCTAssertTrue(result.content.contains("已创建"), result.content)
        XCTAssertEqual(approvals, 1)
        XCTAssertNotNil(store.tool(id: "custom.todo"))
        XCTAssertTrue(
            runtime.schema().objects.contains { object in
                (object["function"] as? [String: Any])?["name"] as? String == "custom.todo"
            })
    }
}
