// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import SwiftUI

/// 一轮对话：用户问题在上，assistant 的工作历史与最终正文在下。
///
/// 对齐 ZCode v4 的阅读顺序：
/// `userInput -> assistantHistory（可折叠）-> latestAssistantText -> 运行反馈`。
/// 不再为每条 assistant 消息画模型身份行；模型信息收进正文下方的操作行。
struct ConversationTurnView: View, Equatable {
    let turn: ConversationTurn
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

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// 悬停过一次就允许选中：可选文本在 macOS 上是独立的可选择实现，
    /// 整页历史都开着会让切会话的首帧明显变慢。
    @State private var hasHovered = false
    @State private var hoveringRow = false
    @State private var copied = false
    @State private var seedCopied = false
    @State private var copyResetTask: Task<Void, Never>?
    @State private var seedResetTask: Task<Void, Never>?

    nonisolated static func == (lhs: ConversationTurnView, rhs: ConversationTurnView) -> Bool {
        lhs.turn == rhs.turn
            && lhs.modelName == rhs.modelName
            && lhs.startupStage == rhs.startupStage
            && lhs.maxBubbleWidth == rhs.maxBubbleWidth
            && lhs.isLast == rhs.isLast
            && lhs.canRegenerate == rhs.canRegenerate
            && lhs.canBranch == rhs.canBranch
            && lhs.animateStreaming == rhs.animateStreaming
    }

    /// 可选文本在 macOS 上是一份独立的可选择实现，每段正文一份。最后一条
    /// 静止的消息默认可选；正在流式的那一轮要悬停才开——流式每帧都会重排
    /// 尾巴，可选文本会让这一帧的成本接近翻倍（实测 25KB 正文 17ms → 38ms）。
    private var allowsSelection: Bool {
        hasHovered || (isLast && turn.assistant?.streaming != true)
    }
    private var showsActions: Bool { hoveringRow || isLast }
    /// ZCode 的用户气泡固定收在 576pt 内；列再宽也不让提问横贯整页。
    private var resolvedBubbleWidth: CGFloat { min(maxBubbleWidth, 576) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let user = turn.user {
                userSection(user)
            }

            if let assistant = turn.assistant {
                // 被停止 / 没有最终正文时工作历史强制展开；即使没有工作步骤，
                // 也要留下唯一的一条「已停止」状态，不能在正文和页脚再重复。
                if turn.hasWork || turn.isInterrupted {
                    ConversationWorkHistoryView(
                        turn: turn,
                        animateStreaming: animateStreaming)
                }

                answerSection(assistant)

                if turn.isRunning {
                    if let startupStage, !startupStage.isEmpty,
                        turn.workItems.isEmpty, turn.liveReasoning.isEmpty
                    {
                        Text(L10n.t(startupStage))
                            .font(.system(size: 11.5))
                            .foregroundStyle(DS.text3)
                            .lineLimit(1)
                    }
                    ConversationWorkingIndicator(
                        startedAt: turn.startedAt ?? assistant.createdAt ?? Date())
                }

                // 操作行进入轮的实际高度。绝对定位的 26pt 偏移会压到下一个
                // 块；这里始终保留 24pt 行高，悬停 / 最后一轮只改透明度。
                if !assistant.streaming {
                    assistantActions(assistant)
                        .opacity(showsActions ? 1 : 0)
                        .allowsHitTesting(showsActions)
                        .accessibilityHidden(!showsActions)
                        .animation(reduceMotion ? nil : Motion.quick, value: showsActions)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onHover { value in
            if value, !hasHovered { hasHovered = true }
            withAnimation(reduceMotion ? nil : Motion.quick) { hoveringRow = value }
        }
        .onDisappear {
            copyResetTask?.cancel()
            copyResetTask = nil
            seedResetTask?.cancel()
            seedResetTask = nil
        }
    }

    // MARK: User

    private func userSection(_ message: ChatMessage) -> some View {
        VStack(alignment: .trailing, spacing: 8) {
            userAttachments(message)

            if !message.content.isEmpty {
                let shape = UnevenRoundedRectangle(
                    topLeadingRadius: 14,
                    bottomLeadingRadius: 14,
                    bottomTrailingRadius: 14,
                    topTrailingRadius: 5,
                    style: .continuous)
                Text(message.content)
                    .font(DS.Font.prose(15))
                    .lineSpacing(3)
                    .foregroundStyle(DS.text)
                    .textSelectable(allowsSelection)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(shape.fill(DS.surface))
                    .overlay(shape.strokeBorder(DS.line, lineWidth: 1))
            }

            if !message.streaming {
                userActionsRow(message)
                    .opacity(hoveringRow || isLast ? 1 : 0)
                    .allowsHitTesting(hoveringRow || isLast)
                    .accessibilityHidden(!(hoveringRow || isLast))
                    .animation(reduceMotion ? nil : Motion.quick, value: hoveringRow)
            }
        }
        .frame(maxWidth: resolvedBubbleWidth, alignment: .trailing)
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private func userActionsRow(_ message: ChatMessage) -> some View {
        HStack(spacing: 1) {
            MessageActionButton(
                systemName: copied ? "checkmark" : "doc.on.doc",
                help: copied ? L10n.t("已复制") : L10n.t("复制问题"),
                tint: copied ? DS.accent : DS.text2,
                action: { copy(message.content) })
            // 带附件的消息编辑后拿不回文件 / 图片上下文，先不给重发入口。
            if message.attachmentNames.isEmpty, message.userImagePaths.isEmpty {
                MessageActionButton(
                    systemName: "pencil",
                    help: L10n.t("编辑并重发"),
                    action: { onEdit(message) })
            }
        }
        .padding(.horizontal, 4)
        .frame(height: 24)
        .background(Capsule().fill(DS.surface))
    }

    @ViewBuilder
    private func userAttachments(_ message: ChatMessage) -> some View {
        if !message.attachmentNames.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(message.attachmentNames, id: \.self) { name in
                        HStack(spacing: 5) {
                            Image(systemName: "paperclip")
                                .font(.system(size: 9, weight: .medium))
                            Text(name)
                                .font(.system(size: 10.5))
                                .lineLimit(1)
                                .truncationMode(.middle)
                                .frame(maxWidth: 160, alignment: .leading)
                        }
                        .foregroundStyle(DS.text2)
                        .padding(.horizontal, 8)
                        .frame(height: 24)
                        .background(Capsule().fill(DS.surface))
                        .help(name)
                    }
                }
            }
            .frame(maxWidth: resolvedBubbleWidth, alignment: .trailing)
        }

        if !message.userImagePaths.isEmpty {
            HStack(alignment: .top, spacing: 8) {
                ForEach(Array(message.userImagePaths.prefix(3)), id: \.self) { path in
                    userImageThumb(path: path, maxWidth: 96)
                }
            }
            .frame(maxWidth: resolvedBubbleWidth, alignment: .trailing)
        }

        if !referenceImagePaths(message).isEmpty || !referenceClipPaths(message).isEmpty {
            referenceStrip(message)
        }
    }

    private func referenceImagePaths(_ message: ChatMessage) -> [String] {
        message.videoReferenceImagePaths ?? []
    }

    private func referenceClipPaths(_ message: ChatMessage) -> [String] {
        message.videoReferenceClipPaths ?? []
    }

    private func referenceStrip(_ message: ChatMessage) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 8) {
                ForEach(Array(referenceImagePaths(message).enumerated()), id: \.offset) { item in
                    VStack(alignment: .leading, spacing: 3) {
                        userImageThumb(path: item.element, maxWidth: 120)
                        Text(L10n.format("参考图 %lld", Int64(item.offset + 1)))
                            .font(.system(size: 9))
                            .foregroundStyle(DS.text3)
                    }
                }
                ForEach(Array(referenceClipPaths(message).enumerated()), id: \.offset) { item in
                    VStack(alignment: .leading, spacing: 3) {
                        ZStack {
                            DS.rect(DS.Radius.xl)
                                .fill(DS.bg)
                            Image(systemName: "film")
                                .font(.system(size: 18))
                                .foregroundStyle(DS.text3)
                        }
                        .frame(width: 120, height: 68)
                        Text(L10n.format("参考视频 %lld", Int64(item.offset + 1)))
                            .font(.system(size: 9))
                            .foregroundStyle(DS.text3)
                    }
                    .help((item.element as NSString).lastPathComponent)
                }
            }
        }
        .frame(maxWidth: resolvedBubbleWidth, alignment: .trailing)
    }

    @ViewBuilder
    private func userImageThumb(path: String, maxWidth: CGFloat) -> some View {
        if MediaFiles.exists(path) {
            AsyncChatThumbnail(
                path: path,
                maxPixel: maxWidth * 2,
                contentMode: .fill
            ) {
                DS.rect(DS.Radius.xl)
                    .fill(DS.bg)
                    .frame(width: maxWidth, height: maxWidth)
            } missingView: {
                EmptyView()
            }
            .frame(width: maxWidth, height: maxWidth)
            .clipShape(DS.rect(DS.Radius.xl))
        }
    }

    // MARK: Assistant answer

    @ViewBuilder
    private func answerSection(_ message: ChatMessage) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            let series =
                message.imagePaths.isEmpty
                ? (message.imagePath.map { [$0] } ?? [])
                : message.imagePaths
            if !series.isEmpty {
                imageSeries(series)
            }
            if let path = message.videoPath {
                VideoBubble(path: path)
            }

            if message.content.isEmpty {
                if message.streaming {
                    if let stage = message.toolStage, !stage.isEmpty {
                        progressLine(stage)
                    } else if let progress = message.imageProgress, !progress.isEmpty {
                        progressLine(progress)
                    } else if let progress = message.videoProgress, !progress.isEmpty {
                        progressLine(progress)
                    }
                }
            } else {
                StreamingMarkdownView(
                    text: message.content,
                    streaming: message.streaming,
                    isActive: animateStreaming,
                    fillsWidth: true,
                    style: .chat,
                    allowsSelection: allowsSelection)
            }

            if hasMediaNotes(message) {
                mediaNotes(message)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func progressLine(_ text: String) -> some View {
        HStack(spacing: 6) {
            ProgressView().controlSize(.mini)
            Text(L10n.t(text))
                .font(.system(size: 12))
                .foregroundStyle(DS.text3)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private func imageSeries(_ paths: [String]) -> some View {
        if paths.count == 1 {
            imageBubble(path: paths[0])
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(paths.enumerated()), id: \.offset) { index, path in
                        imageBubble(path: path, maxWidth: 240, maxHeight: 240)
                            .overlay(alignment: .topLeading) {
                                Text("\(index + 1)")
                                    .font(.system(size: 9, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1.5)
                                    .background(.black.opacity(0.42), in: Capsule())
                                    .padding(6)
                            }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func imageBubble(
        path: String,
        maxWidth: CGFloat = 420,
        maxHeight: CGFloat = 420
    ) -> some View {
        if MediaFiles.exists(path) {
            AsyncChatThumbnail(
                path: path,
                maxPixel: maxWidth * 2,
                contentMode: .fit
            ) {
                DS.rect(DS.Radius.lg)
                    .fill(DS.bg)
                    .frame(width: min(maxWidth, 240), height: min(maxHeight, 180))
                    .overlay(ProgressView().controlSize(.small))
            } missingView: {
                Text(L10n.format("图片已被移除：%@", path))
                    .font(.system(size: 10.5))
                    .foregroundStyle(DS.text3)
                    .textSelection(.enabled)
            }
            .frame(maxWidth: maxWidth, maxHeight: maxHeight)
            .clipShape(DS.rect(DS.Radius.lg))
            .onTapGesture { NSWorkspace.shared.open(URL(fileURLWithPath: path)) }
            .help(L10n.t("点击用「预览」打开"))
            .contextMenu {
                Button(L10n.t("在访达中显示")) {
                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                }
                Button(L10n.t("复制图像")) { copyImage(path: path) }
            }
        } else {
            Text(L10n.format("图片已被移除：%@", path))
                .font(.system(size: 10.5))
                .foregroundStyle(DS.text3)
                .textSelection(.enabled)
        }
    }

    private func hasMediaNotes(_ message: ChatMessage) -> Bool {
        message.imageNote?.isEmpty == false
            || message.videoNote?.isEmpty == false
            || message.imageSeed != nil
    }

    private func mediaNotes(_ message: ChatMessage) -> some View {
        HStack(spacing: 10) {
            if let note = message.imageNote, !note.isEmpty {
                Text(note)
            }
            if let seed = message.imageSeed {
                seedBadge(seed)
            }
            if let note = message.videoNote, !note.isEmpty {
                Text(note)
            }
        }
        .font(DS.Font.proseNumber(11.5))
        .foregroundStyle(DS.text3)
        .lineLimit(1)
    }

    private func seedBadge(_ seed: Int) -> some View {
        Button {
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            pasteboard.setString(String(seed), forType: .string)
            seedResetTask?.cancel()
            withAnimation(reduceMotion ? nil : Motion.quick) { seedCopied = true }
            seedResetTask = Task {
                try? await Task.sleep(for: .seconds(1.5))
                guard !Task.isCancelled else { return }
                withAnimation(reduceMotion ? nil : Motion.quick) { seedCopied = false }
            }
        } label: {
            Text(verbatim: seedCopied ? L10n.t("已复制") : "seed " + String(seed))
                .font(DS.Font.mono(10.5))
                .foregroundStyle(seedCopied ? DS.accent : DS.text2)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(DS.rect(DS.Radius.sm).fill(DS.bg))
                .contentShape(DS.rect(DS.Radius.sm))
        }
        .buttonStyle(.plainHit)
        .help(L10n.t("点击复制 seed"))
        .animation(reduceMotion ? nil : Motion.quick, value: seedCopied)
    }

    // MARK: Assistant actions

    private func assistantActions(_ message: ChatMessage) -> some View {
        HStack(spacing: 2) {
            if !message.content.isEmpty {
                MessageActionButton(
                    systemName: copied ? "checkmark" : "doc.on.doc",
                    help: copied ? L10n.t("已复制") : L10n.t("复制回答"),
                    tint: copied ? DS.accent : DS.text2,
                    action: { copy(message.content) })
            }

            if canBranch {
                MessageActionButton(
                    systemName: "arrow.triangle.branch",
                    help: L10n.t("从这里分支"),
                    action: { onBranch(message.id) })
            }

            if isLast, canRegenerate {
                MessageActionButton(
                    systemName: "arrow.clockwise",
                    help: L10n.t("重新生成这轮回答"),
                    action: onRegenerate)
            }

            detailsLabel(message)
            Spacer(minLength: 0)
        }
        .frame(height: 24)
    }

    @ViewBuilder
    private func detailsLabel(_ message: ChatMessage) -> some View {
        let parts = detailsParts(message)
        if !parts.isEmpty {
            Text(parts.joined(separator: " · "))
                .font(.system(size: 11))
                .foregroundStyle(DS.text3)
                .monospacedDigit()
                .lineLimit(1)
                .padding(.leading, 6)
        }
    }

    private func detailsParts(_ message: ChatMessage) -> [String] {
        var parts: [String] = []
        if !modelName.isEmpty { parts.append(modelName) }
        if let rate = message.rateText { parts.append(rate) }
        if message.tokenCount > 0 {
            parts.append("\(message.tokenCount.formatted()) tokens")
        }
        if let ttft = message.firstTokenSeconds, ttft > 0 {
            parts.append(Self.ttftLabel(ttft))
        }
        return parts
    }

    /// 首字用秒读，别把 80.8 秒写成 80852 ms。
    private static func ttftLabel(_ seconds: Double) -> String {
        if seconds >= 1 {
            return L10n.format("首字 %.1f 秒", seconds)
        }
        return L10n.format("首字 %.0f ms", seconds * 1000)
    }

    // MARK: Copy

    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        copyResetTask?.cancel()
        withAnimation(reduceMotion ? nil : Motion.quick) { copied = true }
        copyResetTask = Task {
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            withAnimation(reduceMotion ? nil : Motion.quick) { copied = false }
        }
    }

    private func copyImage(path: String) {
        guard let image = NSImage(contentsOfFile: path) else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.writeObjects([image])
    }
}
