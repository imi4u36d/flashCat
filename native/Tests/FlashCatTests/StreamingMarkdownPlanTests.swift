// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCat

/// 流式正文的切分：前缀必须在「围栏外的空行」处切开，尾巴只能是最后一段。
/// 切错位置会让代码块 / 表格在生成途中被拆成两半，样式与行号都会错。
final class StreamingMarkdownPlanTests: XCTestCase {
    private func plan(_ text: String, budget: Int = 4096) -> StreamingMarkdownPlan {
        StreamingMarkdownPlan.make(from: text, style: .chat, budget: budget)
    }

    func testLastParagraphBecomesTail() {
        let result = plan("第一段。\n\n第二段还在写")
        XCTAssertEqual(result.chunks.count, 1)
        XCTAssertEqual(result.chunks[0].text, "第一段。\n")
        XCTAssertEqual(result.chunks[0].spacingBefore, 0)
        XCTAssertEqual(result.tail, "第二段还在写")
        XCTAssertEqual(result.tailSpacing, MarkdownStyle.chat.paragraphSpacing)
    }

    func testTrailingBlankLineSealsEverything() {
        let result = plan("第一段。\n\n")
        XCTAssertEqual(result.chunks.count, 1)
        XCTAssertEqual(result.chunks[0].text, "第一段。\n")
        XCTAssertTrue(result.tail.isEmpty)
    }

    func testSingleGrowingBlockStaysAllTail() {
        let result = plan("还没有出现空行的一段话")
        XCTAssertTrue(result.chunks.isEmpty)
        XCTAssertEqual(result.tail, "还没有出现空行的一段话")
        XCTAssertEqual(result.tailSpacing, 0)
    }

    func testBlankLinesInsideFenceDoNotSplit() {
        let text = """
            先说明一句。

            ```swift
            let a = 1

            let b = 2
            ```

            最后一段。
            """
        let result = plan(text)
        XCTAssertEqual(result.chunks.count, 1)
        let chunk = result.chunks[0].text
        XCTAssertTrue(chunk.contains("let a = 1\n\nlet b = 2"), "围栏里的空行不能成为切分点")
        XCTAssertEqual(result.tail, "最后一段。")
    }

    func testChunksStayUnderBudgetAtParagraphBoundaries() {
        let paragraph = String(repeating: "这是一个足够长的段落，用来把预算撑开。", count: 8)
        let text = (1...30).map { "\($0). \(paragraph)" }.joined(separator: "\n\n") + "\n\n尾巴"
        let result = plan(text, budget: 1200)

        XCTAssertGreaterThan(result.chunks.count, 1)
        for chunk in result.chunks {
            XCTAssertLessThanOrEqual(
                chunk.text.utf8.count, 1200 + paragraph.utf8.count + 16,
                "切段只允许超出最后一个完整段落的长度")
            XCTAssertTrue(chunk.text.hasSuffix("\n"), "切段保留段落结尾，下一段自己去掉空行")
        }
        XCTAssertEqual(result.tail, "尾巴")
    }

    func testSpacingFollowsFirstBlockKind() {
        let heading = plan("正文。\n\n## 小标题")
        XCTAssertEqual(heading.chunks.count, 1)
        XCTAssertEqual(heading.tail, "## 小标题")
        XCTAssertEqual(heading.tailSpacing, MarkdownStyle.chat.headingSpacing)

        let code = plan("正文。\n\n```swift\nlet a = 1\n```\n\n")
        XCTAssertEqual(code.chunks.count, 1)
        XCTAssertEqual(code.chunks[0].spacingBefore, 0)

        let second = plan("正文。\n\n```swift\nlet a = 1\n```\n\n尾巴")
        XCTAssertEqual(second.chunks.count, 1)
        XCTAssertEqual(second.tailSpacing, 14, "代码块与后面的段落之间是渲染段间距，不是段落间距")

        // 段落接段落仍是 9pt。
        let paragraphs = plan("第一段。\n\n第二段。\n\n尾巴")
        XCTAssertEqual(paragraphs.tailSpacing, MarkdownStyle.chat.paragraphSpacing)
    }

    func testEmptyTextHasNoPieces() {
        let result = plan("")
        XCTAssertTrue(result.chunks.isEmpty)
        XCTAssertTrue(result.tail.isEmpty)
    }
}

/// 长代码块流式窗口的切片：只从尾部数换行，不整段 split。
final class CodeLinesWindowTests: XCTestCase {
    func testLastLinesKeepsRequestedWindow() {
        let code = "a\nb\nc\nd\ne"
        XCTAssertEqual(CodeLinesView.lastLines(of: code, limit: 2), "d\ne")
        XCTAssertEqual(CodeLinesView.lastLines(of: code, limit: 10), code)
    }

    func testLastLinesHandlesTrailingNewline() {
        let code = "a\nb\nc\n"
        XCTAssertEqual(CodeLinesView.lastLines(of: code, limit: 2), "c\n")
    }
}
