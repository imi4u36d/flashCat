// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation
import XCTest

@testable import FlashCat
@testable import FlashCatCore
@testable import FlashCatKit

/// 用假流验证 Agent 的两条传输：第一趟返回工具调用，第二趟拿工具结果收尾。
/// 原生引擎走 `tool_calls`；不支持原生工具的引擎走文本协议，工具集合不变。
@MainActor
final class AgentLoopTests: XCTestCase {
    private var directory: URL!
    private var root: URL!
    /// ChatRunner 只弱引用 host；测试把它留在属性里，别在 makeRunner 返回时释放。
    private var host: FakeChatHost!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-agent-\(UUID().uuidString)", isDirectory: true)
        root = directory.appendingPathComponent("project", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try "hello from README".write(
            to: root.appendingPathComponent("README.md"), atomically: true, encoding: .utf8)
        PluginSettings().workspaceOrganizerEnabled = true
    }

    override func tearDownWithError() throws {
        host = nil
        try? FileManager.default.removeItem(at: directory)
    }

    func testNativeToolCallsLoopAndFinalizesWithWorkspace() async throws {
        let (runner, stream, history) = try makeRunner(engine: .mlxServe, mode: .native)
        runner.send("列出项目根目录")
        await waitForFinish(runner)
        history.waitForWrites()

        XCTAssertFalse(runner.generating)
        XCTAssertEqual(stream.calls, 2)
        XCTAssertGreaterThanOrEqual(stream.sawToolCount, 8)
        let message = try XCTUnwrap(runner.messages.last)
        XCTAssertEqual(message.role, "assistant")
        XCTAssertTrue(message.content.contains("README"))
        XCTAssertEqual(message.toolCalls.map(\.name), ["fs.list"])
        XCTAssertEqual(message.toolProtocol, .native)
        XCTAssertEqual(message.toolResults.count, 1)
        XCTAssertTrue(message.toolResults[0].content.contains("README.md"))
        // 时间线按发生顺序：第一轮思考 → 它要求的调用 → 收尾那轮思考。
        XCTAssertEqual(message.activity.map(\.kind), [.reasoning, .toolCalls, .reasoning])
        XCTAssertEqual(message.activity.first?.reasoning, "先看看项目根目录。")
        XCTAssertEqual(message.activity[1].callIDs, ["call-list"])

        let thread = try XCTUnwrap(history.load().first)
        XCTAssertEqual(thread.workspaceID, root.path)
        XCTAssertEqual(thread.messages.last?.toolCalls.map(\.name), ["fs.list"])
        XCTAssertEqual(thread.messages.last?.toolProtocol, .native)
        XCTAssertEqual(thread.messages.last?.activity.map(\.kind), [.reasoning, .toolCalls, .reasoning])
        XCTAssertTrue(runner.conversationTurns().contains { $0.role == "tool" })
    }

    func testTextProtocolFallbackWorksWithoutEngineToolSupport() async throws {
        let (runner, stream, history) = try makeRunner(engine: .splash, mode: .text)
        runner.send("列出项目根目录")
        await waitForFinish(runner)
        history.waitForWrites()

        XCTAssertFalse(runner.generating)
        XCTAssertEqual(stream.calls, 2)
        XCTAssertEqual(stream.sawToolCount, 0, "不支持工具的引擎不应收到原生 tools 字段")
        let message = try XCTUnwrap(runner.messages.last)
        XCTAssertTrue(message.content.contains("README"))
        XCTAssertFalse(message.content.contains("```tool"), "原始工具块不应留在可见正文里")
        XCTAssertEqual(message.toolCalls.map(\.name), ["fs.list"])
        XCTAssertEqual(message.toolProtocol, .text)
        XCTAssertEqual(message.toolResults.count, 1)
        XCTAssertTrue(message.toolResults[0].content.contains("README.md"))

        let thread = try XCTUnwrap(history.load().first)
        XCTAssertEqual(thread.messages.last?.toolProtocol, .text)
        let turns = runner.conversationTurns()
        XCTAssertFalse(turns.contains { $0.role == "tool" })
        let assistant = try XCTUnwrap(turns.last { $0.role == "assistant" })
        XCTAssertTrue(assistant.content.contains("```tool"))
        XCTAssertTrue(
            turns.contains {
                $0.role == "user" && $0.content.contains("fs.list")
                    && $0.content.contains("README.md")
            })
    }

    func testInklingNativeTagsAreParsedOnNonNativeEngine() async throws {
        // 引擎没开原生工具，Inkling 会把聊天模板的调用帧直接写进正文。
        let (runner, stream, history) = try makeRunner(engine: .splash, mode: .inklingText)
        runner.send("列出项目根目录")
        await waitForFinish(runner)
        history.waitForWrites()

        XCTAssertFalse(runner.generating)
        XCTAssertEqual(stream.calls, 2)
        XCTAssertEqual(stream.sawToolCount, 0, "不支持工具的引擎不应收到原生 tools 字段")
        let message = try XCTUnwrap(runner.messages.last)
        XCTAssertTrue(message.content.contains("README"))
        XCTAssertFalse(message.content.contains("<|message_model|>"), "控制符不应留在可见正文里")
        XCTAssertEqual(message.toolCalls.map(\.name), ["fs.list"])
        XCTAssertEqual(message.toolProtocol, .text)
        XCTAssertEqual(message.toolResults.count, 1)
        XCTAssertTrue(message.toolResults[0].content.contains("README.md"))
    }

    /// pack manifest 声明（或按版本补上）tool-use 后，Splash 也应该收到原生 tools，
    /// 由引擎把 Inkling 的调用帧翻译成 tool_calls，而不是靠正文解析兜底。
    func testSplashPackWithToolUseSendsNativeTools() async throws {
        let (runner, stream, _) = try makeRunner(engine: .splash, mode: .native)
        let manifest = EngineManifest(
            id: .splash, name: "Splash", version: "1.7.3", kind: .download,
            entrypoint: "python/bin/python3",
            launchProfiles: ["local": EngineLaunchProfile(args: ["serve"])],
            health: EngineHealthSpec(path: "/ready"),
            defaultPort: 8000, modelSwitch: .restart,
            capabilities: [.chat], adapter: .splash)
        host.controller = EngineController(
            id: .splash,
            installation: EngineInstallation(id: .splash, manifest: manifest, root: directory),
            settings: AppSettings(),
            catalog: ModelCatalog(),
            port: 8000)
        XCTAssertTrue(runner.activeEngineSupportsToolUse)

        runner.send("列出项目根目录")
        await waitForFinish(runner)

        XCTAssertEqual(stream.calls, 2)
        XCTAssertGreaterThan(stream.sawToolCount, 0, "Splash 1.6+ 的 pack 应收到原生 tools")
        XCTAssertEqual(runner.messages.last?.toolCalls.map(\.name), ["fs.list"])
    }

    /// 轮次用完后的最后一轮不能再把工具标记留在正文里：引擎此时没有 tools，
    /// 会把模型写的调用帧当普通文本流回来，Agent 也不再解析。
    func testRoundCapDoesNotLeaveRawTagsInVisibleContent() async throws {
        let (runner, stream, _) = try makeRunner(engine: .mlxServe, mode: .roundCapLeak)
        runner.send("列出项目根目录")
        await waitForFinish(runner)

        XCTAssertEqual(stream.calls, 9)
        XCTAssertEqual(stream.sawToolCount, 0, "最后一轮不应再挂工具")
        XCTAssertTrue(stream.systemPrompts.last?.contains("轮次已用完") == true)
        let message = try XCTUnwrap(runner.messages.last)
        XCTAssertFalse(message.content.contains("<|message_model|>"), "控制符不应留在可见正文里")
        XCTAssertEqual(message.content, "")
        XCTAssertEqual(message.toolCalls.count, ToolboxRuntime.maximumRounds)
        // 8 轮「思考 + 调用」，再加收尾那轮思考；最后一轮的帧没有进时间线。
        XCTAssertEqual(message.activity.count, ToolboxRuntime.maximumRounds * 2 + 1)
        XCTAssertEqual(message.activity.last?.kind, .reasoning)
        XCTAssertEqual(message.activity.last?.reasoning, "该收尾了。")
    }

    func testNativeToolHistoryDegradesToTextOnNonNativeEngine() throws {
        let (runner, _, _) = try makeRunner(engine: .splash, mode: .native)
        runner.messages = [
            ChatMessage(
                role: "assistant", content: "已经看过",
                toolCalls: [
                    ChatToolCall(id: "c1", name: "fs.list", arguments: #"{"path":"."}"#)
                ],
                toolResults: [ChatToolResult(callID: "c1", content: "README.md")],
                toolProtocol: .native)
        ]

        let turns = runner.conversationTurns()
        XCTAssertFalse(turns.contains { $0.role == "tool" })
        XCTAssertTrue(
            turns.contains {
                $0.role == "assistant" && $0.content.contains("```tool")
            })
        XCTAssertTrue(turns.contains { $0.role == "user" && $0.content.contains("README.md") })
    }

    // MARK: - Helpers

    private func makeRunner(
        engine: EngineID, mode: AgentFakeStream.Mode
    ) throws -> (ChatRunner, AgentFakeStream, ChatHistory) {
        let history = ChatHistory(filePath: directory.appendingPathComponent("history.json").path)
        let conversation = ConversationStore(
            filePath: directory.appendingPathComponent("conversation.json").path)
        let stores = Stores(
            chat: ChatStore(), session: ChatSessionStore(), drafts: ChatDraftStore(),
            engineSession: EngineSessionStore())
        host = FakeChatHost()
        host.activeEngine = engine
        host.canChat = true
        host.needsEngineSetup = false
        host.port = 18_000
        let stream = AgentFakeStream(mode: mode)
        stores.engineSession.selectedModel = "test-model"
        let seed = try PluginFixtures.toolboxSeed()
        let runner = ChatRunner(
            chat: stores.chat, session: stores.session, drafts: stores.drafts,
            engineSession: stores.engineSession, settings: AppSettings(),
            history: history, conversation: conversation,
            toolbox: ToolboxStore(
                fileURL: directory.appendingPathComponent("toolbox.json"),
                seeds: seed.seeds, seedVersion: seed.version),
            chatClient: stream, imageClient: FakeImageGenerator(),
            videoClient: FakeVideoGenerator())
        runner.host = host
        runner.newConversation(workspaceID: root.path)
        return (runner, stream, history)
    }

    private func waitForFinish(_ runner: ChatRunner) async {
        let deadline = Date().addingTimeInterval(2)
        while runner.generating, Date() < deadline {
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    private struct Stores {
        let chat: ChatStore
        let session: ChatSessionStore
        let drafts: ChatDraftStore
        let engineSession: EngineSessionStore
    }
}

/// `ChatStreaming` 是 Sendable；测试只在主线程调用，状态用 unchecked 包住。
private final class AgentFakeStream: ChatStreaming, @unchecked Sendable {
    enum Mode {
        case native
        case text
        case inklingText
        /// 前 8 轮发原生调用，第 9 轮（工具预算已用完）只吐原始调用帧。
        case roundCapLeak
    }

    var lastUsage = ChatUsage()
    var lastToolCalls: [ChatToolCall] = []
    var lastReasoning = ""
    var calls = 0
    var sawToolCount = 0
    var systemPrompts: [String] = []
    let mode: Mode

    init(mode: Mode) {
        self.mode = mode
    }

    func send(
        port: Int, model: String, turns: [ChatTurn], options: ChatOptions,
        tools: ChatToolSchema,
        onDelta: @escaping @Sendable (String, Date) -> Void,
        onReasoning: @escaping @Sendable (String, Date) -> Void,
        onUsage: @escaping @Sendable (ChatUsage) -> Void,
        onStatus: @escaping @Sendable (String) -> Void,
        onToolCall: @escaping @Sendable (String, Date) -> Void
    ) async -> Result<String, ChatError> {
        calls += 1
        sawToolCount = tools.objects.count
        systemPrompts.append(options.systemPrompt)
        if mode == .roundCapLeak {
            lastToolCalls = []
            emitReasoning(
                calls <= ToolboxRuntime.maximumRounds ? "第 \(calls) 轮先看目录。" : "该收尾了。",
                onReasoning)
            guard calls <= ToolboxRuntime.maximumRounds else {
                return .success(
                    "<|message_model|>fs.list<|content_invoke_tool_json|>"
                        + "{\"name\":\"fs.list\",\"args\":{\"path\":\".\"}}")
            }
            lastToolCalls = [
                ChatToolCall(
                    id: "call-cap-\(calls)", name: "fs.list", arguments: #"{"path":"."}"#)
            ]
            return .success("")
        }
        if calls == 1 {
            lastToolCalls = []
            emitReasoning("先看看项目根目录。", onReasoning)
            switch mode {
            case .native:
                lastToolCalls = [
                    ChatToolCall(
                        id: "call-list", name: "fs.list", arguments: #"{"path":"."}"#)
                ]
                return .success("")
            case .text:
                return .success(
                    "我先看看。\n\n```tool\n{\"name\":\"fs.list\",\"arguments\":{\"path\":\".\"}}\n```")
            case .inklingText:
                return .success(
                    "<|message_model|>fs.list<|content_invoke_tool_json|>"
                        + "{\"name\":\"fs.list\",\"arguments\":{\"path\":\".\"}}")
            case .roundCapLeak:
                return .success("")
            }
        }
        lastToolCalls = []
        lastUsage = ChatUsage(promptTokens: 12, completionTokens: 8)
        emitReasoning("目录里有 README，可以汇报。", onReasoning)
        return .success("项目根目录里有 README.md。")
    }

    /// 假流也要把「这一轮的思考」写进 `lastReasoning` 并回调，编排才能按轮
    /// 记时间线；真实 `ChatClient` 在流结束时给出同一份终值。
    private func emitReasoning(
        _ text: String, _ onReasoning: @Sendable (String, Date) -> Void
    ) {
        lastReasoning = text
        onReasoning(text, Date())
    }

    func cancel() {}
}
