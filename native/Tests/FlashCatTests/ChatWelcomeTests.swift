// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCat

@MainActor
final class ChatWelcomeTests: XCTestCase {
    func testGreetingHours() {
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 0), .lateNight)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 4), .lateNight)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 5), .morning)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 10), .morning)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 11), .noon)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 12), .noon)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 13), .afternoon)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 17), .afternoon)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 18), .evening)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 22), .evening)
        XCTAssertEqual(ChatWelcomeGreeting.at(hour: 23), .lateNight)
    }

    /// 能力位同时为真时生成类优先：图像 / 视频模型的输入卡本身就是生成入口。
    func testWelcomeModePrecedence() {
        XCTAssertEqual(
            ChatWelcomeMode.resolve(vision: false, image: false, video: false), .text)
        XCTAssertEqual(
            ChatWelcomeMode.resolve(vision: true, image: false, video: false), .vision)
        XCTAssertEqual(
            ChatWelcomeMode.resolve(vision: false, image: true, video: false), .image)
        XCTAssertEqual(
            ChatWelcomeMode.resolve(vision: true, image: true, video: false), .image)
        XCTAssertEqual(
            ChatWelcomeMode.resolve(vision: true, image: true, video: true), .video)
    }

    /// 每个能力组都给三条入口，且提示词各不相同——否则点哪个都填同一句。
    func testEveryModeHasThreeDistinctLinks() {
        for mode in [ChatWelcomeMode.text, .vision, .image, .video] {
            XCTAssertEqual(mode.links.count, 3)
            XCTAssertEqual(Set(mode.links.map(\.prompt)).count, 3)
            XCTAssertEqual(mode.examples.count, 3)
        }
    }
}
