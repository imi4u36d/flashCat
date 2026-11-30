// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// 对话页高频变化的渲染状态。
///
/// 以前这些都挂在 `AppState` 上：每个流式分片、每轮线程列表刷新都会让
/// 所有观察 `AppState` 的页面一起重算。拆成独立 store 后，只有真正显示
/// 对话内容的视图订阅这里，概览、模型页等不会被 token 流带着重绘。
@MainActor
package final class ChatStore: ObservableObject {
    package init() {}

    /// 侧栏只关心「会话列表 + 是否在生成」。这两项都不随 token 变化；
    /// 单独开一个 store，侧栏就不必观察 `messages`，流式时不会再被每个
    /// 分片带着重算整列。
    @MainActor
    package final class SidebarStore: ObservableObject {
        package init() {}
        @Published package var threads: [ChatThread] = []
        @Published package var generating = false
    }

    package let sidebar = SidebarStore()

    /// 正在流式的那条回答。正文/思考/首字时长逐 token 变化，单独放一个
    /// store：只有活尾巴视图订阅它，`messages` 不再每个分片发布一次，
    /// 转录容器、状态条、页面层都不会跟着重算。
    @MainActor
    package final class LiveStore: ObservableObject {
        package init() {}
        @Published package private(set) var messageID: String?
        @Published package private(set) var content = ""
        @Published package private(set) var reasoning = ""
        @Published package private(set) var firstTokenSeconds: Double?
        @Published package private(set) var thinkingSeconds: Double?

        package var hasText: Bool { !content.isEmpty || !reasoning.isEmpty }

        package func begin(messageID: String) {
            self.messageID = messageID
            content = ""
            reasoning = ""
            firstTokenSeconds = nil
            thinkingSeconds = nil
        }

        package func appendContent(_ piece: String) {
            content += piece
        }

        package func appendReasoning(_ piece: String) {
            reasoning += piece
        }

        /// 首字到达时记下 TTFT；思考和正文共用这一段时间。
        package func noteFirstToken(seconds: Double) {
            guard firstTokenSeconds == nil else { return }
            firstTokenSeconds = seconds
            thinkingSeconds = seconds
        }

        package func reset() {
            messageID = nil
            content = ""
            reasoning = ""
            firstTokenSeconds = nil
            thinkingSeconds = nil
        }
    }

    package let live = LiveStore()

    @Published package var messages: [ChatMessage] = []
    package var threads: [ChatThread] {
        get { sidebar.threads }
        set { sidebar.threads = newValue }
    }
    @Published package var generating = false {
        didSet {
            if sidebar.generating != generating { sidebar.generating = generating }
        }
    }
    @Published package var generationStatus: String?
    @Published package var chatStartupStage: String?
}
