// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import XCTest

@testable import FlashCat

/// 输入法组字期间的内容回报。
///
/// `NSTextView` 要等候选确认才发 `textDidChange`，拼音还没转成汉字时文本
/// 存储里已经有 marked text，代理却收不到任何通知。输入卡的占位提示正是
/// 靠这条通知决定要不要让开，否则会和候选文字叠在一起。
final class ChatComposerMarkedTextTests: XCTestCase {
    @MainActor
    func testMarkedTextReportsContentWithoutCommit() {
        let view = ComposerTextView(frame: NSRect(x: 0, y: 0, width: 320, height: 80))
        var presences: [Bool] = []
        view.onContentChange = { presences.append(!view.string.isEmpty) }

        view.setMarkedText(
            "ni",
            selectedRange: NSRange(location: 2, length: 0),
            replacementRange: NSRange(location: NSNotFound, length: 0))

        XCTAssertTrue(view.hasMarkedText())
        XCTAssertEqual(presences, [true], "组字未确认也要回报内容，占位提示才会让开")

        // 取消组字：输入法把 marked text 换成空串，占位提示应该回来。
        view.setMarkedText(
            "",
            selectedRange: NSRange(location: 0, length: 0),
            replacementRange: NSRange(location: NSNotFound, length: 0))

        XCTAssertFalse(view.hasMarkedText())
        XCTAssertEqual(presences, [true, false])
    }

    /// 组字期间每敲一个键都会回调，上报按「有没有内容」去重，
    /// 避免同一个值反复刷新输入卡。
    @MainActor
    func testPresenceReportsAreDeduped() {
        let reported = expectation(description: "只有真实变化才上报")
        reported.expectedFulfillmentCount = 3
        var presences: [Bool] = []
        let field = ChatComposerField(
            text: .constant(""),
            isFocused: .constant(false),
            isEnabled: true,
            onSend: {},
            onHasTextChange: { hasText in
                presences.append(hasText)
                reported.fulfill()
            })

        let coordinator = ChatComposerField.Coordinator(field)
        let container = ComposerContainer()
        coordinator.container = container

        coordinator.reportHasText()
        container.textView.string = "ni"
        coordinator.reportHasText()
        coordinator.reportHasText()
        container.textView.string = ""
        coordinator.reportHasText()

        wait(for: [reported], timeout: 1)
        XCTAssertEqual(presences, [false, true, false])
    }
}
