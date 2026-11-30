// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import SwiftUI
import XCTest

@testable import FlashCat
@testable import FlashCatCore

/// 界面层里可以脱离窗口断言的部分：Markdown 分块与日志筛选。
/// 视图本身的版式仍然只能手工回归（见 `UI-SPEC.md`）。
final class NativeUITests: XCTestCase {
    func testHeadingAndParagraphBlocks() {
        let blocks = MarkdownBlock.parse("# 标题\n\n这是正文。\n第二行。")
        XCTAssertEqual(blocks.count, 2)
        if case .heading(let level, let text) = blocks[0].kind {
            XCTAssertEqual(level, 1)
            XCTAssertEqual(String(text.characters), "标题")
        } else {
            XCTFail("第一块应当是标题")
        }
        if case .paragraph(let text) = blocks[1].kind {
            XCTAssertTrue(String(text.characters).contains("这是正文。"))
        } else {
            XCTFail("第二块应当是段落")
        }
    }

    func testCodeFenceKeepsLanguageAndLines() {
        let blocks = MarkdownBlock.parse("```swift\nlet a = 1\nprint(a)\n```")
        XCTAssertEqual(blocks.count, 1)
        guard case .code(let language, let code) = blocks[0].kind else {
            return XCTFail("应当是代码块")
        }
        XCTAssertEqual(language, "swift")
        XCTAssertEqual(code, "let a = 1\nprint(a)")
    }

    func testBulletAndOrderedLists() {
        let bullets = MarkdownBlock.parse("- 一\n- 二\n- 三")
        guard case .bullet(let items) = bullets[0].kind else {
            return XCTFail("应当是无序列表")
        }
        XCTAssertEqual(items.count, 3)

        let ordered = MarkdownBlock.parse("1. 甲\n2. 乙")
        guard case .ordered(let entries) = ordered[0].kind else {
            return XCTFail("应当是有序列表")
        }
        XCTAssertEqual(entries.count, 2)
        XCTAssertEqual(entries[1].number, 2)
    }

    func testTableSkipsSeparatorRow() {
        let blocks = MarkdownBlock.parse("| 名称 | 值 |\n|---|---|\n| A | 1 |")
        guard case .table(let rows) = blocks[0].kind else {
            return XCTFail("应当是表格")
        }
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0], ["名称", "值"])
        XCTAssertEqual(rows[1], ["A", "1"])
    }

    func testTableColumnWidthsFollowContentAndCap() {
        let header = [
            MarkdownComposer.inlineTableCell("文件", isHeader: true, size: 15),
            MarkdownComposer.inlineTableCell("作用", isHeader: true, size: 15),
        ]
        let longCell = MarkdownComposer.inlineTableCell(
            String(repeating: "多行单元格内容，", count: 20), isHeader: false, size: 15)
        let widths = MarkdownTableLayout.columnWidths(
            rows: [header, [MarkdownComposer.inlineTableCell("index.html", isHeader: false, size: 15), longCell]],
            style: .chat)

        XCTAssertEqual(widths.count, 2)
        XCTAssertGreaterThan(widths[0], 40)
        XCTAssertLessThan(widths[0], 120)
        // 长单元格封顶 320，不能把整张表撑到不可读。
        XCTAssertEqual(widths[1], MarkdownTableLayout.maxColumnWidth, accuracy: 0.5)

        // 资料卡的列宽含左右内边距，文字不能被内边距挤到折行。
        let cardWidths = MarkdownTableLayout.columnWidths(
            rows: [
                header,
                [
                    MarkdownComposer.inlineTableCell("README.md", isHeader: false, size: 13.5),
                    longCell,
                ],
            ],
            style: .standard,
            horizontalPadding: MarkdownTableLayout.cardHorizontalPadding * 2)
        XCTAssertEqual(cardWidths[1], MarkdownTableLayout.maxColumnWidth, accuracy: 0.5)
        let readmeWidth = ("README.md" as NSString).size(
            withAttributes: [.font: DS.Font.proseNS(13.5, weight: .regular)]
        ).width
        XCTAssertGreaterThanOrEqual(
            cardWidths[0],
            readmeWidth + MarkdownTableLayout.cardHorizontalPadding * 2)
    }

    /// 表格的多行单元格必须把行撑开。曾经的实现把 `Grid` 放进横向
    /// `ScrollView`，行高按单行算，第二行起文字全叠在一起（对话里
    /// 「文件 / 行数 / 作用」这张表是最容易撞上的地方）。
    @MainActor
    func testTableRowsGrowWithWrappedText() {
        func height(cell: String) -> CGFloat {
            let markdown = """
                | 文件 | 作用 |
                |---|---|
                | index.html | \(cell) |
                """
            let host = NSHostingView(
                rootView: MarkdownView(text: markdown, style: .chat).frame(width: 520))
            host.frame = NSRect(x: 0, y: 0, width: 520, height: 600)
            host.layoutSubtreeIfNeeded()
            return host.fittingSize.height
        }

        let singleLine = height(cell: "短说明")
        let wrapped = height(cell: String(repeating: "很长的中文说明，", count: 12))
        XCTAssertGreaterThan(wrapped, singleLine + 40)
    }

    func testUnclosedFenceDoesNotLoseText() {
        let blocks = MarkdownBlock.parse("```\n仍有的内容")
        guard case .code(_, let code) = blocks[0].kind else {
            return XCTFail("未闭合的围栏仍按代码块呈现")
        }
        XCTAssertEqual(code, "仍有的内容")
    }

    /// 流式这一轮不能被回填成「已提交步骤」：那会把还在累积的整段思考按全文
    /// 排版，主线程被每帧一次的重排占满，窗口整块画不出来（白屏）。
    func testStreamingReasoningStaysLiveInsteadOfCommitted() {
        let streaming = ChatMessage(
            role: "assistant", content: "", model: "m",
            reasoning: String(repeating: "思考一下这个问题。", count: 1000),
            streaming: true)
        let liveTurn = ConversationTurnBuilder.build(from: [streaming])[0]
        XCTAssertTrue(liveTurn.workItems.isEmpty, "流式思考不能进已提交步骤")
        XCTAssertEqual(liveTurn.liveReasoning, streaming.reasoning)

        var finished = streaming
        finished.streaming = false
        let finishedTurn = ConversationTurnBuilder.build(from: [finished])[0]
        XCTAssertEqual(finishedTurn.workItems.count, 1)
        guard case .reasoning(let step) = finishedTurn.workItems[0] else {
            return XCTFail("结束后思考应成为可折叠的工作历史")
        }
        XCTAssertEqual(step.text, finished.reasoning)
    }

    /// 思考再长，流式期间也只排版尾巴：行高不能随已累积字数增长。
    /// 曾经的实现把整段思考当「旧消息」整段展开：1.5 万字、可选文本一次
    /// 重排 11.8ms，流式每秒重排 60 次，主线程被占满，界面直接白屏。
    @MainActor
    func testStreamingReasoningRowHeightIgnoresAccumulatedLength() {
        func height(_ reasoning: String) -> CGFloat {
            let row = ConversationReasoningRow(
                step: ConversationReasoningStep(id: "r", text: reasoning, duration: nil),
                isLive: true,
                animateStreaming: false,
                liveStartedAt: nil,
                isOpen: false,
                onToggle: {})
            let host = NSHostingView(rootView: row.frame(width: 640))
            host.frame = NSRect(x: 0, y: 0, width: 640, height: 1200)
            host.layoutSubtreeIfNeeded()
            return host.fittingSize.height
        }

        let unit = "这是一段很长的思考内容，用来验证流式期间不会整段展开排版。\n"
        let short = height(String(repeating: unit, count: 40))
        let long = height(String(repeating: unit, count: 400))

        XCTAssertLessThan(short, 320, "流式思考只应露出最后几行")
        XCTAssertEqual(long, short, accuracy: 2, "已累积的思考不能参与行高")
    }

    func testLogsFilterMapping() {
        XCTAssertTrue(LogsFilter.all.matches(.error))
        XCTAssertTrue(LogsFilter.info.matches(.system))
        XCTAssertTrue(LogsFilter.info.matches(.success))
        XCTAssertFalse(LogsFilter.info.matches(.warning))
        XCTAssertTrue(LogsFilter.warning.matches(.warning))
        XCTAssertFalse(LogsFilter.error.matches(.info))
    }

    func testModelCardTextPreservesCodeFencesAndIndentation() {
        let raw = """
            ---
            license: apache-2.0
            ---

            <p><a href="https://example.com"><img alt="License"></a></p>

            Use `<div>` inline &amp; keep nested lists:

            - top item
              - nested item
                - deep item

            ```python
            def render():
                return "<span>&amp;</span>"


            class Sample:
                pass
            ```

            ~~~bash
            echo "<p>hello</p>"
            ~~~
            """
        let normalized = ModelCardText.normalized(raw)
        XCTAssertFalse(normalized.contains("license: apache-2.0"))
        XCTAssertTrue(normalized.contains("[License](https://example.com)"))
        XCTAssertTrue(normalized.contains("Use `<div>` inline & keep nested lists:"))
        XCTAssertTrue(normalized.contains("\n  - nested item\n    - deep item\n"))
        XCTAssertTrue(
            normalized.contains(
                "```python\ndef render():\n    return \"<span>&amp;</span>\"\n\n\nclass Sample:\n    pass\n```"
            )
        )
        XCTAssertTrue(normalized.contains("~~~bash\necho \"<p>hello</p>\"\n~~~"))
    }

    func testModelDownloadTaskCodableBackwardCompatibility() throws {
        let legacyJSON = """
            {
              "engine": "omlx",
              "model": "Qwen/Qwen3-8B-MLX-4bit",
              "status": "paused",
              "totalBytes": 1000,
              "downloadedBytes": 250,
              "addedAt": 1000000,
              "shared": ["omlx", "mtplx"]
            }
            """
        let decodedLegacy = try JSONDecoder().decode(
            ModelDownloadTask.self,
            from: Data(legacyJSON.utf8))
        XCTAssertEqual(decodedLegacy.engine, .omlx)
        XCTAssertEqual(decodedLegacy.model, "Qwen/Qwen3-8B-MLX-4bit")
        XCTAssertEqual(decodedLegacy.status, .paused)
        XCTAssertEqual(decodedLegacy.totalBytes, 1000)
        XCTAssertEqual(decodedLegacy.downloadedBytes, 250)
        XCTAssertEqual(decodedLegacy.shared, [.omlx, .mtplx])
        XCTAssertNil(decodedLegacy.source)
        XCTAssertNil(decodedLegacy.include)
        // 旧行没有这个字段：nil 在消费侧按 true 处理（下载完照旧切模型）。
        XCTAssertNil(decodedLegacy.activateOnFinish)

        let task = ModelDownloadTask(
            engine: .splash,
            model: "Qwen/Qwen3-8B-GGUF",
            status: .downloading,
            totalBytes: 4096,
            downloadedBytes: 512,
            shared: [.splash],
            source: .modelScope,
            include: ["*Q4_K_M*.gguf"]
        )
        let encoded = try JSONEncoder().encode(task)
        let roundTripped = try JSONDecoder().decode(ModelDownloadTask.self, from: encoded)
        XCTAssertEqual(roundTripped.source, .modelScope)
        XCTAssertEqual(roundTripped.include, ["*Q4_K_M*.gguf"])
    }

    func testPageOrderAndShortcutsMatchApp() throws {
        XCTAssertEqual(Page.sidebarPages, [.chat, .lab, .overview, .models, .engines, .logs])
        XCTAssertEqual(Page.ordered, Page.sidebarPages + [.settings])
        XCTAssertEqual(Set(Page.ordered), Set(Page.allCases))
        XCTAssertEqual(Page.ordered.count, Page.allCases.count)

        let appURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // Tests/FlashCatTests/
            .deletingLastPathComponent()  // Tests/
            .deletingLastPathComponent()  // native/
            .appendingPathComponent("Sources/FlashCat/App/App.swift")
        let appSource = try String(contentsOf: appURL, encoding: .utf8)
        let pattern = #"state\.section\s*=\s*\.(\w+)\s*\}\s*\.keyboardShortcut\("([0-9,])",\s*modifiers:\s*\.command\)"#
        let regex = try NSRegularExpression(pattern: pattern)
        let range = NSRange(appSource.startIndex..., in: appSource)
        var appShortcuts: [String: String] = [:]
        for match in regex.matches(in: appSource, range: range) {
            guard let pageRange = Range(match.range(at: 1), in: appSource),
                let digitRange = Range(match.range(at: 2), in: appSource)
            else { continue }
            appShortcuts[String(appSource[pageRange])] = "⌘" + String(appSource[digitRange])
        }

        XCTAssertEqual(appShortcuts.count, Page.allCases.count)
        for page in Page.ordered {
            XCTAssertFalse(page.shortcutDisplay.isEmpty)
            let caseName = "\(page)"
            XCTAssertEqual(
                page.shortcutDisplay,
                appShortcuts[caseName],
                "\(page) shortcutDisplay mismatches App.swift")
        }
    }

    func testTildeCodeFenceAndNestedBulletListParsing() {
        let codeBlocks = MarkdownBlock.parse("~~~bash\necho hi\n~~~")
        XCTAssertEqual(codeBlocks.count, 1)
        guard case .code(let language, let code) = codeBlocks[0].kind else {
            return XCTFail("波浪线围栏应当解析为代码块")
        }
        XCTAssertEqual(language, "bash")
        XCTAssertEqual(code, "echo hi")

        let bullets = MarkdownBlock.parse("- top\n  - child\n    - grandchild")
        XCTAssertEqual(bullets.count, 1)
        guard case .bullet(let items) = bullets[0].kind else {
            return XCTFail("应当解析为无序列表")
        }
        XCTAssertEqual(items.count, 3)
        XCTAssertEqual(items.map(\.indent), [0, 1, 2])
        XCTAssertEqual(items.map { String($0.content.characters) }, ["top", "child", "grandchild"])
    }

    func testLogsDigestCountsAndFilteringMatchAllLevels() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        let entries = [
            LogFeedEntry(
                origin: "omlx",
                tag: "omlx",
                line: LogLine(id: 1, time: now, text: "Engine ready on port 8000", level: .system)),
            LogFeedEntry(
                origin: "omlx",
                tag: "omlx",
                line: LogLine(id: 2, time: now, text: "Slow token generation warning", level: .warning)),
            LogFeedEntry(
                origin: "splash",
                tag: "splash",
                line: LogLine(id: 3, time: now, text: "Failed to load Draft weights", level: .error)),
            LogFeedEntry(
                origin: "splash",
                tag: "splash",
                line: LogLine(id: 4, time: now, text: "Request completed in 42ms", level: .success)),
            LogFeedEntry(
                origin: "splash",
                tag: "splash",
                line: LogLine(id: 5, time: now, text: "Loaded model weights", level: .info)),
        ]

        let all = LogsDigest.make(from: entries, level: .all, query: "")
        XCTAssertEqual(all.lines.count, 5)
        XCTAssertEqual(all.counts[.all], 5)
        XCTAssertEqual(all.counts[.info], 3)
        XCTAssertEqual(all.counts[.warning], 1)
        XCTAssertEqual(all.counts[.error], 1)

        let warnings = LogsDigest.make(from: entries, level: .warning, query: "")
        XCTAssertEqual(warnings.lines.map(\.text), ["Slow token generation warning"])
        XCTAssertEqual(warnings.counts[.all], 5)

        let queryMatch = LogsDigest.make(from: entries, level: .all, query: "WEIGHTS")
        XCTAssertEqual(queryMatch.lines.map(\.id), ["splash#3", "splash#5"])
        XCTAssertEqual(queryMatch.counts[.all], 5)
    }
}
