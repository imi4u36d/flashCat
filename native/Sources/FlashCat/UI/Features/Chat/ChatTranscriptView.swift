// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 对话转录区：按「轮」而不是按消息渲染。
///
/// 阅读语义对齐 ZCode v4：
/// - 用户问题与它下面的 assistant 工作是一轮，虚拟列表不把一轮拆开；
/// - 工作历史在结束后折成「已工作 N 秒」，最终正文始终留在折叠区外；
/// - 流式这一轮只更新自己的尾巴，已结束的轮通过 `Equatable` 跳过重排。
struct ChatTranscriptView: View {
    @ObservedObject var chat: ChatStore
    let threadID: String
    let isActive: Bool
    let bubbleMaxWidth: CGFloat
    let activeEngineName: String
    let supportsVideo: Bool
    let shortModelName: (String) -> String
    let onEdit: (ChatMessage) -> Void
    let onBranch: (UUID) -> Void
    let onRegenerate: () -> Void

    @State private var atBottom = true
    /// 用户正在主动滚动时，内容长高不再把视图拽回底部。
    @State private var userScrolling = false
    /// 「加载更早」按会话记：换一段会话各算各的，删掉会话也只是留个用不到的键。
    @State private var earlierBatches: [String: Int] = [:]
    /// 合并同一帧内的多次滚动请求，避免高度变化与状态变更连续两次触发 `scrollTo`
    /// 以及写状态触发的额外 `body` 重算。
    @State private var scrollCoalescer = ScrollCoalescer()
    /// 已结束的轮次只随消息集合变化重算；流式 token 只碰最后一段。
    @State private var turnCache = ConversationTurnCache()
    /// 点过左侧轮次条之后，那一轮保持高亮；回到底部就交还给最后一轮。
    @State private var jumpedTurnID: String?
    /// 视口内至少露出一部分的轮次；用来在没有点击时也高亮当前轮。
    @State private var visibleTurnIDs: Set<String> = []
    @State private var scrolledActiveTurnID: String?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// 转录一次排进布局的正文上限（UTF-8 字节）。
    static let transcriptUTF8Budget = 24_000
    /// 「加载更早」一次补多少条。
    static let loadEarlierBatch = 40

    static func budgetedMessageCount(_ messages: [ChatMessage]) -> Int {
        var bytes = 0
        var count = 0
        for message in messages.reversed() {
            if count > 0 {
                bytes += message.content.utf8.count + (message.reasoning?.utf8.count ?? 0)
            }
            count += 1
            if bytes >= transcriptUTF8Budget { break }
        }
        return max(1, count)
    }

    private var windowCount: Int {
        Self.budgetedMessageCount(chat.messages) + (earlierBatches[threadID] ?? 0)
    }

    private var visibleMessages: [ChatMessage] {
        guard chat.messages.count > windowCount else { return chat.messages }
        return Array(chat.messages.suffix(windowCount))
    }

    /// 正在流式的那一段（从它前面的 user 开始）每帧重建；它之前的历史走缓存。
    private func splitLiveMessages(
        _ messages: [ChatMessage]
    ) -> (
        settled: [ChatMessage], live: [ChatMessage]
    ) {
        guard let streamingIndex = messages.lastIndex(where: { $0.streaming }) else {
            return (messages, [])
        }
        var start = streamingIndex
        while start > 0 {
            start -= 1
            if messages[start].role == "user" {
                return (Array(messages[..<start]), Array(messages[start...]))
            }
        }
        return (Array(messages[..<streamingIndex]), Array(messages[streamingIndex...]))
    }

    var body: some View {
        let messages = visibleMessages
        let parts = splitLiveMessages(messages)
        let turns =
            turnCache.turns(for: parts.settled, threadID: threadID)
            + ConversationTurnBuilder.build(from: parts.live)

        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 28) {
                    if chat.messages.count > messages.count {
                        Button {
                            let anchor = turns.first?.id
                            earlierBatches[threadID, default: 0] += Self.loadEarlierBatch
                            if let anchor {
                                DispatchQueue.main.async {
                                    proxy.scrollTo(anchor, anchor: .top)
                                }
                            }
                        } label: {
                            Label(
                                L10n.format(
                                    "加载更早的 %lld 条",
                                    Int64(
                                        min(
                                            Self.loadEarlierBatch,
                                            chat.messages.count - messages.count))),
                                systemImage: "arrow.up")
                        }
                        .buttonStyle(.ds(.ghost, size: .small))
                        .frame(maxWidth: .infinity)
                    }

                    ForEach(turns) { turn in
                        turnView(turn, isLast: turn.id == turns.last?.id)
                            .id(turn.id)
                            .onScrollVisibilityChange(threshold: 0.15) { visible in
                                if visible {
                                    visibleTurnIDs.insert(turn.id)
                                } else {
                                    visibleTurnIDs.remove(turn.id)
                                }
                                if let first = turns.first(where: { visibleTurnIDs.contains($0.id) }) {
                                    scrolledActiveTurnID = first.id
                                }
                            }
                    }

                    Color.clear
                        .frame(height: 1)
                        .id("bottom")
                }
                .padding(.horizontal, ChatColumn.contentInset)
                .padding(.top, 28)
                .padding(.bottom, 44)
            }
            // 让出原生工具栏那一条；滚到标题栏下面的正文由 ChatPage 的实底盖住。
            .contentMargins(.top, ChatChrome.topBarHeight, for: .scrollContent)
            .scrollIndicators(.never)
            // 首次落位只给 `initialOffset`：新会话、切回会话时窗口外的行还没量
            // 高度，`scrollTo` 会算出内容中段的偏移。`.sizeChanges` 不能要底部
            // 锚点——展开工作历史 / 工具行是用户主动的，锚点会把整页往上顶，
            // 看起来像上面的内容在变矮；生长跟随只在生成态自己钉底。
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .onScrollPhaseChange { _, newPhase in
                userScrolling =
                    newPhase == .interacting || newPhase == .tracking || newPhase == .decelerating
                if userScrolling { jumpedTurnID = nil }
            }
            .onScrollGeometryChange(for: Bool.self) { geometry in
                geometry.contentSize.height <= geometry.containerSize.height
                    || geometry.contentOffset.y + geometry.containerSize.height
                        >= geometry.contentSize.height - 40
            } action: { _, bottom in
                guard isActive else { return }
                if bottom {
                    if !atBottom {
                        withAnimation(reduceMotion ? nil : Motion.quick) { atBottom = true }
                    }
                } else if !chat.generating || userScrolling {
                    if atBottom {
                        withAnimation(reduceMotion ? nil : Motion.quick) { atBottom = false }
                    }
                }
            }
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentSize.height
            } action: { oldHeight, newHeight in
                guard isActive, oldHeight > 0, abs(newHeight - oldHeight) > 1 else { return }
                if newHeight > oldHeight {
                    guard chat.generating, atBottom, !userScrolling else { return }
                    scheduleScroll(proxy)
                } else if atBottom, !userScrolling {
                    // 历史收起 / 工具行合拢时偏移还停在旧高度上，贴底的人本来就该
                    // 留在底部，这里再钉一次，顺带把偏移拉回有效范围。
                    scheduleScroll(proxy)
                }
            }
            .onChange(of: chat.messages.count) { _, count in
                guard isActive else { return }
                DispatchQueue.main.async {
                    if count == 0 {
                        atBottom = true
                        proxy.scrollTo("bottom", anchor: .bottom)
                    } else {
                        restoreBottom(proxy, animated: true)
                    }
                }
            }
            .onChange(of: chat.generating) { _, generating in
                if isActive, !generating, atBottom {
                    scheduleScroll(proxy)
                }
            }
            .onChange(of: isActive) { _, active in
                if active, atBottom {
                    scheduleScroll(proxy, force: true)
                }
            }
            .id(threadID)
            .overlay(alignment: .leading) {
                if turns.count >= 2 {
                    ConversationTurnRail(
                        turns: turns,
                        activeID: atBottom
                            ? turns.last?.id
                            : (jumpedTurnID ?? scrolledActiveTurnID)
                    ) { id in
                        jumpedTurnID = id
                        if reduceMotion {
                            proxy.scrollTo(id, anchor: .top)
                        } else {
                            withAnimation(Motion.glide) {
                                proxy.scrollTo(id, anchor: .top)
                            }
                        }
                    }
                    .padding(.leading, 4)
                    // 靠上排列，别再让三根小横条漂在视口正中间；
                    // 顶部让出工具栏和首条内容。
                    .padding(.top, ChatChrome.topBarHeight + 28)
                    .frame(maxHeight: .infinity, alignment: .top)
                }
            }
            .overlay(alignment: .bottom) {
                if !atBottom {
                    LatestScrollButton {
                        scroll(proxy, animated: true, force: true)
                    }
                    .padding(.bottom, 20)
                    .transition(.opacity.animation(reduceMotion ? nil : Motion.quick))
                }
            }
        }
        .onChange(of: atBottom) { _, bottom in
            if bottom { jumpedTurnID = nil }
        }
        .onChange(of: threadID) { _, newID in
            earlierBatches.removeValue(forKey: newID)
            atBottom = true
            jumpedTurnID = nil
            visibleTurnIDs.removeAll()
            scrolledActiveTurnID = nil
        }
    }

    /// 正在生成的那一轮订阅 live store，其余轮次仍走 `Equatable` 缓存。
    @ViewBuilder
    private func turnView(_ turn: ConversationTurn, isLast: Bool) -> some View {
        let modelName = turn.assistant?.model.map(shortModelName) ?? activeEngineName
        if turn.isRunning {
            LiveConversationTurnView(
                turn: turn,
                live: chat.live,
                modelName: modelName,
                startupStage: chat.chatStartupStage,
                maxBubbleWidth: bubbleMaxWidth,
                isLast: isLast,
                canRegenerate: !supportsVideo && !chat.generating,
                canBranch: !chat.generating,
                animateStreaming: isActive && turn.isRunning,
                onEdit: { message in onEdit(message) },
                onBranch: onBranch,
                onRegenerate: onRegenerate)
        } else {
            ConversationTurnView(
                turn: turn,
                modelName: modelName,
                startupStage: chat.chatStartupStage,
                maxBubbleWidth: bubbleMaxWidth,
                isLast: isLast,
                canRegenerate: !supportsVideo && !chat.generating,
                canBranch: !chat.generating,
                animateStreaming: isActive && turn.isRunning,
                onEdit: { message in onEdit(message) },
                onBranch: onBranch,
                onRegenerate: onRegenerate
            )
            .equatable()
        }
    }

    private func scheduleScroll(_ proxy: ScrollViewProxy, animated: Bool = false, force: Bool = false) {
        guard force || (atBottom && !userScrolling) else { return }
        guard !scrollCoalescer.scheduled else { return }
        scrollCoalescer.scheduled = true
        DispatchQueue.main.async {
            scrollCoalescer.scheduled = false
            guard force || (atBottom && !userScrolling) else { return }
            scroll(proxy, animated: animated, force: force)
        }
    }

    private func restoreBottom(_ proxy: ScrollViewProxy, animated: Bool) {
        guard !chat.messages.isEmpty else {
            atBottom = true
            return
        }
        scroll(proxy, animated: false, force: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
            guard atBottom else { return }
            scroll(proxy, animated: false, force: true)
        }
        if animated {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                guard atBottom else { return }
                scroll(proxy, animated: false, force: true)
            }
        }
    }

    private func scroll(_ proxy: ScrollViewProxy, animated: Bool, force: Bool = false) {
        guard force || atBottom else { return }
        if animated, !reduceMotion {
            withAnimation(Motion.glide) { proxy.scrollTo("bottom", anchor: .bottom) }
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
        atBottom = true
    }
}

/// 已结束轮次的投影缓存。流式 token 每秒几十次，不能每次都把整段历史里的
/// 思考重新 `count` / `dropFirst` 一遍；这里用消息身份与长度做一次廉价指纹，
/// 只有集合或内容真的变了才重算。
@MainActor
private final class ConversationTurnCache {
    private var fingerprint: Int?
    private var turns: [ConversationTurn] = []

    func turns(for messages: [ChatMessage], threadID: String) -> [ConversationTurn] {
        var hasher = Hasher()
        hasher.combine(threadID)
        hasher.combine(messages.count)
        for message in messages {
            hasher.combine(message.id)
            hasher.combine(message.streaming)
            hasher.combine(message.interrupted)
            hasher.combine(message.content.utf8.count)
            hasher.combine(message.reasoning?.utf8.count ?? -1)
            hasher.combine(message.toolCalls.count)
            hasher.combine(message.toolResults.count)
            hasher.combine(message.activity.count)
            if let seconds = message.seconds { hasher.combine(seconds) }
        }
        let next = hasher.finalize()
        if next == fingerprint { return turns }
        fingerprint = next
        turns = ConversationTurnBuilder.build(from: messages)
        return turns
    }
}

@MainActor
private final class ScrollCoalescer {
    var scheduled = false
}
