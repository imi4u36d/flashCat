// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCat
@testable import FlashCatCore

@MainActor
final class WorkspaceToolRunnerTests: XCTestCase {
    private var root: URL!
    private var outside: URL!

    override func setUpWithError() throws {
        let base = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-tools-\(UUID().uuidString)", isDirectory: true)
        root = base.appendingPathComponent("project", isDirectory: true)
        outside = base.appendingPathComponent("outside", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        try "hello flashCat\nsecond line".write(
            to: root.appendingPathComponent("README.md"), atomically: true, encoding: .utf8)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root.deletingLastPathComponent())
    }

    private func runner(approve: Bool = true) -> WorkspaceToolRunner {
        WorkspaceToolRunner(rootPath: root.path) { _ in approve }
    }

    private func call(_ name: String, _ json: String) -> ChatToolCall {
        ChatToolCall(id: UUID().uuidString, name: name, arguments: json)
    }

    func testListReadAndSearch() async throws {
        try "searchable needle".write(
            to: root.appendingPathComponent("note.txt"), atomically: true, encoding: .utf8)
        let runner = runner()

        let list = await runner.execute(call("fs.list", #"{"path":"."}"#))
        XCTAssertTrue(list.content.contains("README.md"))
        XCTAssertTrue(list.content.contains("note.txt"))

        let read = await runner.execute(call("fs.read", #"{"path":"README.md"}"#))
        XCTAssertTrue(read.content.contains("hello flashCat"))
        XCTAssertTrue(read.content.contains("second line"))

        let search = await runner.execute(
            call("fs.search", #"{"query":"needle","path":"."}"#))
        XCTAssertTrue(search.content.contains("note.txt:1"))
    }

    func testWriteRequiresApprovalAndDenialKeepsFile() async throws {
        let allowed = await runner(approve: true).execute(
            call("fs.write", #"{"path":"new.txt","content":"written"}"#))
        XCTAssertTrue(allowed.content.contains("已写入"))
        XCTAssertEqual(
            try String(contentsOf: root.appendingPathComponent("new.txt"), encoding: .utf8),
            "written")

        let denied = await runner(approve: false).execute(
            call("fs.write", #"{"path":"new.txt","content":"blocked"}"#))
        XCTAssertTrue(denied.content.contains("用户拒绝"))
        XCTAssertEqual(
            try String(contentsOf: root.appendingPathComponent("new.txt"), encoding: .utf8),
            "written")
    }

    func testPathEscapeIsRejected() async {
        let runner = runner()
        let read = await runner.execute(call("fs.read", #"{"path":"../outside/secret.txt"}"#))
        XCTAssertTrue(read.content.contains("越出工作目录"))

        try? "secret".write(
            to: outside.appendingPathComponent("secret.txt"), atomically: true, encoding: .utf8)
        let absolute = await runner.execute(
            call("fs.read", #"{"path":"/etc/passwd"}"#))
        XCTAssertTrue(absolute.content.contains("文件不存在"))
    }

    func testApprovalContinuationResumesOnce() async {
        let store = ChatSessionStore()
        let request = ToolApprovalRequest(
            toolName: "fs.write", path: "a.txt", summary: "写入", preview: "+ a")
        let task = Task { @MainActor in await store.requestToolApproval(request) }
        while store.pendingToolApproval == nil {
            await Task.yield()
        }
        XCTAssertEqual(store.pendingToolApproval?.id, request.id)
        store.resolveToolApproval(true)
        let approved = await task.value
        XCTAssertTrue(approved)
        XCTAssertNil(store.pendingToolApproval)
    }

    func testDeleteApprovalCarriesImpactAndUsesDeleteKind() async throws {
        var captured: ToolApprovalRequest?
        let runner = WorkspaceToolRunner(rootPath: root.path) { request in
            captured = request
            return false
        }

        let result = await runner.execute(call("fs.delete", #"{"path":"README.md"}"#))

        XCTAssertTrue(result.content.contains("用户拒绝删除"))
        XCTAssertEqual(captured?.kind, .fileDelete)
        XCTAssertTrue(captured?.note?.contains("无法撤销") == true)
        XCTAssertTrue(captured?.note?.contains("行") == true)
        XCTAssertTrue(
            FileManager.default.fileExists(
                atPath: root.appendingPathComponent("README.md").path))
    }

    func testSymlinkEscapeIsRejected() async throws {
        try "secret".write(
            to: outside.appendingPathComponent("secret.txt"), atomically: true, encoding: .utf8)
        try FileManager.default.createSymbolicLink(
            at: root.appendingPathComponent("link"), withDestinationURL: outside)

        let result = await runner().execute(
            call("fs.read", #"{"path":"link/secret.txt"}"#))
        XCTAssertTrue(result.content.contains("越出工作目录"))
    }
}
