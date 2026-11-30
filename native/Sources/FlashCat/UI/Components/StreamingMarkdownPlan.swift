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

    /// 单段上限。超过就切成两段：切段本身是 O(段落数)，一段重排约 2–3ms。
    static let chunkBudget = 4096

    static let empty = StreamingMarkdownPlan(chunks: [], tail: "", tailSpacing: 0)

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
            } else if line.allSatisfy({ $0 == " " || $0 == "\t" }) {
                starts.append(cursor)
            }

            if lineEnd == text.endIndex { break }
            cursor = text.index(after: lineEnd)
        }
        return starts
    }

    private static func openingFence(_ line: Substring) -> (char: Character, length: Int)? {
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

    private static func closesFence(_ line: Substring, char: Character, minLength: Int) -> Bool {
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

    private enum BlockKind {
        case text
        case heading
        /// 列表、代码块、引用、表格、分隔线：它们在 `MarkdownView` 里各自
        /// 是一个独立的渲染段，段与段之间固定 14pt，而不是段落之间的 9pt。
        case segment
    }

    private static func firstKind(_ text: String) -> BlockKind {
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty else { continue }
            if isHeadingLine(trimmed) { return .heading }
            if isSegmentLine(trimmed) { return .segment }
            return .text
        }
        return .text
    }

    private static func lastKind(_ text: String) -> BlockKind {
        for line in text.split(separator: "\n", omittingEmptySubsequences: false).reversed() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty else { continue }
            if isHeadingLine(trimmed) { return .heading }
            if isSegmentLine(trimmed) { return .segment }
            return .text
        }
        return .text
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
        let tail = lastKind(previous)
        let head = firstKind(next)
        if tail == .segment || head == .segment { return style.chat ? 14 : 10 }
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
                tailSpacing: 0)
        }

        let tailStart: String.Index
        let blankEnd = text[lastBlank...].firstIndex(of: "\n")
        if let blankEnd, text.index(after: blankEnd) < text.endIndex {
            tailStart = text.index(after: blankEnd)
        } else {
            tailStart = text.endIndex
        }
        let settled = text[..<lastBlank]
        let tailText = String(text[tailStart...])
        let tail = tailText.contains(where: { !$0.isWhitespace }) ? tailText : ""

        var chunks: [StreamingMarkdownChunk] = []
        var chunkStart = settled.startIndex
        var previousPiece: String?
        func append(_ piece: String) {
            chunks.append(
                StreamingMarkdownChunk(
                    text: piece,
                    spacingBefore: spacing(after: previousPiece, before: piece, style: style)))
        }
        // 只在围栏外的空行处切段；段落/列表/代码块内部保持完整。
        for blank in blanks where blank < lastBlank {
            if text.utf8.distance(from: chunkStart, to: blank) <= budget { continue }
            let piece = String(text[chunkStart..<blank])
            guard piece.contains(where: { !$0.isWhitespace }) else { continue }
            append(piece)
            previousPiece = piece
            chunkStart = blank
        }
        if chunkStart < lastBlank {
            let piece = String(text[chunkStart..<lastBlank])
            if piece.contains(where: { !$0.isWhitespace }) {
                append(piece)
                previousPiece = piece
            }
        }
        return StreamingMarkdownPlan(
            chunks: chunks,
            tail: tail,
            tailSpacing: spacing(after: previousPiece, before: tail, style: style))
    }
}
