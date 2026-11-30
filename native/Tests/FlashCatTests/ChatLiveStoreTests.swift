// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import FlashCatKit
import XCTest

@testable import FlashCat

@MainActor
final class ChatLiveStoreTests: XCTestCase {
    private final class Gate: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<Void, Never>?
        private var opened = false

        func wait() async {
            await withCheckedContinuation { continuation in
                lock.lock()
                if opened {
                    lock.unlock()
                    continuation.resume()
                    return
                }
                self.continuation = continuation
                lock.unlock()
            }
        }

        func open() {
            lock.lock()
            opened = true
            let continuation = self.continuation
            self.continuation = nil
            lock.unlock()
            continuation?.resume()
        }
    }

    private final class GatedChatStream: ChatStreaming, @unchecked Sendable {
        let gate = Gate()
        var lastUsage = ChatUsage()
        var lastToolCalls: [ChatToolCall] = []
        var lastReasoning = "先想一下"

        func send(
            port: Int,
            model: String,
            turns: [ChatTurn],
            options: ChatOptions,
            tools: ChatToolSchema,
            onDelta: @escaping @Sendable (String, Date) -> Void,
            onReasoning: @escaping @Sendable (String, Date) -> Void,
            onUsage: @escaping @Sendable (ChatUsage) -> Void,
            onStatus: @escaping @Sendable (String) -> Void,
            onToolCall: @escaping @Sendable (String, Date) -> Void
        ) async -> Result<String, ChatError> {
            onReasoning("先想一下", Date())
            onDelta("你", Date())
            onDelta("好", Date())
            await gate.wait()
            return .success("你好")
        }

        func cancel() {}
    }

    private func temporaryURL(_ name: String) -> String {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-live-\(UUID().uuidString)-\(name)")
            .path
    }

    private func waitUntil(
        _ timeout: TimeInterval = 3,
        _ condition: () -> Bool
    ) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return condition()
    }

    func testLiveStoreAppendsAndResets() {
        let store = ChatStore.LiveStore()
        store.begin(messageID: "m1")
        store.noteFirstToken(seconds: 0.4)
        store.appendReasoning("想")
        store.appendContent("答")
        XCTAssertEqual(store.messageID, "m1")
        XCTAssertEqual(store.content, "答")
        XCTAssertEqual(store.reasoning, "想")
        XCTAssertEqual(store.firstTokenSeconds, 0.4)
        XCTAssertEqual(store.thinkingSeconds, 0.4)
        XCTAssertTrue(store.hasText)

        // 首字只记一次。
        store.noteFirstToken(seconds: 1.2)
        XCTAssertEqual(store.firstTokenSeconds, 0.4)

        store.reset()
        XCTAssertNil(store.messageID)
        XCTAssertFalse(store.hasText)
    }

    func testAgentStreamingTokensStayOutOfMessagesUntilRoundEnd() async throws {
        let workspace = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-live-workspace-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: workspace, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: workspace) }

        let chat = ChatStore()
        let session = ChatSessionStore()
        let engineSession = EngineSessionStore()
        engineSession.selectedModel = "test-model"
        let toolbox = ToolboxStore(
            fileURL: URL(fileURLWithPath: temporaryURL("toolbox.json")),
            isEnabledProvider: { true })
        let stream = GatedChatStream()
        let runner = ChatRunner(
            chat: chat,
            session: session,
            drafts: ChatDraftStore(),
            engineSession: engineSession,
            settings: AppSettings(),
            history: ChatHistory(filePath: temporaryURL("history.json")),
            conversation: ConversationStore(filePath: temporaryURL("conversation.json")),
            toolbox: toolbox,
            chatClient: stream,
            imageClient: FakeImageGenerator(),
            videoClient: FakeVideoGenerator())
        let host = FakeChatHost()
        host.canChat = true
        host.needsEngineSetup = false
        host.port = 1
        runner.host = host
        session.currentWorkspaceID = workspace.path
        session.imageToolEnabled = false

        runner.send("你好")

        let streamed = await waitUntil { chat.live.content == "你好" }
        XCTAssertTrue(streamed, "agent 路径的正文也应先进入 live store")
        XCTAssertEqual(chat.messages.last?.content, "", "轮末之前 messages 不应逐字更新")
        XCTAssertNil(chat.messages.last?.reasoning)

        stream.gate.open()
        let finished = await waitUntil { !chat.generating }
        XCTAssertTrue(finished)
        XCTAssertEqual(chat.messages.last?.content, "你好")
        XCTAssertEqual(chat.messages.last?.reasoning, "先想一下")
        XCTAssertNil(chat.live.messageID)
        XCTAssertFalse(chat.live.hasText)
    }

    func testStreamingTokensStayOutOfMessagesUntilCompletion() async throws {
        let chat = ChatStore()
        let session = ChatSessionStore()
        let drafts = ChatDraftStore()
        let engineSession = EngineSessionStore()
        engineSession.selectedModel = "test-model"

        let history = ChatHistory(filePath: temporaryURL("history.json"))
        let conversation = ConversationStore(filePath: temporaryURL("conversation.json"))
        let toolbox = ToolboxStore(fileURL: URL(fileURLWithPath: temporaryURL("toolbox.json")))
        let stream = GatedChatStream()
        let runner = ChatRunner(
            chat: chat,
            session: session,
            drafts: drafts,
            engineSession: engineSession,
            settings: AppSettings(),
            history: history,
            conversation: conversation,
            toolbox: toolbox,
            chatClient: stream,
            imageClient: FakeImageGenerator(),
            videoClient: FakeVideoGenerator())
        let host = FakeChatHost()
        host.canChat = true
        host.needsEngineSetup = false
        host.port = 1
        runner.host = host
        // 测试只跑普通聊天路径，不要借用用户默认设置里的工作目录/画图工具。
        session.currentWorkspaceID = nil
        session.imageToolEnabled = false

        runner.send("你好")

        let streamed = await waitUntil { chat.live.content == "你好" }
        XCTAssertTrue(streamed, "live store 应当收到流式正文")
        XCTAssertEqual(chat.live.reasoning, "先想一下")
        XCTAssertEqual(chat.messages.last?.role, "assistant")
        XCTAssertEqual(chat.messages.last?.content, "", "流式期间 messages 不应逐字更新")
        XCTAssertNil(chat.messages.last?.reasoning)
        XCTAssertEqual(chat.live.messageID, chat.messages.last?.id.uuidString)

        stream.gate.open()
        let finished = await waitUntil { !chat.generating }
        XCTAssertTrue(finished)
        XCTAssertEqual(chat.messages.last?.content, "你好")
        XCTAssertEqual(chat.messages.last?.reasoning, "先想一下")
        XCTAssertNotNil(chat.messages.last?.firstTokenSeconds)
        XCTAssertNotNil(chat.messages.last?.thinkingSeconds)
        XCTAssertFalse(chat.messages.last?.streaming ?? true)
        XCTAssertNil(chat.live.messageID)
        XCTAssertFalse(chat.live.hasText)
    }
}
