// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatKit
import XCTest

@testable import FlashCatCore

final class ChatHistoryTests: XCTestCase {
    private var directory: URL!
    private var historyPath: String!
    private var conversationPath: String!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-history-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        historyPath = directory.appendingPathComponent("history.json").path
        conversationPath = directory.appendingPathComponent("conversation.json").path
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    func testSaveAndLoadThreadsUpdatesInPlace() {
        let history = ChatHistory(filePath: historyPath)
        let first = [
            ChatMessage(role: "user", content: "第一行\n第二行"),
            ChatMessage(role: "assistant", content: "回答"),
        ]
        history.save(messages: first, threadID: "t1", updatedAt: Date(timeIntervalSince1970: 100))
        history.waitForWrites()

        var threads = history.load()
        XCTAssertEqual(threads.count, 1)
        XCTAssertEqual(threads[0].id, "t1")
        XCTAssertEqual(threads[0].title, "第一行")
        XCTAssertEqual(threads[0].messages.map(\.content), ["第一行\n第二行", "回答"])

        history.save(
            messages: first + [ChatMessage(role: "user", content: "追加")],
            threadID: "t1", updatedAt: Date(timeIntervalSince1970: 200))
        history.waitForWrites()

        threads = history.load()
        XCTAssertEqual(threads.count, 1, "同一 threadID 应原地覆盖")
        XCTAssertEqual(threads[0].messages.count, 3)
        XCTAssertEqual(threads[0].updatedAt.timeIntervalSince1970, 200)
    }

    func testConversationRoundTripAndClear() {
        let store = ConversationStore(filePath: conversationPath)
        let messages = [
            ChatMessage(role: "user", content: "问题"),
            ChatMessage(role: "assistant", content: "回答", reasoning: "思考"),
        ]
        store.save(messages)
        store.waitForWrites()

        XCTAssertEqual(store.load().map(\.content), ["问题", "回答"])
        XCTAssertEqual(store.load().last?.reasoning, "思考")

        store.clear()
        store.waitForWrites()
        XCTAssertTrue(store.load().isEmpty)
    }

    func testPruneLegacyDropsPrefixDuplicates() {
        let history = ChatHistory(filePath: historyPath)
        let short = [
            ChatMessage(role: "user", content: "同一个问题"),
            ChatMessage(role: "assistant", content: "短回答"),
        ]
        let long = short + [ChatMessage(role: "user", content: "继续"), ChatMessage(role: "assistant", content: "长回答")]
        history.save(messages: short, threadID: "short", updatedAt: Date(timeIntervalSince1970: 100))
        history.save(messages: long, threadID: "long", updatedAt: Date(timeIntervalSince1970: 200))
        history.waitForWrites()

        let pruned = history.load(pruneLegacy: true)

        XCTAssertEqual(pruned.map(\.id), ["long"])
    }

    func testDeleteRenameAndPinThreads() {
        let history = ChatHistory(filePath: historyPath)
        history.save(
            messages: [ChatMessage(role: "user", content: "甲")],
            threadID: "a", updatedAt: Date(timeIntervalSince1970: 100))
        history.save(
            messages: [ChatMessage(role: "user", content: "乙")],
            threadID: "b", updatedAt: Date(timeIntervalSince1970: 200))
        history.waitForWrites()

        history.rename(id: "a", title: "改名后的甲")
        history.pin(id: "a", true, at: Date(timeIntervalSince1970: 300))
        history.delete(id: "b")
        history.waitForWrites()

        let threads = history.load()
        XCTAssertEqual(threads.map(\.id), ["a"])
        XCTAssertEqual(threads.first?.title, "改名后的甲")
        XCTAssertEqual(threads.first?.pinnedAt?.timeIntervalSince1970, 300)
    }

    func testAutoTitleFallsBackToPlaceholder() {
        XCTAssertEqual(ChatHistory.autoTitle(messages: []), "未命名对话")
        XCTAssertEqual(
            ChatHistory.autoTitle(messages: [
                ChatMessage(role: "assistant", content: "先说话的是助手"),
                ChatMessage(role: "user", content: "  标题  \n正文"),
            ]),
            "  标题  ")
    }
}

// MARK: - Workspace ownership

extension ChatHistoryTests {
    func testLegacyHistoryWithoutWorkspaceIDDecodesAsGeneral() throws {
        let data = """
            [{"id":"old","title":"旧会话","updatedAt":0,"messages":[{"role":"user","content":"你好"}]}]
            """.data(using: .utf8)!
        try data.write(to: URL(fileURLWithPath: historyPath))

        let history = ChatHistory(filePath: historyPath)
        let thread = try XCTUnwrap(history.load().first)
        XCTAssertEqual(thread.id, "old")
        XCTAssertNil(thread.workspaceID)
        XCTAssertEqual(thread.title, "旧会话")
    }

    func testWorkspaceIDIsPersistedAndInheritedOnLaterSaves() throws {
        let history = ChatHistory(filePath: historyPath)
        history.save(
            messages: [ChatMessage(role: "user", content: "第一句")],
            threadID: "t1", workspaceID: "/tmp/flashCat")
        history.waitForWrites()

        var thread = try XCTUnwrap(ChatHistory(filePath: historyPath).load().first)
        XCTAssertEqual(thread.workspaceID, "/tmp/flashCat")

        history.save(
            messages: [
                ChatMessage(role: "user", content: "第一句"),
                ChatMessage(role: "assistant", content: "回答"),
            ],
            threadID: "t1")
        history.waitForWrites()
        thread = try XCTUnwrap(ChatHistory(filePath: historyPath).load().first)
        XCTAssertEqual(thread.workspaceID, "/tmp/flashCat")

        history.setWorkspace(nil, for: "t1")
        history.waitForWrites()
        thread = try XCTUnwrap(ChatHistory(filePath: historyPath).load().first)
        XCTAssertNil(thread.workspaceID)
    }

    func testToolProtocolDefaultsToNativeAndRoundTripsText() throws {
        let legacy = """
            [{"id":"old","title":"旧工具","updatedAt":0,"messages":[{"role":"assistant","content":"完成","toolCalls":[{"id":"c1","name":"fs.read","arguments":"{}"}],"toolResults":[{"callID":"c1","content":"ok"}]}]}]
            """.data(using: .utf8)!
        try legacy.write(to: URL(fileURLWithPath: historyPath))
        let old = try XCTUnwrap(ChatHistory(filePath: historyPath).load().first)
        XCTAssertEqual(old.messages.first?.toolProtocol, .native)

        let history = ChatHistory(filePath: historyPath)
        history.save(
            messages: [
                ChatMessage(
                    role: "assistant", content: "我看一下",
                    toolCalls: [
                        ChatToolCall(id: "c2", name: "fs.list", arguments: #"{"path":"."}"#)
                    ],
                    toolResults: [ChatToolResult(callID: "c2", content: "README.md")],
                    toolProtocol: .text)
            ],
            threadID: "text")
        history.waitForWrites()

        let thread = try XCTUnwrap(
            ChatHistory(filePath: historyPath).load().first { $0.id == "text" })
        let message = try XCTUnwrap(thread.messages.first)
        XCTAssertEqual(message.toolProtocol, .text)
        XCTAssertEqual(message.toolCalls.map(\.name), ["fs.list"])
    }
}
