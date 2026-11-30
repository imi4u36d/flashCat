// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

/// 对话页的阅读单位：一问一答，而不是一条条 `ChatMessage`。
///
/// 对齐 ZCode v4 的 turn render unit：
/// - user query 在上，assistant work 在下；
/// - 最终正文是锚点，之前的思考 / 工具调用属于可折叠的「工作历史」；
/// - 运行中历史展开，正常结束后默认收起为「已工作 N 秒」；
/// - 被停止 / 失败且没有最终正文时强制展开，不能把异常藏进折叠块。
///
/// 这里只做 UI 投影，不改 `ChatMessage` 也不参与落盘。
struct ConversationTurn: Identifiable, Equatable {
    let id: String
    let user: ChatMessage?
    /// 最终正文所在的 assistant 消息。多段 assistant 时取最后一条有可见回答的。
    let assistant: ChatMessage?
    let workItems: [ConversationWorkItem]
    /// 本轮最后一段还没写进 `activity` 的思考，只在流式期间非空。
    let liveReasoning: String
    let startedAt: Date?
    let isRunning: Bool
    let isInterrupted: Bool
    /// 从发起请求到收尾的总耗时，对应 `ChatMessage.seconds`。
    let duration: TimeInterval?

    var hasWork: Bool {
        !workItems.isEmpty || !liveReasoning.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var finalContent: String {
        assistant?.content ?? ""
    }

    /// 正文、图片、视频任意一个存在，就算这一轮已经有可见回答。
    var hasVisibleAnswer: Bool {
        guard let assistant else { return false }
        if !assistant.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return true
        }
        return assistant.imagePath != nil
            || !assistant.imagePaths.isEmpty
            || assistant.videoPath != nil
    }

    var workStatus: ConversationWorkStatus? {
        // 被停止的轮即使没有任何工作步骤，也要保留唯一的「已停止」状态；
        // 正文和页脚不再各写一遍。
        guard hasWork || isInterrupted else { return nil }
        if isRunning {
            return ConversationWorkStatus(state: .running, duration: nil)
        }
        if isInterrupted {
            return ConversationWorkStatus(state: .interrupted, duration: nil)
        }
        return ConversationWorkStatus(state: .completed, duration: duration)
    }

    /// 没有最终正文、被停止、仍在运行时，工作历史不能收起来。
    var forcesHistoryOpen: Bool {
        isRunning || isInterrupted || !hasVisibleAnswer
    }

    /// 把 live store 的流式正文/思考贴到正在生成的那一轮上。已结束的轮次
    /// 不调用；它们保持原值，`ConversationTurnView` 的 `Equatable` 才能继续
    /// 跳过重排。
    func withLiveAnswer(
        content: String,
        liveReasoning: String,
        appendWork: [ConversationWorkItem]
    ) -> ConversationTurn {
        var patched = assistant
        patched?.content = content
        return ConversationTurn(
            id: id,
            user: user,
            assistant: patched,
            workItems: workItems + appendWork,
            liveReasoning: liveReasoning,
            startedAt: startedAt,
            isRunning: isRunning,
            isInterrupted: isInterrupted,
            duration: duration)
    }
}

struct ConversationWorkStatus: Equatable {
    enum State: Equatable {
        case running
        case completed
        case interrupted
    }

    let state: State
    let duration: TimeInterval?
}

struct ConversationReasoningStep: Identifiable, Equatable {
    let id: String
    let text: String
    /// 这一段的耗时。`nil` 表示旧历史没有记录，界面只显示「思考」，不猜时长。
    let duration: TimeInterval?
}

struct ConversationToolStep: Identifiable, Equatable {
    let call: ChatToolCall
    let result: ChatToolResult?
    let running: Bool

    var id: String { call.id }
}

struct ConversationToolBatch: Identifiable, Equatable {
    let id: String
    let calls: [ConversationToolStep]
    /// 这一批是否全是只读调用。相邻的只读批次会先合并，再按数量决定是否
    /// 显示成「查阅 N 项」。
    var isReadOnly: Bool = false

    var isExplore: Bool { isReadOnly && calls.count >= 2 }
}

enum ConversationWorkItem: Identifiable, Equatable {
    case reasoning(ConversationReasoningStep)
    case tools(ConversationToolBatch)

    var id: String {
        switch self {
        case .reasoning(let step): return step.id
        case .tools(let batch): return batch.id
        }
    }
}

enum ConversationTurnBuilder {
    static func build(from messages: [ChatMessage]) -> [ConversationTurn] {
        var turns: [ConversationTurn] = []
        var user: ChatMessage?
        var assistants: [ChatMessage] = []

        func flush() {
            if let turn = makeTurn(user: user, assistants: assistants) {
                turns.append(turn)
            }
            user = nil
            assistants = []
        }

        for message in messages {
            switch message.role {
            case "user":
                flush()
                user = message
            case "assistant":
                assistants.append(message)
            default:
                // tool / system 行不作为独立的气泡；挂到当前 assistant 组里，
                // 避免旧历史里的配对行把一轮拆成两轮。
                if user != nil || !assistants.isEmpty {
                    assistants.append(message)
                }
            }
        }
        flush()
        return turns
    }

    private static func makeTurn(
        user: ChatMessage?,
        assistants: [ChatMessage]
    ) -> ConversationTurn? {
        guard user != nil || !assistants.isEmpty else { return nil }

        let anchor =
            assistants.last(where: { hasVisibleAnswer(in: $0) })
            ?? assistants.last
        let running = assistants.contains(where: \.streaming)
        let interrupted = anchor?.interrupted == true

        var workItems: [ConversationWorkItem] = []
        var liveReasoning = ""
        var sawRunningAssistant = false
        var duration: TimeInterval = 0
        var hasDuration = false

        for (index, message) in assistants.enumerated() {
            let work = deriveWork(for: message, index: index)
            workItems.append(contentsOf: work.items)
            if !work.live.isEmpty {
                liveReasoning = work.live
                sawRunningAssistant = true
            }
            if !message.streaming, let seconds = message.seconds {
                duration += seconds
                hasDuration = true
            }
        }
        _ = sawRunningAssistant

        return ConversationTurn(
            id: user?.id.uuidString ?? anchor?.id.uuidString ?? UUID().uuidString,
            user: user,
            assistant: anchor,
            workItems: workItems,
            liveReasoning: liveReasoning,
            startedAt: user?.createdAt ?? assistants.first?.createdAt,
            isRunning: running,
            isInterrupted: interrupted,
            duration: hasDuration ? duration : nil)
    }

    private static func hasVisibleAnswer(in message: ChatMessage) -> Bool {
        if !message.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return true
        }
        return message.imagePath != nil || !message.imagePaths.isEmpty || message.videoPath != nil
    }

    private static func deriveWork(
        for message: ChatMessage,
        index: Int
    ) -> (items: [ConversationWorkItem], live: String) {
        guard message.role == "assistant" || message.role == "tool" else {
            return ([], "")
        }
        let prefix = "\(message.id.uuidString)-\(index)"
        let toolboxCalls = message.toolCalls.filter { ConversationToolName.isToolbox($0.name) }
        let resultByID = Dictionary(
            message.toolResults.map { ($0.callID, $0) },
            uniquingKeysWith: { first, _ in first })

        var items: [ConversationWorkItem] = []
        var seenCallIDs = Set<String>()
        var committedReasoningLength = 0
        var stepIndex = 0
        // 旧历史没有 activity：思考与调用各算一步，保持「先思考、后调用」。
        let legacy = message.activity.isEmpty

        if legacy, !message.streaming, let reasoning = message.reasoning, !reasoning.isEmpty {
            items.append(
                .reasoning(
                    ConversationReasoningStep(
                        id: "\(prefix)-r0",
                        text: reasoning,
                        duration: message.thinkingSeconds)))
            committedReasoningLength = reasoning.count
        }

        for step in message.activity {
            switch step.kind {
            case .reasoning:
                guard let text = step.reasoning, !text.isEmpty else { continue }
                committedReasoningLength += text.count
                let assignedDuration =
                    items.contains(where: {
                        if case .reasoning = $0 { return true }
                        return false
                    })
                    ? nil : message.thinkingSeconds
                items.append(
                    .reasoning(
                        ConversationReasoningStep(
                            id: "\(prefix)-r\(stepIndex)",
                            text: text,
                            duration: assignedDuration)))
                stepIndex += 1
            case .toolCalls:
                let calls = step.callIDs.compactMap { id in
                    toolboxCalls.first(where: { $0.id == id })
                }
                guard !calls.isEmpty else { continue }
                for call in calls { seenCallIDs.insert(call.id) }
                appendToolBatch(
                    calls.map { call in
                        ConversationToolStep(
                            call: call,
                            result: resultByID[call.id],
                            running: resultByID[call.id] == nil && message.streaming)
                    },
                    id: "\(prefix)-t\(stepIndex)",
                    to: &items)
                stepIndex += 1
            }
        }

        // activity 没覆盖到的思考：流式期间只留最后的尾巴；正文已经开始写
        // 或已经结束时，作为普通思考步骤补进去，不能丢。
        let reasoning = message.reasoning ?? ""
        var live = ""
        if reasoning.count > committedReasoningLength {
            let suffix = String(reasoning.dropFirst(committedReasoningLength))
            let trimmed = suffix.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                if message.streaming, message.content.isEmpty {
                    live = suffix
                } else {
                    items.append(
                        .reasoning(
                            ConversationReasoningStep(
                                id: "\(prefix)-r\(stepIndex)",
                                text: suffix,
                                duration: message.thinkingSeconds)))
                    stepIndex += 1
                }
            }
        }

        let remaining = toolboxCalls.filter { !seenCallIDs.contains($0.id) }
        if !remaining.isEmpty {
            appendToolBatch(
                remaining.map { call in
                    ConversationToolStep(
                        call: call,
                        result: resultByID[call.id],
                        running: resultByID[call.id] == nil && message.streaming)
                },
                id: "\(prefix)-t\(stepIndex)",
                to: &items)
        }

        return (items, live)
    }

    /// 只读调用聚成「查阅」；跨 activity step 的连续只读批次也并进同一组。
    private static func appendToolBatch(
        _ calls: [ConversationToolStep],
        id: String,
        to items: inout [ConversationWorkItem]
    ) {
        let readOnly = calls.allSatisfy {
            ConversationToolName.isReadOnly($0.call.name)
        }
        // 单条只读先按普通工具行显示；紧跟着的第二条只读到达时再合并成查阅组。
        if readOnly, case .tools(let previous)? = items.last, previous.isReadOnly {
            items[items.count - 1] = .tools(
                ConversationToolBatch(
                    id: previous.id,
                    calls: previous.calls + calls,
                    isReadOnly: true))
            return
        }
        items.append(
            .tools(
                ConversationToolBatch(id: id, calls: calls, isReadOnly: readOnly)))
    }
}

enum ConversationToolName {
    static func isToolbox(_ name: String) -> Bool {
        name.hasPrefix("fs.") || name.hasPrefix("tool.") || name.hasPrefix("custom.")
    }

    static func failed(_ result: ChatToolResult?) -> Bool {
        guard let content = result?.content else { return false }
        let head = content.trimmingCharacters(in: .whitespacesAndNewlines)
        return head.hasPrefix("失败：") || head.hasPrefix("错误") || head.hasPrefix("Error")
            || head.hasPrefix("error") || head.hasPrefix("ERROR")
    }

    /// 用户点了拒绝。拒绝不是失败，也不应该让工具看起来执行成功：
    /// 工具行显示「已拒绝」，文件变更胶囊不计入。
    static func denied(_ result: ChatToolResult?) -> Bool {
        guard let content = result?.content else { return false }
        let head = content.trimmingCharacters(in: .whitespacesAndNewlines)
        return head.hasPrefix("用户拒绝")
    }

    /// 工具确实落盘成功的判据。只认执行器写回的成功前缀，避免把
    /// 「用户拒绝」「路径越出」「失败：」这些结果误记成文件变更。
    static func succeeded(_ call: ChatToolCall, _ result: ChatToolResult) -> Bool {
        let head = result.content.trimmingCharacters(in: .whitespacesAndNewlines)
        switch call.name {
        case "fs.write": return head.hasPrefix("已写入")
        case "fs.copy": return head.hasPrefix("已复制到")
        case "fs.move": return head.hasPrefix("已移动到")
        case "fs.mkdir": return head.hasPrefix("已创建目录")
        case "fs.delete": return head.hasPrefix("已删除")
        default: return false
        }
    }

    static func isReadOnly(_ name: String) -> Bool {
        name == "fs.list" || name == "fs.read" || name == "fs.search" || name == "fs.stat"
    }

    static func isSkill(_ name: String) -> Bool {
        let normalized =
            name.lowercased()
            .replacingOccurrences(of: "_", with: "")
            .replacingOccurrences(of: "-", with: "")
        return normalized == "skill" || normalized.hasPrefix("skill.") || name.contains("技能")
    }
}
