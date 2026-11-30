// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 思考块：收起时只露一行摘要，展开是左侧竖线 + 最高 240pt 的滚动正文。
///
/// 流式期间收起态只排「最后一行非空文本」，已累积的思考不参与布局；
/// 这是长思考不把主线程拖死的硬约束。
struct ConversationReasoningRow: View, Equatable {
    let step: ConversationReasoningStep
    let isLive: Bool
    let animateStreaming: Bool
    let liveStartedAt: Date?
    let isOpen: Bool
    let onToggle: () -> Void

    @State private var hovering = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    nonisolated static func == (lhs: ConversationReasoningRow, rhs: ConversationReasoningRow) -> Bool {
        lhs.step == rhs.step
            && lhs.isLive == rhs.isLive
            && lhs.animateStreaming == rhs.animateStreaming
            && lhs.liveStartedAt == rhs.liveStartedAt
            && lhs.isOpen == rhs.isOpen
    }

    private var tail: String? {
        guard isLive, !isOpen else { return nil }
        let lines = step.text.replacingOccurrences(of: "\r\n", with: "\n").split(
            separator: "\n", omittingEmptySubsequences: false)
        for line in lines.reversed() {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            trigger

            if isOpen {
                content
                    .padding(.top, 10)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : Motion.settle, value: isOpen)
    }

    private var trigger: some View {
        Button {
            withAnimation(reduceMotion ? nil : Motion.settle) { onToggle() }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "brain.head.profile")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(hovering ? DS.text2 : DS.text3)
                    .frame(width: 14)

                label
                    .fixedSize(horizontal: true, vertical: false)

                if let tail {
                    // 从行首读，别从单词中间开始；左缘不再逐字渐隐。
                    Text(tail)
                        .font(DS.Font.prose(13))
                        .foregroundStyle(DS.text3)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                Image(systemName: "chevron.right")
                    .font(.system(size: 8.5, weight: .bold))
                    .foregroundStyle(DS.text3)
                    .rotationEffect(.degrees(isOpen ? 90 : 0))
                    .opacity(isOpen || hovering ? 1 : 0)
                    .frame(width: 10)

                if tail == nil {
                    Spacer(minLength: 0)
                }
            }
            .frame(height: 22)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plainHit)
        .onHover { value in
            withAnimation(reduceMotion ? nil : Motion.quick) { hovering = value }
        }
        .help(isOpen ? L10n.t("收起思考") : L10n.t("展开思考"))
        .accessibilityLabel(isLive ? L10n.t("正在思考") : L10n.t("思考"))
        .accessibilityValue(isOpen ? L10n.t("已展开") : L10n.t("已收起"))
    }

    @ViewBuilder
    private var label: some View {
        if isLive, !isOpen {
            ShimmerLabel(text: L10n.t("正在思考"), active: animateStreaming)
        } else {
            HStack(spacing: 6) {
                Text(L10n.t("思考"))
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(hovering ? DS.text : DS.text2)
                durationLabel
            }
        }
    }

    @ViewBuilder
    private var durationLabel: some View {
        if let duration = step.duration, duration > 0 {
            Text(L10n.format("持续了 %@", ConversationDuration.label(duration)))
                .font(.system(size: 11.5))
                .foregroundStyle(DS.text3)
                .monospacedDigit()
        } else if isLive, let start = liveStartedAt {
            TimelineView(.periodic(from: start, by: 1)) { context in
                let seconds = max(0, context.date.timeIntervalSince(start))
                Text(
                    seconds < 1
                        ? L10n.t("持续了几秒")
                        : L10n.format("持续了 %@", ConversationDuration.label(seconds))
                )
                .font(.system(size: 11.5))
                .foregroundStyle(DS.text3)
                .monospacedDigit()
            }
        }
    }

    private var content: some View {
        HStack(alignment: .top, spacing: 0) {
            Rectangle()
                .fill(DS.line2)
                .frame(width: 2)

            if isLive {
                liveContent
                    .padding(.leading, 14)
            } else {
                ScrollView(.vertical) {
                    Text(step.text)
                        .font(DS.Font.prose(13))
                        .lineSpacing(3)
                        .foregroundStyle(DS.text3)
                        .textSelectable(true)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .scrollIndicators(.never)
                .frame(maxHeight: 240)
                .padding(.leading, 14)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var liveContent: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                Text(step.text)
                    .font(DS.Font.prose(13))
                    .lineSpacing(3)
                    .foregroundStyle(DS.text3)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .id("reasoning-bottom")
            }
            .scrollIndicators(.never)
            .frame(maxHeight: 240)
            .onAppear { scrollToBottom(proxy) }
            .onChange(of: step.text) { _, _ in scrollToBottom(proxy) }
        }
        .mask {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                    .frame(height: 12)
                Rectangle().fill(Color.black)
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: 12)
            }
        }
    }

    private func scrollToBottom(_ proxy: ScrollViewProxy) {
        guard isLive else { return }
        proxy.scrollTo("reasoning-bottom", anchor: .bottom)
    }
}

/// 运行态标签的扫光。关闭动态效果时退回静态次级文字。
struct ShimmerLabel: View {
    let text: String
    var active: Bool = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if active, !reduceMotion {
            TimelineView(.animation(minimumInterval: 1.0 / 24.0)) { context in
                let phase =
                    context.date.timeIntervalSinceReferenceDate
                    .truncatingRemainder(dividingBy: 1.8) / 1.8
                Text(text)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(
                        LinearGradient(
                            stops: [
                                .init(color: DS.text3, location: max(0, phase - 0.3)),
                                .init(color: DS.text, location: phase),
                                .init(color: DS.text3, location: min(1, phase + 0.3)),
                            ],
                            startPoint: .leading,
                            endPoint: .trailing))
            }
        } else {
            Text(text)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(DS.text3)
        }
    }
}
