// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 正在生成的那一轮。只有它订阅逐 token 的 `LiveStore`，把 live 正文/思考
/// 贴到 turn 上再交给 `ConversationTurnView`；转录容器本身只在 `messages`
/// 的结构变化时重算，不再被每个分片带着走。
struct LiveConversationTurnView: View {
    let turn: ConversationTurn
    @ObservedObject var live: ChatStore.LiveStore
    let modelName: String
    let startupStage: String?
    let maxBubbleWidth: CGFloat
    let isLast: Bool
    let canRegenerate: Bool
    let canBranch: Bool
    let animateStreaming: Bool
    let onEdit: (ChatMessage) -> Void
    let onBranch: (UUID) -> Void
    let onRegenerate: () -> Void

    var body: some View {
        ConversationTurnView(
            turn: patchedTurn,
            modelName: modelName,
            startupStage: startupStage,
            maxBubbleWidth: maxBubbleWidth,
            isLast: isLast,
            canRegenerate: canRegenerate,
            canBranch: canBranch,
            animateStreaming: animateStreaming,
            onEdit: onEdit,
            onBranch: onBranch,
            onRegenerate: onRegenerate
        )
        .equatable()
    }

    private var patchedTurn: ConversationTurn {
        guard turn.isRunning,
            let assistant = turn.assistant,
            live.messageID == assistant.id.uuidString,
            live.hasText
        else { return turn }

        var extraWork: [ConversationWorkItem] = []
        let liveReasoning: String
        if live.content.isEmpty {
            // 正文还没开始：思考仍是「活尾巴」，只露最后一行。
            liveReasoning = live.reasoning
        } else if !live.reasoning.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            // 正文已经开始：这段思考已经定型，变成工作历史里的可折叠步骤，
            // 和结束后的 builder 行为一致。
            liveReasoning = ""
            extraWork.append(
                .reasoning(
                    ConversationReasoningStep(
                        id: "\(turn.id)-live-committed",
                        text: live.reasoning,
                        duration: live.thinkingSeconds)))
        } else {
            liveReasoning = ""
        }

        return turn.withLiveAnswer(
            content: assistant.content + live.content,
            liveReasoning: liveReasoning,
            appendWork: extraWork)
    }
}
