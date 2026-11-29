// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCat
@testable import FlashCatCore

/// 对话页的投影层：把扁平的 `ChatMessage[]` 折成可折叠的「轮」。
/// 这些规则直接对应 ZCode v4 的阅读语义，回归时最先坏的就是这里。
final class ConversationTurnTests: XCTestCase {
    func testUserAndAssistantBecomeOneTurn() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        var assistant = ChatMessage(
            role: "assistant", content: "回答", createdAt: Date(), reasoning: "先想一下")
        assistant.seconds = 3.4

        let turns = ConversationTurnBuilder.build(from: [user, assistant])

        XCTAssertEqual(turns.count, 1)
        XCTAssertEqual(turns[0].user?.content, "问题")
        XCTAssertEqual(turns[0].assistant?.content, "回答")
        XCTAssertEqual(turns[0].duration ?? 0, 3.4, accuracy: 0.001)
        XCTAssertEqual(turns[0].workStatus?.state, ConversationWorkStatus.State.completed)
        XCTAssertFalse(turns[0].forcesHistoryOpen)
    }

    func testStreamingReasoningStaysLiveAndDoesNotEnterCommittedItems() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        let assistant = ChatMessage(
            role: "assistant", content: "", createdAt: Date(), reasoning: "正在推理",
            streaming: true)

        let turns = ConversationTurnBuilder.build(from: [user, assistant])

        XCTAssertTrue(turns[0].isRunning)
        XCTAssertEqual(turns[0].liveReasoning, "正在推理")
        XCTAssertTrue(turns[0].workItems.isEmpty, "流式思考不能进已提交步骤")
        XCTAssertEqual(turns[0].workStatus?.state, ConversationWorkStatus.State.running)
        XCTAssertTrue(turns[0].forcesHistoryOpen)
    }

    func testCommittedActivityKeepsReasoningAndToolBatchOrder() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        let call = ChatToolCall(
            id: "call-1", name: "fs.read", arguments: "{\"path\":\"README.md\"}")
        var assistant = ChatMessage(
            role: "assistant", content: "读完了", createdAt: Date(),
            reasoning: "先读 README", toolCalls: [call],
            toolResults: [ChatToolResult(callID: "call-1", content: "# flashCat")])
        assistant.activity = [
            ChatActivityStep(reasoning: "先读 README"),
            ChatActivityStep(callIDs: ["call-1"]),
        ]
        assistant.seconds = 1.2

        let turns = ConversationTurnBuilder.build(from: [user, assistant])
        let items = turns[0].workItems

        XCTAssertEqual(items.count, 2)
        guard case .reasoning(let reasoning) = items[0] else {
            return XCTFail("第一步应该是思考")
        }
        XCTAssertEqual(reasoning.text, "先读 README")
        guard case .tools(let batch) = items[1] else {
            return XCTFail("第二步应该是工具调用")
        }
        XCTAssertEqual(batch.calls.count, 1)
        XCTAssertEqual(batch.calls[0].call.name, "fs.read")
        XCTAssertEqual(batch.calls[0].result?.content, "# flashCat")
        XCTAssertFalse(batch.calls[0].running)
    }

    func testLegacyMessageWithoutActivityBackfillsReasoningThenTools() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        let call = ChatToolCall(id: "c1", name: "fs.list", arguments: "{}")
        let assistant = ChatMessage(
            role: "assistant", content: "完成", createdAt: Date(),
            reasoning: "旧历史没有 activity", toolCalls: [call],
            toolResults: [ChatToolResult(callID: "c1", content: "a.txt")])

        let turns = ConversationTurnBuilder.build(from: [user, assistant])

        XCTAssertEqual(turns[0].workItems.count, 2)
        guard case .reasoning = turns[0].workItems[0] else {
            return XCTFail("旧历史先排思考")
        }
        guard case .tools = turns[0].workItems[1] else {
            return XCTFail("旧历史后排工具")
        }
    }

    func testUncommittedReasoningWhileContentStreamsBecomesCommittedItem() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        let assistant = ChatMessage(
            role: "assistant", content: "正文已经开始", createdAt: Date(), reasoning: "这一轮还没收口",
            streaming: true)

        let turns = ConversationTurnBuilder.build(from: [user, assistant])

        XCTAssertTrue(turns[0].liveReasoning.isEmpty, "正文开始后不再显示「正在思考」尾巴")
        XCTAssertEqual(turns[0].workItems.count, 1)
        guard case .reasoning(let step) = turns[0].workItems[0] else {
            return XCTFail("未收口的思考应该补进工作历史")
        }
        XCTAssertEqual(step.text, "这一轮还没收口")
    }

    func testInterruptedWithoutFinalTextForcesHistoryOpen() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        var assistant = ChatMessage(
            role: "assistant", content: "", createdAt: Date(), reasoning: "想到一半",
            interrupted: true)
        assistant.activity = [ChatActivityStep(reasoning: "想到一半")]
        assistant.seconds = 4

        let turns = ConversationTurnBuilder.build(from: [user, assistant])

        XCTAssertTrue(turns[0].isInterrupted)
        XCTAssertEqual(turns[0].workStatus?.state, ConversationWorkStatus.State.interrupted)
        XCTAssertNil(turns[0].workStatus?.duration, "被停止的轮次不显示耗时")
        XCTAssertTrue(turns[0].forcesHistoryOpen)
    }

    func testToolOnlyTurnWithoutAnswerCannotCollapse() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        let call = ChatToolCall(id: "c1", name: "fs.list", arguments: "{}")
        var assistant = ChatMessage(
            role: "assistant", content: "", createdAt: Date(), toolCalls: [call],
            toolResults: [ChatToolResult(callID: "c1", content: "a.txt")])
        assistant.activity = [ChatActivityStep(callIDs: ["c1"])]
        assistant.seconds = 2

        let turns = ConversationTurnBuilder.build(from: [user, assistant])

        XCTAssertFalse(turns[0].hasVisibleAnswer)
        XCTAssertTrue(turns[0].forcesHistoryOpen)
    }

    func testMultipleAssistantsAfterOneUserStayInOneTurn() {
        let user = ChatMessage(role: "user", content: "问题", createdAt: Date())
        var first = ChatMessage(role: "assistant", content: "第一段", createdAt: Date())
        first.seconds = 1
        var second = ChatMessage(role: "assistant", content: "第二段", createdAt: Date())
        second.seconds = 2

        let turns = ConversationTurnBuilder.build(from: [user, first, second])

        XCTAssertEqual(turns.count, 1, "同一问下的多段 assistant 不应拆成多轮")
        XCTAssertEqual(turns[0].assistant?.content, "第二段")
        XCTAssertEqual(turns[0].duration ?? 0, 3, accuracy: 0.001)
    }

    func testToolNameClassificationMarksSkillsAndToolbox() {
        XCTAssertTrue(ConversationToolName.isToolbox("fs.read"))
        XCTAssertTrue(ConversationToolName.isToolbox("tool.create"))
        XCTAssertTrue(ConversationToolName.isToolbox("custom.translate"))
        XCTAssertFalse(ConversationToolName.isToolbox("web_search"))
        XCTAssertTrue(ConversationToolName.isSkill("Skill"))
        XCTAssertTrue(ConversationToolName.isSkill("skill.design"))
        XCTAssertFalse(ConversationToolName.isSkill("fs.read"))
    }

    func testConsecutiveReadOnlyCallsGroupIntoExplore() {
        let user = ChatMessage(role: "user", content: "看看项目", createdAt: Date())
        let calls = [
            ChatToolCall(id: "l1", name: "fs.list", arguments: "{\"path\":\".\"}"),
            ChatToolCall(id: "r1", name: "fs.read", arguments: "{\"path\":\"a.md\"}"),
            ChatToolCall(id: "s1", name: "fs.search", arguments: "{\"query\":\"turn\"}"),
        ]
        var assistant = ChatMessage(
            role: "assistant", content: "看完了", createdAt: Date(), toolCalls: calls,
            toolResults: calls.map { ChatToolResult(callID: $0.id, content: "ok") })
        assistant.activity = [ChatActivityStep(callIDs: calls.map(\.id))]

        let turn = ConversationTurnBuilder.build(from: [user, assistant])[0]

        XCTAssertEqual(turn.workItems.count, 1)
        guard case .tools(let batch) = turn.workItems[0] else {
            return XCTFail("只读调用应聚合成工具批次")
        }
        XCTAssertTrue(batch.isExplore)
        XCTAssertEqual(batch.calls.count, 3)
    }

    func testMixedWriteAndReadStayInIndividualRows() {
        let user = ChatMessage(role: "user", content: "改一下", createdAt: Date())
        let calls = [
            ChatToolCall(id: "r1", name: "fs.read", arguments: "{\"path\":\"a.md\"}"),
            ChatToolCall(id: "w1", name: "fs.write", arguments: "{\"path\":\"a.md\"}"),
        ]
        var assistant = ChatMessage(
            role: "assistant", content: "改好了", createdAt: Date(), toolCalls: calls,
            toolResults: calls.map { ChatToolResult(callID: $0.id, content: "ok") })
        assistant.activity = [ChatActivityStep(callIDs: calls.map(\.id))]

        let turn = ConversationTurnBuilder.build(from: [user, assistant])[0]

        guard case .tools(let batch) = turn.workItems[0] else {
            return XCTFail("应保留工具批次")
        }
        XCTAssertFalse(batch.isExplore, "有写入时不并入查阅组")
    }

    func testAdjacentExploreStepsMergeIntoOneBatch() {
        let user = ChatMessage(role: "user", content: "继续看", createdAt: Date())
        let first = ChatToolCall(id: "r1", name: "fs.read", arguments: "{\"path\":\"a.md\"}")
        let second = ChatToolCall(id: "r2", name: "fs.read", arguments: "{\"path\":\"b.md\"}")
        var assistant = ChatMessage(
            role: "assistant", content: "看完了", createdAt: Date(),
            toolCalls: [first, second],
            toolResults: [
                ChatToolResult(callID: "r1", content: "a"),
                ChatToolResult(callID: "r2", content: "b"),
            ])
        assistant.activity = [
            ChatActivityStep(callIDs: ["r1"]),
            ChatActivityStep(callIDs: ["r2"]),
        ]

        let turn = ConversationTurnBuilder.build(from: [user, assistant])[0]

        XCTAssertEqual(turn.workItems.count, 1, "相邻只读批次应合并")
        guard case .tools(let batch) = turn.workItems[0] else {
            return XCTFail("应保留工具批次")
        }
        XCTAssertTrue(batch.isExplore)
        XCTAssertEqual(batch.calls.count, 2)
    }

    func testChangedFilesDedupeAndSkipFailedWrites() {
        let first = ChatToolCall(
            id: "w1", name: "fs.write", arguments: "{\"path\":\"a.md\"}")
        let second = ChatToolCall(
            id: "w2", name: "fs.write", arguments: "{\"path\":\"a.md\"}")
        let copy = ChatToolCall(
            id: "c1", name: "fs.copy",
            arguments: "{\"source\":\"a.md\",\"destination\":\"b.md\"}")
        let failed = ChatToolCall(
            id: "w3", name: "fs.write", arguments: "{\"path\":\"c.md\"}")
        let deniedDelete = ChatToolCall(
            id: "d1", name: "fs.delete", arguments: "{\"path\":\"victim.html\"}")
        let message = ChatMessage(
            role: "assistant", content: "完成", createdAt: Date(),
            toolCalls: [first, second, copy, failed, deniedDelete],
            toolResults: [
                ChatToolResult(callID: "w1", content: "已写入 a.md"),
                ChatToolResult(callID: "w2", content: "已写入 a.md"),
                ChatToolResult(callID: "c1", content: "已复制到 b.md"),
                ChatToolResult(callID: "w3", content: "失败：目标只读"),
                ChatToolResult(callID: "d1", content: "用户拒绝删除 victim.html。"),
            ])

        let files = ConversationChangeCollector.changedFiles(in: [message])

        XCTAssertEqual(files.map(\.path), ["a.md", "b.md"])
        XCTAssertEqual(files.first?.kind, .write)
        XCTAssertTrue(ConversationToolName.denied(message.toolResults.last))
        XCTAssertFalse(ConversationToolName.denied(message.toolResults.first))
    }

    func testDurationLabelUsesChineseUnits() {
        XCTAssertTrue(ConversationDuration.label(12).contains("12"))
        XCTAssertTrue(ConversationDuration.label(231).contains("3"))
        XCTAssertTrue(ConversationDuration.label(231).contains("51"))
        XCTAssertTrue(ConversationDuration.label(3720).contains("1"))
    }
}
