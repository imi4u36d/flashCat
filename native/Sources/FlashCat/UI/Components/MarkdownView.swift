// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import CoreText
import FlashCatCore
import Foundation
import SwiftUI

extension View {
    /// 按 Bool 开关文本选择。`.textSelection` 是泛型修饰符，`.enabled` 与
    /// `.disabled` 是两个不同的类型，三元表达式拼不到一起；这里统一成一个入口。
    @ViewBuilder
    func textSelectable(_ enabled: Bool) -> some View {
        if enabled {
            textSelection(.enabled)
        } else {
            textSelection(.disabled)
        }
    }
}

/// Markdown 的两套排版尺度：资料卡沿用原来的紧凑版，对话正文对齐 Splash 的
/// 15pt / 24pt 阅读节奏（标题、段落间距、代码块与表格也一起换）。
struct MarkdownStyle: Equatable, Hashable {
    var bodySize: CGFloat
    var lineSpacing: CGFloat
    /// 段落之间的额外空隙（合并进单个 `Text` 时用空行模拟）。
    var paragraphSpacing: CGFloat
    var headingSpacing: CGFloat
    var headingSizes: [CGFloat]
    /// 对话正文：代码块与表格是「描边 + 分隔线」而不是一整块卡片。
    var chat: Bool

    static let standard = MarkdownStyle(
        bodySize: 13.5,
        lineSpacing: 5.5,
        paragraphSpacing: 6,
        headingSpacing: 10,
        headingSizes: [18, 16, 14.5, 13.5, 13.5, 13.5],
        chat: false)

    /// Splash：正文 15pt / 行高 24pt，标题 20 / 17 / 15，块间距 14。
    static let chat = MarkdownStyle(
        bodySize: 15,
        lineSpacing: 5,
        paragraphSpacing: 9,
        headingSpacing: 12,
        headingSizes: [20, 17, 15, 15, 15, 15],
        chat: true)

    func headingSize(_ level: Int) -> CGFloat {
        let index = min(max(level - 1, 0), headingSizes.count - 1)
        return headingSizes[index]
    }
}

/// 对话正文的 Markdown 渲染：标题、段落、围栏代码、引用、列表、表格与分隔线。
///
/// 解析是刻意保守的：只认行首语法，inline 用 Foundation 的 Markdown 解析器，
/// 不认识的结构按段落原样显示。流式期间由 `StreamingMarkdownView` 负责拆分，
/// 这里只排一段稳定的文字。
struct MarkdownView: View, Equatable {
    let text: String
    /// 流式消息每次分片都会变成长字符串；把它塞进 LRU 会把已完成消息挤出
    /// 缓存，下一帧又要全部重解析。流式内容走独立的单槽缓存。
    var caching: Bool = true
    /// 对话气泡按文字自身宽度收拢；资料卡等页面仍铺满可用宽度。
    var fillsWidth: Bool = true
    /// 流式吐字时末尾 1~2 个字符的渐显透明度，nil 表示完全不透明。
    var tailFadeAlpha: Double? = nil
    var style: MarkdownStyle = .standard
    /// 是否允许选中文本。可选文本在 macOS 上是一份独立的可选择实现，每段
    /// 正文一份；历史消息默认关掉，悬停过（或就是最后一条）再打开。
    var allowsSelection: Bool = true
    /// 这一段仍可能在变（流式尾巴或正在生长的块）。长代码块据此只排最后
    /// 一段，避免每帧把整个代码块重新排版。
    var streaming: Bool = false

    var body: some View {
        // 连续的文字块（标题、段落）仍然合并成一个 `Text`，保持跨段落拖选与
        // 复制；列表单独成块，标记右对齐成一列；代码块、引用、表格、分隔线各自
        // 独立，避免字符级底色在每行后面画出参差不齐的高亮条。
        let segments = MarkdownRenderCache.segments(for: text, style: style, caching: caching)
        return VStack(alignment: .leading, spacing: style.chat ? 14 : 10) {
            ForEach(Array(segments.enumerated()), id: \.offset) { index, segment in
                switch segment {
                case .text(let composed):
                    let isLast = index == segments.count - 1
                    Text(
                        isLast
                            ? MarkdownComposer.withTailFade(composed, alpha: tailFadeAlpha)
                            : composed
                    )
                    .textSelectable(allowsSelection)
                    .lineSpacing(style.lineSpacing)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: fillsWidth ? .infinity : nil, alignment: .leading)

                case .list(let items):
                    MarkdownListView(items: items, allowsSelection: allowsSelection, style: style)

                case .code(let language, let code):
                    CodeBlockView(
                        language: language, code: code,
                        allowsSelection: allowsSelection, style: style,
                        streaming: streaming)

                case .quote(let composed):
                    QuoteBlockView(
                        composed: composed, allowsSelection: allowsSelection, style: style)

                case .table(let rows):
                    MarkdownTableView(
                        rows: rows, allowsSelection: allowsSelection, style: style)

                case .rule:
                    Rectangle()
                        .fill(DS.line2)
                        .frame(height: 1)
                        .padding(.vertical, 4)
                }
            }
        }
        .frame(maxWidth: fillsWidth ? .infinity : nil, alignment: .leading)
    }
}

/// 流式 Markdown：按 Splash `page.paced` 的节奏把新到的字符逐帧放出来——
/// 每一帧放出剩余积压约 `1 - e^(-dt/100ms)` 的比例，至少一个字符。
///
/// 帧时钟取自 `CADisplayLink`（ProMotion 上 120Hz），不再用 33ms 的休眠。
/// 已封闭的前缀按 `StreamingMarkdownPlan` 拆成稳定的 `MarkdownView`，只有
/// 最后一段和尾巴随字符生长；否则每来一个字都要把整篇重新排版，长回答在
/// 120Hz 下根本追不上。
/// 流式渲染的帧级可变状态。不遵守 `ObservableObject`：没攒够 1 个字符的帧
/// 返回后不触发视图重求值；切分缓存跨帧复用，同段生长时只重排尾巴。
@MainActor
private final class StreamingRuntime {
    var pacer = StreamingTextPacer()
    var planCache = StreamingMarkdownPlanCache()
}

struct StreamingMarkdownView: View {
    let text: String
    let streaming: Bool
    var isActive: Bool = true
    var fillsWidth: Bool = false
    var style: MarkdownStyle = .standard
    var allowsSelection: Bool = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shownUTF8: Int
    /// 当前要追的正文。放在 `@State` 里而不是直接读 `text`：吐字任务会跨
    /// 多次视图重建存活，读捕获时的 `text` 会停在旧长度，模型停顿时最后
    /// 几个字就永远出不来。
    @State private var target: String
    @State private var runtime = StreamingRuntime()

    init(
        text: String,
        streaming: Bool,
        isActive: Bool = true,
        fillsWidth: Bool = false,
        style: MarkdownStyle = .standard,
        allowsSelection: Bool = true
    ) {
        self.text = text
        self.streaming = streaming
        self.isActive = isActive
        self.fillsWidth = fillsWidth
        self.style = style
        self.allowsSelection = allowsSelection
        // 页面打开时已经存在的正文整段显示（Splash 的 `shown[key] ??= text`），
        // 只有之后到达的增量才走逐字节奏。
        _shownUTF8 = State(initialValue: text.utf8.count)
        _target = State(initialValue: text)
    }

    private var isPacing: Bool { streaming && isActive && !reduceMotion }

    private var needsTicks: Bool { isPacing && shownUTF8 < target.utf8.count }

    /// 超过这个长度的静止消息继续保留分块树。生成结束切回单个 `Text`
    /// 会把整篇重新排一遍（25KB 一次 17–38ms），120Hz 下会抖一下；分块树
    /// 此前已经排好，结束后只是把缓存标记从流式换成稳定。
    static let chunkedSettledThreshold = 8_192

    private var usesChunkedLayout: Bool {
        streaming || target.utf8.count > Self.chunkedSettledThreshold
    }

    /// 不含代码块的分块在流式/结束之间保持同一个 `streaming` 值，视图值
    /// 不变，结束那一拍不会把整篇重新排版；只有含围栏的块在结束时切到
    /// 非流式，让长代码从「最后 60 行」展开为全文。
    private func chunkStreamingFlag(hasFence: Bool) -> Bool {
        streaming || !hasFence
    }

    var body: some View {
        Group {
            if usesChunkedLayout {
                let visibleUTF8 = isPacing ? min(shownUTF8, target.utf8.count) : target.utf8.count
                let plan = runtime.planCache.plan(
                    for: target, visibleUTF8: visibleUTF8, style: style)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(plan.chunks.enumerated()), id: \.offset) { _, chunk in
                        MarkdownView(
                            text: chunk.text,
                            caching: true,
                            fillsWidth: fillsWidth,
                            style: style,
                            allowsSelection: allowsSelection,
                            // 整轮生成期间都按流式处理：长代码块只排末尾
                            // 窗口，避免封闭时突然整块展开、抖一大下。
                            streaming: chunkStreamingFlag(hasFence: chunk.hasFence)
                        )
                        .equatable()
                        .padding(.top, chunk.spacingBefore)
                    }
                    if !plan.tail.isEmpty {
                        MarkdownView(
                            text: plan.tail,
                            caching: !streaming,
                            fillsWidth: fillsWidth,
                            style: style,
                            allowsSelection: allowsSelection,
                            streaming: chunkStreamingFlag(hasFence: plan.tailHasFence)
                        )
                        .equatable()
                        .padding(.top, plan.tailSpacing)
                    }
                }
                .frame(maxWidth: fillsWidth ? .infinity : nil, alignment: .leading)
            } else {
                MarkdownView(
                    text: target,
                    caching: true,
                    fillsWidth: fillsWidth,
                    tailFadeAlpha: nil,
                    style: style,
                    allowsSelection: allowsSelection
                )
                .equatable()
            }
        }
        .background {
            if isPacing {
                DisplayLinkTicker(isRunning: needsTicks) { dt in advance(dt: dt) }
                    .frame(width: 1, height: 1)
                    .allowsHitTesting(false)
            }
        }
        .onAppear { sync() }
        .onChange(of: text) { _, _ in sync() }
        .onChange(of: streaming) { _, _ in sync() }
        .onChange(of: isActive) { _, _ in sync() }
        .onChange(of: reduceMotion) { _, _ in sync() }
    }

    private func sync() {
        let previous = target
        target = text
        let totalUTF8 = target.utf8.count
        if !isPacing {
            shownUTF8 = totalUTF8
            runtime.pacer.reset()
            return
        }
        if shownUTF8 > totalUTF8 {
            shownUTF8 = totalUTF8
            runtime.pacer.reset()
            return
        }
        if shownUTF8 > 0, previous != target {
            let prefixMatch =
                previous.utf8.count >= shownUTF8
                && previous.utf8.prefix(shownUTF8).elementsEqual(target.utf8.prefix(shownUTF8))
            if !prefixMatch {
                shownUTF8 = totalUTF8
                runtime.pacer.reset()
                return
            }
        }
        if shownUTF8 >= totalUTF8 {
            runtime.pacer.reset()
        }
    }

    /// 按屏幕刷新帧的真实 `dt` 推进吐字游标：慢流由小数累加器平滑分帧，
    /// 积压较多时按指数比例追上，未攒够 1 个字符的帧直接跳过不重绘。
    private func advance(dt: TimeInterval) {
        let totalUTF8 = target.utf8.count
        guard isPacing, shownUTF8 < totalUTF8 else {
            runtime.pacer.reset()
            return
        }
        let cursor = target.utf8.index(target.startIndex, offsetBy: shownUTF8)
        let remainingUTF8 = totalUTF8 - shownUTF8
        let behind = remainingUTF8 <= 4096 ? target[cursor...].count : max(1, remainingUTF8 / 2)
        let step = runtime.pacer.advance(dt: dt, behind: behind)
        guard step > 0 else { return }
        let nextCursor =
            target.index(cursor, offsetBy: step, limitedBy: target.endIndex) ?? target.endIndex
        let nextUTF8 = target.utf8.distance(from: target.startIndex, to: nextCursor)
        if nextUTF8 != shownUTF8 {
            shownUTF8 = nextUTF8
        }
    }
}

// MARK: - Block Views

/// 列表：标记在一列里右对齐，内容在第二列左对齐；缩进项整体右移。
private struct MarkdownListView: View {
    let items: [MarkdownListItem]
    var allowsSelection: Bool = true
    var style: MarkdownStyle = .standard

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 8) {
            ForEach(items) { item in
                GridRow(alignment: .firstTextBaseline) {
                    Text(item.marker)
                        .font(
                            item.ordered
                                ? DS.Font.proseNumber(style.bodySize)
                                : DS.Font.prose(style.bodySize)
                        )
                        .foregroundStyle(DS.text3)
                        .gridColumnAlignment(.trailing)
                        .padding(.leading, CGFloat(item.indent) * 16)

                    Text(item.content)
                        .lineSpacing(style.lineSpacing)
                        .textSelectable(allowsSelection)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.leading, CGFloat(item.indent) * 16)
                }
            }
        }
        .padding(.leading, 4)
    }
}

private struct CodeBlockView: View {
    let language: String?
    let code: String
    var allowsSelection: Bool = true
    var style: MarkdownStyle = .standard
    /// 代码块还在生成中：正文只排最后一段，避免每帧重排整块。
    var streaming: Bool = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var copied = false
    @State private var hoveringCopy = false
    @State private var resetTask: Task<Void, Never>?

    private var displayLanguage: String {
        guard let language, !language.isEmpty else { return "code" }
        return language.lowercased()
    }

    private var totalLines: Int { CodeLinesView.lineCount(of: code) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(displayLanguage)
                    .font(DS.Font.mono(style.chat ? 11 : 11, weight: .medium))
                    .foregroundStyle(DS.text3)

                if streaming, totalLines > CodeLinesView.streamingLineLimit {
                    // 生成中的长代码只排最后一段；这里说明完整行数，避免
                    // 读者以为开头被丢掉了。生成结束后整块出现。
                    Text(L10n.format("共 %lld 行 · 显示末尾", Int64(totalLines)))
                        .font(.system(size: 10))
                        .foregroundStyle(DS.text4)
                        .lineLimit(1)
                }

                Spacer(minLength: 0)

                Image(systemName: "arrow.left.and.right")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(DS.text4)
                    .help(L10n.t("横向滚动查看完整行"))
                    .accessibilityLabel(L10n.t("横向滚动查看完整行"))

                Button(action: copyCode) {
                    Group {
                        if style.chat {
                            // Splash 的代码块头只有一枚复制图标。
                            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 11, weight: copied ? .semibold : .regular))
                                .frame(width: 22, height: 22)
                        } else {
                            HStack(spacing: 4) {
                                Image(systemName: copied ? "checkmark" : "doc.on.doc")
                                    .font(.system(size: 10, weight: copied ? .semibold : .regular))
                                Text(L10n.t(copied ? "已复制" : "复制"))
                                    .font(DS.Font.xs)
                            }
                        }
                    }
                    .foregroundStyle(copied ? DS.accent : (hoveringCopy ? DS.text : DS.text3))
                    .contentTransition(.symbolEffect(.replace))
                    .padding(.horizontal, style.chat ? 3 : 6)
                    .padding(.vertical, 3)
                    .background(DS.rect(DS.Radius.sm).fill(hoveringCopy ? DS.hover : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plainHit)
                .onHover { hoveringCopy = $0 }
                .help(L10n.t(copied ? "已复制" : "复制代码"))
                .accessibilityLabel(L10n.t(copied ? "已复制" : "复制代码"))
                .animation(reduceMotion ? nil : DS.Motion.snappy, value: copied)
                .animation(reduceMotion ? nil : DS.Motion.snappy, value: hoveringCopy)
            }
            .padding(.leading, style.chat ? 14 : 12)
            .padding(.trailing, style.chat ? 8 : 12)
            .frame(height: style.chat ? 32 : 30)
            .background(style.chat ? DS.bg.opacity(0.75) : DS.surface)

            Rectangle()
                .fill(DS.line)
                .frame(height: 1)

            CodeLinesView(
                code: code,
                allowsSelection: allowsSelection,
                style: style,
                streaming: streaming)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            DS.rect(style.chat ? 12 : DS.Radius.md)
                .fill(style.chat ? DS.surface.opacity(0.82) : DS.bg)
        )
        .overlay {
            if style.chat {
                DS.rect(12).strokeBorder(
                    LinearGradient(
                        colors: [DS.glassSpecular.opacity(0.7), DS.line2],
                        startPoint: .top,
                        endPoint: .bottom),
                    lineWidth: 1)
            } else {
                DS.rect(DS.Radius.md).strokeBorder(DS.line2, lineWidth: 1)
            }
        }
        .clipShape(DS.rect(style.chat ? 12 : DS.Radius.md))
        .onDisappear {
            resetTask?.cancel()
            resetTask = nil
        }
    }

    private func copyCode() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(code, forType: .string)
        resetTask?.cancel()
        withAnimation(reduceMotion ? nil : DS.Motion.snappy) { copied = true }
        resetTask = Task {
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            withAnimation(reduceMotion ? nil : DS.Motion.snappy) { copied = false }
        }
    }
}

/// 代码正文：等宽纯文本 + 行号栏。行号栏固定不横滚，代码列单独横滚；
/// 整段行号与代码各用单个 `Text` 配合精确行高排版，避免 2N 个子视图的布局开销。
///
/// 这里刻意不做语法高亮：高亮会把每行切成几十个属性片段，`Text` 的排版成本
/// 随片段数增长——一段 400 行的回答切换会话要多花上百毫秒（实测 660 行高亮
/// 128ms、同样内容纯文本 26ms）。等宽字体 + 行号已经够读，复制按钮也还在。
struct CodeLinesView: View {
    let code: String
    var allowsSelection: Bool = true
    var style: MarkdownStyle = .standard
    /// 生成中只排最后 `streamingLineLimit` 行：整块 660 行一次排版约 17ms，
    /// 120Hz 一帧只有 8.3ms，跟不上就会掉帧。复制按钮仍然复制全文。
    var streaming: Bool = false

    static let streamingLineLimit = 60

    private var fontSize: CGFloat { style.chat ? 13 : 12 }
    private var lineHeight: CGFloat { (fontSize * 1.55).rounded() }
    private var verticalPadding: CGFloat { style.chat ? 10 : 8 }

    /// 行数按换行符个数算（UTF-8 逐字节累加，不数 grapheme）。
    static func lineCount(of code: String) -> Int {
        max(1, code.utf8.reduce(1) { $0 + ($1 == 0x0A ? 1 : 0) })
    }

    private var totalLines: Int { Self.lineCount(of: code) }

    /// 生成中的末尾窗口；静止时就是全文。
    private var visibleCode: String {
        guard streaming, totalLines > Self.streamingLineLimit else { return code }
        return Self.lastLines(of: code, limit: Self.streamingLineLimit)
    }

    /// 从尾部往回数 `limit` 个换行，只切片、不 split 整段。生成中的代码
    /// 可能有几千行，每帧都 split 一次会把节省下来的排版时间又还回去。
    static func lastLines(of code: String, limit: Int) -> String {
        guard limit > 0 else { return "" }
        var cursor = code.endIndex
        var lineBreaks = 0
        while cursor > code.startIndex {
            let previous = code.index(before: cursor)
            if code[previous] == "\n" {
                lineBreaks += 1
                if lineBreaks == limit {
                    return String(code[code.index(after: previous)...])
                }
            }
            cursor = previous
        }
        return code
    }

    private var visibleLines: Int {
        min(totalLines, streaming ? Self.streamingLineLimit : totalLines)
    }

    private var firstVisibleLine: Int { totalLines - visibleLines + 1 }

    /// 结尾是换行时补零宽空格：SwiftUI `Text` 才会把最后的空行算进高度，
    /// 与行号栏对齐。
    private var displayText: String {
        let text = visibleCode
        return text.hasSuffix("\n") ? text + "\u{200B}" : text
    }

    var body: some View {
        let lines = visibleLines
        let showsGutter = lines > 1
        let gutterWidth = CGFloat(max(2, String(totalLines).count)) * 7 + 8

        HStack(alignment: .top, spacing: 0) {
            if showsGutter {
                Text(verbatim: CodeGutter.text(start: firstVisibleLine, count: lines))
                    .font(DS.Font.mono(fontSize - 1.5))
                    .lineHeight(.exact(points: lineHeight))
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(DS.text4)
                    .fixedSize(horizontal: true, vertical: true)
                    .frame(width: gutterWidth, alignment: .trailing)
                    .padding(.vertical, verticalPadding)
                    .background(DS.bg.opacity(0.55))
                    .accessibilityHidden(true)

                Rectangle()
                    .fill(DS.line)
                    .frame(width: 1)
            }

            ScrollView(.horizontal, showsIndicators: true) {
                Text(verbatim: displayText)
                    .font(DS.Font.mono(fontSize))
                    .lineHeight(.exact(points: lineHeight))
                    .foregroundStyle(DS.text)
                    .fixedSize(horizontal: true, vertical: true)
                    .padding(.horizontal, style.chat ? 12 : 10)
                    .padding(.vertical, verticalPadding)
                    .textSelectable(allowsSelection)
            }
            .scrollIndicators(.visible)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // 右缘渐隐：长行不是被「吃掉」，而是还能横向滚。
        .overlay(alignment: .trailing) {
            LinearGradient(
                stops: [
                    .init(color: (style.chat ? DS.surface : DS.bg).opacity(0), location: 0),
                    .init(color: (style.chat ? DS.surface : DS.bg).opacity(0.92), location: 1),
                ],
                startPoint: .leading,
                endPoint: .trailing
            )
            .frame(width: 18)
            .allowsHitTesting(false)
        }
    }
}

/// 行号栏文本（`"1\n2\n…"`）。按起点 + 行数缓存最后几十份：每次 body 求值
/// 都重拼一遍几百行的字符串没有必要，缓存不设上限又会一直攥着这些长字符串。
private enum CodeGutter {
    private struct Key: Hashable {
        let start: Int
        let count: Int
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var cache: [Key: String] = [:]
    nonisolated(unsafe) private static var order: [Key] = []
    private static let limit = 32

    static func text(start: Int = 1, count: Int) -> String {
        let key = Key(start: max(1, start), count: max(1, count))
        lock.lock()
        if let hit = cache[key] {
            if let index = order.firstIndex(of: key) {
                order.remove(at: index)
                order.append(key)
            }
            lock.unlock()
            return hit
        }
        lock.unlock()

        let text = (key.start..<(key.start + key.count)).map(String.init).joined(separator: "\n")

        lock.lock()
        if cache[key] == nil {
            cache[key] = text
            order.append(key)
            if order.count > limit {
                cache.removeValue(forKey: order.removeFirst())
            }
        }
        lock.unlock()
        return text
    }
}

private struct QuoteBlockView: View {
    let composed: AttributedString
    var allowsSelection: Bool = true
    var style: MarkdownStyle = .standard

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                .fill(DS.accent.opacity(0.45))
                .frame(width: 2.5)

            Text(composed)
                .lineSpacing(style.lineSpacing)
                .textSelectable(allowsSelection)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, style.chat ? 10 : 2)
        .padding(.vertical, style.chat ? 6 : 2)
        .background {
            if style.chat {
                DS.rect(DS.Radius.sm).fill(DS.bg.opacity(0.5))
            }
        }
    }
}

/// 表格列宽：先按每列最宽的单元格量一遍，再交给逐行 `HStack` 排版。
///
/// 不能把 `Grid` 直接放进横向 `ScrollView`：滚动容器往下传的是无限宽度，
/// `Grid` 量行高时按「不折行」算，多行单元格画出来就会溢出到下一行（对话里
/// 表格文字叠成一团）。先算好每列的确定宽度，单元格自己折行，行高才由文字
/// 的真实高度决定。
enum MarkdownTableLayout {
    /// 单元格最大宽度（含内边距），与之前的 `frame(maxWidth: 320)` 对齐。
    static let maxColumnWidth: CGFloat = 320
    /// 空列也留一点宽度，免得列间距把相邻两列挤成一段。
    static let minColumnWidth: CGFloat = 12
    /// 资料卡单元格的左右内边距。
    static let cardHorizontalPadding: CGFloat = 12

    /// 返回的宽度是整格宽度（含 `horizontalPadding`），视图直接拿来当
    /// 单元格的 `frame(width:)`。
    static func columnWidths(
        rows: [[AttributedString]],
        style: MarkdownStyle,
        horizontalPadding: CGFloat = 0
    ) -> [CGFloat] {
        let columnCount = rows.map(\.count).max() ?? 0
        guard columnCount > 0 else { return [] }
        let minWidth = minColumnWidth + horizontalPadding
        let cap = max(minColumnWidth, maxColumnWidth - horizontalPadding)
        var widths = Array(repeating: minWidth, count: columnCount)
        for (rowIndex, row) in rows.enumerated() {
            for (column, cell) in row.enumerated() where column < columnCount {
                let natural = naturalWidth(
                    cell, isHeader: rowIndex == 0, style: style)
                widths[column] = max(widths[column], min(natural, cap) + horizontalPadding)
            }
        }
        return widths
    }

    private struct CellKey: Hashable {
        let text: String
        let isHeader: Bool
        let sizeBits: UInt
    }

    private static let cellLock = NSLock()
    nonisolated(unsafe) private static var cellWidths: [CellKey: CGFloat] = [:]
    nonisolated(unsafe) private static var cellOrder: [CellKey] = []
    private static let cellLimit = 2048

    /// 单行文字的宽度。流式表格每帧都会重新量一遍单元格；按「文字 + 表头 +
    /// 字号」缓存，已经量过的格子直接命中，只有新长出来的格子要过 CoreText。
    private static func naturalWidth(
        _ cell: AttributedString,
        isHeader: Bool,
        style: MarkdownStyle
    ) -> CGFloat {
        let text = String(cell.characters)
        guard !text.isEmpty else { return 0 }
        let key = CellKey(text: text, isHeader: isHeader, sizeBits: style.bodySize.bitPattern)

        cellLock.lock()
        if let hit = cellWidths[key] {
            if let index = cellOrder.firstIndex(of: key) {
                cellOrder.remove(at: index)
                cellOrder.append(key)
            }
            cellLock.unlock()
            return hit
        }
        cellLock.unlock()

        let weight: NSFont.Weight =
            isHeader ? (style.bodySize >= 15 ? .semibold : .medium) : .regular
        let font = DS.Font.proseNS(style.bodySize, weight: weight)
        let width = (text as NSString).size(withAttributes: [.font: font]).width
        // 粗体行内片段与等宽代码的实测宽度略大于正文估算，留 2pt 余量。
        let result = ceil(width) + 2

        cellLock.lock()
        if cellWidths[key] == nil {
            cellWidths[key] = result
            cellOrder.append(key)
            if cellOrder.count > cellLimit {
                cellWidths.removeValue(forKey: cellOrder.removeFirst())
            }
        }
        cellLock.unlock()
        return result
    }
}

private struct MarkdownTableView: View {
    let rows: [[AttributedString]]
    var allowsSelection: Bool = true
    var style: MarkdownStyle = .standard

    /// 列宽只跟文字内容和字号有关，一次求值算一遍，别在每个单元格里重复量。
    @ViewBuilder
    var body: some View {
        let widths = MarkdownTableLayout.columnWidths(
            rows: rows,
            style: style,
            horizontalPadding: style.chat ? 0 : MarkdownTableLayout.cardHorizontalPadding * 2)
        if !rows.isEmpty, !widths.isEmpty {
            if style.chat {
                chatTable(widths)
            } else {
                cardTable(widths)
            }
        }
    }

    private func cell(_ row: [AttributedString], _ column: Int) -> AttributedString {
        column < row.count ? row[column] : AttributedString()
    }

    /// 对话正文：没有卡片底与描边，只有行间一条发丝线（Splash 的表格）。
    private func chatTable(_ widths: [CGFloat]) -> some View {
        ScrollView(.horizontal, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { rowIndex, row in
                    if rowIndex > 0 {
                        Rectangle()
                            .fill(DS.line)
                            .frame(height: 1)
                    }
                    HStack(alignment: .top, spacing: 20) {
                        ForEach(0..<widths.count, id: \.self) { column in
                            Text(cell(row, column))
                                .lineSpacing(style.lineSpacing)
                                .textSelectable(allowsSelection)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.vertical, rowIndex == 0 ? 0 : 8)
                                .frame(width: widths[column], alignment: .leading)
                        }
                    }
                }
            }
            .padding(.bottom, 1)
        }
    }

    /// 资料卡：保留原来的实色表头与圆角卡片，读者在模型详情里已经熟悉。
    private func cardTable(_ widths: [CGFloat]) -> some View {
        ScrollView(.horizontal, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { rowIndex, row in
                    if rowIndex > 0 {
                        Rectangle()
                            .fill(DS.line)
                            .frame(height: 1)
                    }
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(0..<widths.count, id: \.self) { column in
                            Text(cell(row, column))
                                .lineSpacing(3)
                                .textSelectable(allowsSelection)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.horizontal, MarkdownTableLayout.cardHorizontalPadding)
                                .padding(.vertical, 7)
                                .frame(width: widths[column], alignment: .leading)
                        }
                    }
                    .background(
                        rowIndex == 0
                            ? DS.raised
                            : (rowIndex.isMultiple(of: 2) ? DS.bg.opacity(0.45) : Color.clear)
                    )
                }
            }
        }
        .background(DS.rect(DS.Radius.md).fill(DS.surface))
        .overlay(DS.rect(DS.Radius.md).strokeBorder(DS.line2, lineWidth: 1))
        .clipShape(DS.rect(DS.Radius.md))
    }
}
