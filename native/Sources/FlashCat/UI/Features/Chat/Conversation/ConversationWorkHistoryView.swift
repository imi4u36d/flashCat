// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 一轮 assistant 的「工作历史」：思考、工具调用，以及它们完成后的折叠入口。
///
/// ZCode v4 的规则：
/// - 运行中整轮展开，顶部不显示时长；
/// - 正常结束后默认收起，只留「已工作 N 秒」；
/// - 没有最终正文或被停止时强制展开，异常不能藏在折叠块里。
struct ConversationWorkHistoryView: View {
    let turn: ConversationTurn
    let animateStreaming: Bool

    init(turn: ConversationTurn, animateStreaming: Bool, initiallyOpen: Bool? = nil) {
        self.turn = turn
        self.animateStreaming = animateStreaming
        _historyChoice = State(initialValue: initiallyOpen)
    }

    /// nil = 跟随默认规则；true / false = 用户手动选择。
    @State private var historyChoice: Bool?
    @State private var openReasoning: Set<String> = []
    @State private var openTools: Set<String> = []
    @State private var openBatches: Set<String> = []
    @State private var hoveringStatus = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isOpen: Bool {
        if turn.isRunning { return true }
        if let historyChoice { return historyChoice }
        return turn.forcesHistoryOpen
    }

    private var canToggle: Bool {
        !turn.isRunning && !turn.isInterrupted && turn.hasVisibleAnswer
    }

    private var statusLabel: String {
        guard let status = turn.workStatus else { return L10n.t("已处理") }
        switch status.state {
        case .running:
            return L10n.t("处理中")
        case .interrupted:
            return L10n.t("已停止")
        case .completed:
            guard let duration = status.duration else { return L10n.t("已处理") }
            return L10n.format("已工作 %@", ConversationDuration.label(duration))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !turn.isRunning {
                statusHeader
            }

            if isOpen {
                workContent
                    .padding(.top, turn.isRunning ? 0 : 14)
            }
        }
        .animation(reduceMotion ? nil : Motion.settle, value: isOpen)
    }

    private var statusHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            Group {
                if canToggle {
                    Button {
                        withAnimation(reduceMotion ? nil : Motion.settle) {
                            historyChoice = !isOpen
                        }
                    } label: {
                        statusRow
                    }
                    .buttonStyle(.plainHit)
                    .onHover { hovering in
                        withAnimation(reduceMotion ? nil : Motion.quick) {
                            hoveringStatus = hovering
                        }
                    }
                    .help(isOpen ? L10n.t("收起工作过程") : L10n.t("展开工作过程"))
                    .accessibilityLabel(statusLabel)
                    .accessibilityValue(isOpen ? L10n.t("已展开") : L10n.t("已收起"))
                } else {
                    statusRow
                }
            }
            DSDivider()
                .opacity(0.7)
        }
    }

    private var statusRow: some View {
        HStack(spacing: 6) {
            Text(statusLabel)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(hoveringStatus && canToggle ? DS.text : DS.text2)
                .lineLimit(1)

            if canToggle {
                Image(systemName: "chevron.right")
                    .font(.system(size: 8.5, weight: .bold))
                    .foregroundStyle(DS.text3)
                    .rotationEffect(.degrees(isOpen ? 90 : 0))
                    .frame(width: 10)
            }

            Spacer(minLength: 0)
        }
        .frame(height: 22)
        .contentShape(Rectangle())
    }

    private var workContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(turn.workItems) { item in
                switch item {
                case .reasoning(let step):
                    ConversationReasoningRow(
                        step: step,
                        isLive: false,
                        animateStreaming: animateStreaming,
                        liveStartedAt: nil,
                        open: reasoningBinding(step.id)
                    )
                    .equatable()
                case .tools(let batch):
                    if batch.isExplore {
                        ConversationToolBatchRow(
                            batch: batch,
                            turnRunning: turn.isRunning,
                            open: batchBinding(batch.id),
                            toolOpen: toolBinding
                        )
                        .equatable()
                    } else {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(batch.calls) { call in
                                ConversationToolCallRow(
                                    step: call,
                                    turnRunning: turn.isRunning,
                                    open: toolBinding(call.id)
                                )
                                .equatable()
                            }
                        }
                    }
                }
            }

            if !turn.liveReasoning.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                ConversationReasoningRow(
                    step: ConversationReasoningStep(
                        id: "\(turn.id)-live-reasoning",
                        text: turn.liveReasoning,
                        duration: turn.assistant?.thinkingSeconds),
                    isLive: true,
                    animateStreaming: animateStreaming,
                    liveStartedAt: turn.startedAt,
                    open: reasoningBinding("\(turn.id)-live-reasoning")
                )
                .equatable()
            }
        }
    }

    private func reasoningBinding(_ id: String) -> Binding<Bool> {
        Binding(
            get: { openReasoning.contains(id) },
            set: { open in
                if open {
                    openReasoning.insert(id)
                } else {
                    openReasoning.remove(id)
                }
            })
    }

    private func batchBinding(_ id: String) -> Binding<Bool> {
        Binding(
            get: { openBatches.contains(id) },
            set: { open in
                if open {
                    openBatches.insert(id)
                } else {
                    openBatches.remove(id)
                }
            })
    }

    private func toolBinding(_ id: String) -> Binding<Bool> {
        Binding(
            get: { openTools.contains(id) },
            set: { open in
                if open {
                    openTools.insert(id)
                } else {
                    openTools.remove(id)
                }
            })
    }
}

enum ConversationDuration {
    /// 「12 秒」「3 分 51 秒」「1 时 2 分」。
    static func label(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds.rounded()))
        if total >= 3600 {
            let hours = total / 3600
            let minutes = (total % 3600) / 60
            return minutes > 0
                ? L10n.format("%lld 时 %lld 分", Int64(hours), Int64(minutes))
                : L10n.format("%lld 时", Int64(hours))
        }
        if total >= 60 {
            let minutes = total / 60
            let remaining = total % 60
            return remaining > 0
                ? L10n.format("%lld 分 %lld 秒", Int64(minutes), Int64(remaining))
                : L10n.format("%lld 分", Int64(minutes))
        }
        return L10n.format("%lld 秒", Int64(total))
    }
}
