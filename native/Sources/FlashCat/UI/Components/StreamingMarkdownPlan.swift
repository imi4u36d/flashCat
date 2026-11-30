// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import CoreGraphics
import Foundation

/// 流式 Markdown 的一段。除了最后一段，前面的段在后续帧里不再变化；只有
/// 最后一段和 `tail` 会随着新字符生长。
struct StreamingMarkdownChunk: Equatable {
    let text: String
    /// 与上一段之间应有的块间距。拼接成整篇时由 MarkdownComposer 写进
    /// AttributedString；拆成多个 MarkdownView 后由外层 VStack 补回来。
    let spacingBefore: CGFloat
    /// 这一段里是否包含代码块围栏（``` / ~~~）。流式结束时只把含围栏的块
    /// 切到非流式以展开长代码，其余段落视图值保持不变，免得重排整篇。
    let hasFence: Bool
}

/// 流式正文的渲染计划：把整篇拆成「若干已封闭段 + 最后一段 + 正在生长的尾巴」。
///
/// 为什么必须拆：`MarkdownView` 会把连续的段落合并成一个 `Text`，流式时每来
/// 一个字符就要把整篇重新排版。实测 25KB 正文一帧 43ms（可选文本），120Hz 的
/// 8.3ms 预算连 3KB 都装不下。拆开之后只有尾巴在变，整篇的前缀走 `.equatable()`
/// 缓存，每帧成本与回答总长无关。
///
/// 切分点只取「围栏代码块之外的空行」：那正是 `MarkdownBlock` 的块边界，
/// 把前后两半分别解析与整篇解析等价。表格、列表、长代码块不会在中间被切开。
struct StreamingMarkdownPlan: Equatable {
    var chunks: [StreamingMarkdownChunk]
    var tail: String
    var tailSpacing: CGFloat
    var tailHasFence: Bool

    /// 单段上限。超过就切成两段：切段本身是 O(段落数)，一段重排约 2–3ms。
    static let chunkBudget = 4096

    static let empty = StreamingMarkdownPlan(
        chunks: [], tail: "", tailSpacing: 0, tailHasFence: false)

    fileprivate enum BlockKind: Equatable {
        case text
        case heading
        /// 列表、代码块、引用、表格、分隔线：它们在 `MarkdownView` 里各自
        /// 是一个独立的渲染段，段与段之间固定 14pt，而不是段落之间的 9pt。
        case segment
    }

    /// 解析整篇里所有「围栏之外的空行」起点。返回的 index 指向空行行首。
    private static func blankLineStarts(in text: String) -> [String.Index] {
        var starts: [String.Index] = []
        var cursor = text.startIndex
        var fence: (char: Character, length: Int)?

        while cursor < text.endIndex {
            let lineEnd = text[cursor...].firstIndex(of: "\n") ?? text.endIndex
            let line = text[cursor..<lineEnd]

            if let open = fence {
                if closesFence(line, char: open.char, minLength: open.length) {
                    fence = nil
                }
            } else if let open = openingFence(line) {
                fence = open
            } else if isBlankLine(line) {
                starts.append(cursor)
            }

            if lineEnd == text.endIndex { break }
            cursor = text.index(after: lineEnd)
        }
        return starts
    }

    fileprivate static func isBlankLine(_ line: Substring) -> Bool {
        line.allSatisfy { $0 == " " || $0 == "\t" }
    }

    fileprivate static func openingFence(_ line: Substring) -> (char: Character, length: Int)? {
        var cursor = line.startIndex
        var spaces = 0
        while cursor < line.endIndex, line[cursor] == " ", spaces < 3 {
            spaces += 1
            cursor = line.index(after: cursor)
        }
        guard cursor < line.endIndex, line[cursor] == "`" || line[cursor] == "~" else {
            return nil
        }
        let char = line[cursor]
        var count = 0
        while cursor < line.endIndex, line[cursor] == char {
            count += 1
            cursor = line.index(after: cursor)
        }
        guard count >= 3 else { return nil }
        if char == "`", line[cursor...].contains("`") { return nil }
        return (char, count)
    }

    fileprivate static func closesFence(_ line: Substring, char: Character, minLength: Int) -> Bool {
        var cursor = line.startIndex
        var spaces = 0
        while cursor < line.endIndex, line[cursor] == " ", spaces < 3 {
            spaces += 1
            cursor = line.index(after: cursor)
        }
        var count = 0
        while cursor < line.endIndex, line[cursor] == char {
            count += 1
            cursor = line.index(after: cursor)
        }
        guard count >= minLength else { return false }
        return line[cursor...].allSatisfy { $0 == " " || $0 == "\t" }
    }

    fileprivate static func firstKind(_ text: Substring) -> BlockKind {
        var cursor = text.startIndex
        while cursor < text.endIndex {
            let lineEnd = text[cursor...].firstIndex(of: "\n") ?? text.endIndex
            let trimmed = text[cursor..<lineEnd].trimmingCharacters(in: .whitespaces)
            if !trimmed.isEmpty {
                if isHeadingLine(trimmed) { return .heading }
                if isSegmentLine(trimmed) { return .segment }
                return .text
            }
            if lineEnd == text.endIndex { break }
            cursor = text.index(after: lineEnd)
        }
        return .text
    }

    fileprivate static func lastKind(_ text: Substring) -> BlockKind {
        var end = text.endIndex
        while end > text.startIndex {
            let lineStart: String.Index
            if let nl = text[..<end].lastIndex(of: "\n") {
                lineStart = text.index(after: nl)
            } else {
                lineStart = text.startIndex
            }
            let trimmed = text[lineStart..<end].trimmingCharacters(in: .whitespaces)
            if !trimmed.isEmpty {
                if isHeadingLine(trimmed) { return .heading }
                if isSegmentLine(trimmed) { return .segment }
                return .text
            }
            if lineStart == text.startIndex { break }
            end = text.index(before: lineStart)
        }
        return .text
    }

    static func containsFence(_ text: Substring) -> Bool {
        var cursor = text.startIndex
        while cursor < text.endIndex {
            let lineEnd = text[cursor...].firstIndex(of: "\n") ?? text.endIndex
            var lineCursor = cursor
            while lineCursor < lineEnd,
                text[lineCursor].unicodeScalars.count == 1,
                let scalar = text[lineCursor].unicodeScalars.first,
                CharacterSet.whitespaces.contains(scalar)
            {
                lineCursor = text.index(after: lineCursor)
            }
            let line = text[lineCursor..<lineEnd]
            if line.hasPrefix("```") || line.hasPrefix("~~~") {
                return true
            }
            if lineEnd == text.endIndex { break }
            cursor = text.index(after: lineEnd)
        }
        return false
    }

    private static func isHeadingLine(_ line: String) -> Bool {
        var level = 0
        for character in line {
            guard character == "#" else { break }
            level += 1
            if level > 6 { return false }
        }
        guard level > 0 else { return false }
        return line.dropFirst(level).first == " "
    }

    private static func isSegmentLine(_ line: String) -> Bool {
        line.hasPrefix("```") || line.hasPrefix("~~~")
            || line.hasPrefix(">") || line.hasPrefix("|")
            || line.hasPrefix("- ") || line.hasPrefix("* ")
            || line.hasPrefix("+ ") || line == "---"
            || line == "***" || line == "___"
            || isOrderedItem(line)
    }

    /// 两个独立 MarkdownView 之间的间距。合并成一整篇时，块间距由
    /// `MarkdownComposer.blockGap` / `MarkdownView` 的 VStack 决定；拆段后
    /// 必须按「前一块尾部 + 后一块头部」两边一起判断，否则代码块后面的段落
    /// 会从 14pt 变成 9pt。
    static func spacing(after previous: String?, before next: String, style: MarkdownStyle) -> CGFloat {
        guard let previous, !previous.isEmpty else { return 0 }
        return spacing(afterKind: lastKind(previous[...]), before: next[...], style: style)
    }

    fileprivate static func spacing(
        afterKind previousKind: BlockKind?,
        before next: Substring,
        style: MarkdownStyle
    ) -> CGFloat {
        guard let previousKind else { return 0 }
        let head = firstKind(next)
        if previousKind == .segment || head == .segment { return style.chat ? 14 : 10 }
        if head == .heading { return style.headingSpacing }
        return style.paragraphSpacing
    }

    private static func isOrderedItem(_ line: String) -> Bool {
        guard let dot = line.firstIndex(of: ".") else { return false }
        let prefix = line[line.startIndex..<dot]
        guard !prefix.isEmpty, prefix.count <= 3, Int(prefix) != nil else { return false }
        return line[line.index(after: dot)...].first == " "
    }

    /// 把 `text` 拆成可渲染计划。只有最后一段和尾巴会随新字符变化，前面的
    /// 段可以按内容缓存，不再参与每帧排版。
    static func make(
        from text: String,
        style: MarkdownStyle,
        budget: Int = chunkBudget
    ) -> StreamingMarkdownPlan {
        guard !text.isEmpty else { return .empty }

        let blanks = blankLineStarts(in: text)
        guard let lastBlank = blanks.last else {
            // 整篇都还是同一块（例如正在生成的一段话 / 一个代码块），没有可
            // 冻结的前缀；至少用 spacing 把首块排版规则保留下来。
            return StreamingMarkdownPlan(
                chunks: [],
                tail: text,
                tailSpacing: 0,
                tailHasFence: containsFence(text[...]))
        }

        let tailStart: String.Index
        let blankEnd = text[lastBlank...].firstIndex(of: "\n")
        if let blankEnd, text.index(after: blankEnd) < text.endIndex {
            tailStart = text.index(after: blankEnd)
        } else {
            tailStart = text.endIndex
        }
        let tailText = String(text[tailStart...])
        let tail = tailText.contains(where: { !$0.isWhitespace }) ? tailText : ""

        var chunks: [StreamingMarkdownChunk] = []
        var chunkStart = text.startIndex
        var previousKind: BlockKind?
        func append(_ piece: String) {
            chunks.append(
                StreamingMarkdownChunk(
                    text: piece,
                    spacingBefore: spacing(
                        afterKind: previousKind, before: piece[...], style: style),
                    hasFence: containsFence(piece[...])))
        }
        // 只在围栏外的空行处切段；段落/列表/代码块内部保持完整。
        for blank in blanks where blank < lastBlank {
            if text.utf8.distance(from: chunkStart, to: blank) <= budget { continue }
            let piece = String(text[chunkStart..<blank])
            guard piece.contains(where: { !$0.isWhitespace }) else { continue }
            append(piece)
            previousKind = lastKind(piece[...])
            chunkStart = blank
        }
        if chunkStart < lastBlank {
            let piece = String(text[chunkStart..<lastBlank])
            if piece.contains(where: { !$0.isWhitespace }) {
                append(piece)
                previousKind = lastKind(piece[...])
            }
        }
        return StreamingMarkdownPlan(
            chunks: chunks,
            tail: tail,
            tailSpacing: spacing(afterKind: previousKind, before: tail[...], style: style),
            tailHasFence: containsFence(tail[...]))
    }
}

/// 增量切分缓存：只在新增行跨过 `\n` 时扫描新行、只在空行变化时重建 `chunks`，
/// 同段落内逐字增长时只切片最后一段 `tail`。
struct StreamingMarkdownPlanCache {
    private var cachedSource = ""
    private var cachedVisibleUTF8 = 0
    private var cachedStyle: MarkdownStyle?
    private var cachedBudget = StreamingMarkdownPlan.chunkBudget

    private var scanLineStartUTF8 = 0
    private var openFence: (char: Character, length: Int)?
    private var blanksUTF8: [Int] = []

    private var hasCachedChunks = false
    private var cachedCommittedBlanksCount = 0
    private var cachedTransientBlankUTF8: Int?
    private var cachedChunks: [StreamingMarkdownChunk] = []
    private var lastChunkKind: StreamingMarkdownPlan.BlockKind?
    private var tailStartUTF8 = 0
    private var cachedPlan = StreamingMarkdownPlan.empty

    mutating func reset() {
        cachedSource = ""
        cachedVisibleUTF8 = 0
        cachedStyle = nil
        cachedBudget = StreamingMarkdownPlan.chunkBudget
        scanLineStartUTF8 = 0
        openFence = nil
        blanksUTF8.removeAll(keepingCapacity: true)
        hasCachedChunks = false
        cachedCommittedBlanksCount = 0
        cachedTransientBlankUTF8 = nil
        cachedChunks.removeAll(keepingCapacity: true)
        lastChunkKind = nil
        tailStartUTF8 = 0
        cachedPlan = .empty
    }

    mutating func plan(
        for target: String,
        visibleUTF8: Int,
        style: MarkdownStyle,
        budget: Int = StreamingMarkdownPlan.chunkBudget
    ) -> StreamingMarkdownPlan {
        let totalUTF8 = target.utf8.count
        let clampedUTF8 = alignedUTF8Offset(min(max(0, visibleUTF8), totalUTF8), in: target)
        guard clampedUTF8 > 0 else {
            reset()
            return .empty
        }

        let sameTarget = target == cachedSource
        let canExtend =
            cachedStyle == style
            && cachedBudget == budget
            && clampedUTF8 >= cachedVisibleUTF8
            && (sameTarget
                || Self.utf8PrefixMatches(target, cachedSource, count: cachedVisibleUTF8))

        if canExtend, clampedUTF8 == cachedVisibleUTF8, hasCachedChunks {
            if !sameTarget { cachedSource = target }
            return cachedPlan
        }

        if !canExtend {
            scanLineStartUTF8 = 0
            openFence = nil
            blanksUTF8.removeAll(keepingCapacity: true)
            hasCachedChunks = false
            cachedCommittedBlanksCount = 0
            cachedTransientBlankUTF8 = nil
            cachedChunks.removeAll(keepingCapacity: true)
            lastChunkKind = nil
            tailStartUTF8 = 0
        }

        cachedStyle = style
        cachedBudget = budget

        let visibleEndIndex = target.utf8.index(target.startIndex, offsetBy: clampedUTF8)
        var cursor = target.utf8.index(target.startIndex, offsetBy: scanLineStartUTF8)

        while cursor < visibleEndIndex {
            guard let lineEnd = target[cursor..<visibleEndIndex].firstIndex(of: "\n") else {
                break
            }
            let line = target[cursor..<lineEnd]
            if let open = openFence {
                if StreamingMarkdownPlan.closesFence(line, char: open.char, minLength: open.length) {
                    openFence = nil
                }
            } else if let open = StreamingMarkdownPlan.openingFence(line) {
                openFence = open
            } else if StreamingMarkdownPlan.isBlankLine(line) {
                blanksUTF8.append(target.utf8.distance(from: target.startIndex, to: cursor))
            }
            cursor = target.index(after: lineEnd)
            scanLineStartUTF8 = target.utf8.distance(from: target.startIndex, to: cursor)
        }

        var transientBlankUTF8: Int?
        if cursor < visibleEndIndex, openFence == nil {
            let partial = target[cursor..<visibleEndIndex]
            if StreamingMarkdownPlan.isBlankLine(partial) {
                transientBlankUTF8 = scanLineStartUTF8
            }
        }

        let blanksMatch =
            hasCachedChunks
            && blanksUTF8.count == cachedCommittedBlanksCount
            && transientBlankUTF8 == cachedTransientBlankUTF8

        if !blanksMatch {
            rebuildChunks(
                in: target,
                visibleEndIndex: visibleEndIndex,
                transientBlankUTF8: transientBlankUTF8,
                style: style,
                budget: budget)
            hasCachedChunks = true
            cachedCommittedBlanksCount = blanksUTF8.count
            cachedTransientBlankUTF8 = transientBlankUTF8
        }

        let tailStartIndex = target.utf8.index(target.startIndex, offsetBy: tailStartUTF8)
        let tailSub = target[tailStartIndex..<visibleEndIndex]
        let tail = tailSub.contains(where: { !$0.isWhitespace }) ? String(tailSub) : ""
        let tailSpacing = StreamingMarkdownPlan.spacing(
            afterKind: lastChunkKind, before: tail[...], style: style)
        let plan = StreamingMarkdownPlan(
            chunks: cachedChunks,
            tail: tail,
            tailSpacing: tailSpacing,
            tailHasFence: StreamingMarkdownPlan.containsFence(tail[...]))

        cachedSource = target
        cachedVisibleUTF8 = clampedUTF8
        cachedPlan = plan
        return plan
    }

    private mutating func rebuildChunks(
        in target: String,
        visibleEndIndex: String.Index,
        transientBlankUTF8: Int?,
        style: MarkdownStyle,
        budget: Int
    ) {
        cachedChunks.removeAll(keepingCapacity: true)
        lastChunkKind = nil

        guard let lastBlankUTF8 = transientBlankUTF8 ?? blanksUTF8.last else {
            tailStartUTF8 = 0
            return
        }

        let lastBlankIndex = target.utf8.index(target.startIndex, offsetBy: lastBlankUTF8)
        let blankEnd = target[lastBlankIndex..<visibleEndIndex].firstIndex(of: "\n")
        if let blankEnd, target.index(after: blankEnd) < visibleEndIndex {
            let tailStart = target.index(after: blankEnd)
            tailStartUTF8 = target.utf8.distance(from: target.startIndex, to: tailStart)
        } else {
            tailStartUTF8 = target.utf8.distance(from: target.startIndex, to: visibleEndIndex)
        }

        var chunkStartUTF8 = 0
        var previousKind: StreamingMarkdownPlan.BlockKind?
        func appendChunk(_ piece: String) {
            cachedChunks.append(
                StreamingMarkdownChunk(
                    text: piece,
                    spacingBefore: StreamingMarkdownPlan.spacing(
                        afterKind: previousKind, before: piece[...], style: style),
                    hasFence: StreamingMarkdownPlan.containsFence(piece[...])))
        }

        for blankUTF8 in blanksUTF8 where blankUTF8 < lastBlankUTF8 {
            if blankUTF8 - chunkStartUTF8 <= budget { continue }
            let start = target.utf8.index(target.startIndex, offsetBy: chunkStartUTF8)
            let end = target.utf8.index(target.startIndex, offsetBy: blankUTF8)
            let sub = target[start..<end]
            guard sub.contains(where: { !$0.isWhitespace }) else { continue }
            let piece = String(sub)
            appendChunk(piece)
            previousKind = StreamingMarkdownPlan.lastKind(piece[...])
            chunkStartUTF8 = blankUTF8
        }

        if chunkStartUTF8 < lastBlankUTF8 {
            let start = target.utf8.index(target.startIndex, offsetBy: chunkStartUTF8)
            let sub = target[start..<lastBlankIndex]
            if sub.contains(where: { !$0.isWhitespace }) {
                let piece = String(sub)
                appendChunk(piece)
                previousKind = StreamingMarkdownPlan.lastKind(piece[...])
            }
        }
        lastChunkKind = previousKind
    }

    private func alignedUTF8Offset(_ offset: Int, in text: String) -> Int {
        var candidate = offset
        while candidate > 0 {
            let index = text.utf8.index(text.startIndex, offsetBy: candidate)
            if index.samePosition(in: text) != nil {
                return candidate
            }
            candidate -= 1
        }
        return 0
    }

    private static func utf8PrefixMatches(_ lhs: String, _ rhs: String, count: Int) -> Bool {
        guard count > 0 else { return true }
        guard lhs.utf8.count >= count, rhs.utf8.count >= count else { return false }
        let matched = lhs.utf8.withContiguousStorageIfAvailable { lhsBuf in
            rhs.utf8.withContiguousStorageIfAvailable { rhsBuf in
                guard let lBase = lhsBuf.baseAddress, let rBase = rhsBuf.baseAddress else {
                    return false
                }
                return memcmp(lBase, rBase, count) == 0
            }
        }
        if let result = matched ?? nil {
            return result
        }
        return lhs.utf8.prefix(count).elementsEqual(rhs.utf8.prefix(count))
    }
}
