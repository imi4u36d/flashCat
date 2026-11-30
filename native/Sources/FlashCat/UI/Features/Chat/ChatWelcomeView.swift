// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 空态的三个文字入口。提示词只写进草稿，不替用户发送；按模型能力换一组，
/// 纯文本模型不会看到「看截图」，图像 / 视频模型看到的是生成类入口。
struct ChatWelcomeLink: Identifiable {
    let title: String
    let prompt: String
    var id: String { title }
}

/// 空态的文案组。`rawValue` 参与轮换任务的 id：换模型时示例从第一句重新开始。
enum ChatWelcomeMode: String, Equatable {
    case text
    case vision
    case image
    case video

    /// 能力位可能同时为真（例如带视觉的图像模型）；生成类优先，
    /// 因为这时输入卡本身就是生成参数的入口。
    static func resolve(vision: Bool, image: Bool, video: Bool) -> ChatWelcomeMode {
        if video { return .video }
        if image { return .image }
        if vision { return .vision }
        return .text
    }

    var examples: [String] {
        switch self {
        case .text:
            return [
                L10n.t("帮我把这段 SQL 读一遍"),
                L10n.t("这段报错到底在说什么"),
                L10n.t("把这段话说得再短一点"),
            ]
        case .vision:
            return [
                L10n.t("帮我把这段 SQL 读一遍"),
                L10n.t("这段报错到底在说什么"),
                L10n.t("给这张图换个赛博风格"),
            ]
        case .image:
            return [
                L10n.t("把傍晚的巷子画成水彩"),
                L10n.t("给这张照片加一层胶片颗粒"),
                L10n.t("把这个角色换成像素风"),
            ]
        case .video:
            return [
                L10n.t("让这条街的雨再大一点"),
                L10n.t("给这段镜头一个缓慢推进"),
                L10n.t("把白天改成黄昏"),
            ]
        }
    }

    var links: [ChatWelcomeLink] {
        switch self {
        case .text:
            return [
                ChatWelcomeLink(
                    title: L10n.t("读代码"),
                    prompt: L10n.t("帮我读一下这段代码，说说它在做什么、哪里有坑：") + "\n"),
                ChatWelcomeLink(
                    title: L10n.t("改文案"),
                    prompt: L10n.t("帮我改一下这段文字，保持原意，但更自然一点：") + "\n"),
                ChatWelcomeLink(
                    title: L10n.t("写脚本"),
                    prompt: L10n.t("帮我写一个 Shell 脚本，把重复的步骤自动化：") + "\n"),
            ]
        case .vision:
            return [
                ChatWelcomeLink(
                    title: L10n.t("读代码"),
                    prompt: L10n.t("帮我读一下这段代码，说说它在做什么、哪里有坑：") + "\n"),
                ChatWelcomeLink(
                    title: L10n.t("改文案"),
                    prompt: L10n.t("帮我改一下这段文字，保持原意，但更自然一点：") + "\n"),
                ChatWelcomeLink(
                    title: L10n.t("看截图"),
                    prompt: L10n.t("帮我看看这张截图，把界面上的问题列出来：")),
            ]
        case .image:
            return [
                ChatWelcomeLink(title: L10n.t("文生图"), prompt: L10n.t("画一张：")),
                ChatWelcomeLink(title: L10n.t("改一张图"), prompt: L10n.t("把这张图改成：")),
                ChatWelcomeLink(title: L10n.t("参考图"), prompt: L10n.t("参考这张图，再画一张：")),
            ]
        case .video:
            return [
                ChatWelcomeLink(title: L10n.t("文生视频"), prompt: L10n.t("生成一段视频：")),
                ChatWelcomeLink(title: L10n.t("图生视频"), prompt: L10n.t("让这张图动起来：")),
                ChatWelcomeLink(title: L10n.t("参考视频"), prompt: L10n.t("参考这段素材，生成一段视频：")),
            ]
        }
    }
}

/// 按时段换的问候。5–10 早上，11–12 中午，13–17 下午，18–22 晚上，其余夜深。
enum ChatWelcomeGreeting: Equatable {
    case morning
    case noon
    case afternoon
    case evening
    case lateNight

    static func at(hour: Int) -> ChatWelcomeGreeting {
        switch hour {
        case 5..<11: return .morning
        case 11..<13: return .noon
        case 13..<18: return .afternoon
        case 18..<23: return .evening
        default: return .lateNight
        }
    }

    var text: String {
        switch self {
        case .morning: return L10n.t("早上好。")
        case .noon: return L10n.t("中午好。")
        case .afternoon: return L10n.t("下午好。")
        case .evening: return L10n.t("晚上好。")
        case .lateNight: return L10n.t("夜深了。")
        }
    }
}

/// 新对话的空态：品牌呼吸、按时段问候、一句会轮换的示例和三个轻入口。
///
/// 输入卡在空态里已经贴底（`ChatStageLayout`），所以这里只负责它上方的内容；
/// 首条消息发出时整块淡出，不做任何位置动画。轮换、光晕都只改 opacity /
/// transform，`reduceMotion` 下全部静止。
struct ChatWelcomeView: View {
    let statusLine: String
    let mode: ChatWelcomeMode
    let isActive: Bool
    let onPick: (String) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    @State private var breathing = false
    @State private var exampleIndex = 0

    private var rotorTaskID: String {
        "\(isActive)-\(reduceMotion)-\(mode.rawValue)"
    }

    var body: some View {
        VStack(spacing: 0) {
            mark
            status
            greeting
            rotor
            links
            hint
        }
        .frame(maxWidth: .infinity)
        .onAppear { updateBreathing() }
        .onChange(of: isActive) { _, _ in updateBreathing() }
        .onChange(of: reduceMotion) { _, _ in updateBreathing() }
        .task(id: rotorTaskID) { await rotateExamples() }
    }

    // MARK: Brand

    private var mark: some View {
        ZStack {
            halo
            BrandMark(size: 72)
                .shadow(
                    color: colorScheme == .dark
                        ? Color.black.opacity(0.4) : DS.accent.opacity(0.3),
                    radius: 16,
                    y: 8)
        }
        .frame(width: 72, height: 72)
    }

    private var halo: some View {
        RadialGradient(
            stops: [
                .init(color: DS.accentFill.opacity(colorScheme == .dark ? 0.18 : 0.24), location: 0),
                .init(color: DS.accentFill.opacity(colorScheme == .dark ? 0.06 : 0.08), location: 0.46),
                .init(color: DS.accentFill.opacity(0), location: 1),
            ],
            center: .center,
            startRadius: 4,
            endRadius: 112
        )
        .frame(width: 224, height: 224)
        .scaleEffect(reduceMotion ? 1 : (breathing ? 1.04 : 0.94))
        .opacity(reduceMotion ? 0.8 : (breathing ? 0.95 : 0.55))
        .allowsHitTesting(false)
    }

    private var status: some View {
        Text(statusLine)
            .font(DS.Font.mono(10.5))
            .tracking(0.4)
            .foregroundStyle(DS.text3)
            .lineLimit(1)
            .truncationMode(.middle)
            .frame(maxWidth: 560)
            .padding(.top, 18)
    }

    // MARK: Greeting

    private var greeting: some View {
        TimelineView(.periodic(from: .now, by: 900)) { context in
            Text(Self.greeting(for: context.date))
                .font(DS.Font.prose(36, weight: .semibold))
                .tracking(-1.0)
                .foregroundStyle(DS.text)
        }
        .padding(.top, 10)
    }

    /// 问候只换词不换结构。时段边界独立成小枚举，可以直接单测。
    static func greeting(for date: Date, calendar: Calendar = .current) -> String {
        ChatWelcomeGreeting.at(hour: calendar.component(.hour, from: date)).text
    }

    // MARK: Rotating example

    private var rotor: some View {
        ZStack {
            ForEach(Array(mode.examples.enumerated()), id: \.offset) { index, line in
                Text(line)
                    .font(DS.Font.prose(14.5))
                    .foregroundStyle(DS.text2)
                    .lineLimit(1)
                    .opacity(index == exampleIndex ? 1 : 0)
                    .blur(radius: index == exampleIndex ? 0 : 3)
            }
        }
        .frame(height: 26)
        .padding(.top, 10)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(currentExample))
    }

    private var currentExample: String {
        mode.examples.indices.contains(exampleIndex) ? mode.examples[exampleIndex] : ""
    }

    private func rotateExamples() async {
        exampleIndex = 0
        guard isActive, !reduceMotion, mode.examples.count > 1 else { return }
        while !Task.isCancelled {
            do {
                try await Task.sleep(for: .seconds(3.8))
            } catch {
                return
            }
            guard !Task.isCancelled else { return }
            let next = (exampleIndex + 1) % mode.examples.count
            withAnimation(.easeInOut(duration: 0.45)) {
                exampleIndex = next
            }
        }
    }

    // MARK: Links

    private var links: some View {
        HStack(spacing: 8) {
            ForEach(Array(mode.links.enumerated()), id: \.element.id) { index, link in
                if index > 0 {
                    Text(verbatim: "·")
                        .font(DS.Font.prose(11.5))
                        .foregroundStyle(DS.text4)
                }
                WelcomeLink(title: link.title) { onPick(link.prompt) }
            }
        }
        .padding(.top, 14)
    }

    private var hint: some View {
        HStack(spacing: 14) {
            HStack(spacing: 3) {
                DSKbd(text: "⌘F")
                Text(L10n.t("搜索对话"))
            }
            Text(L10n.t("直接打字也行"))
        }
        .font(DS.Font.prose(10.5))
        .foregroundStyle(DS.text4)
        .padding(.top, 12)
    }

    // MARK: Breathing

    private func updateBreathing() {
        guard !reduceMotion, isActive else {
            withAnimation(nil) { breathing = false }
            return
        }
        withAnimation(.easeInOut(duration: 7).repeatForever(autoreverses: true)) {
            breathing = true
        }
    }
}

/// 空态里的文字入口：默认带一条发丝下划线，悬停转强调色。
private struct WelcomeLink: View {
    let title: String
    let action: () -> Void

    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(DS.Font.prose(11.5, weight: .medium))
                .foregroundStyle(hovering ? DS.accent : DS.text2)
                .underline(true, color: hovering ? DS.accent.opacity(0.55) : DS.line2)
                .padding(.vertical, 3)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { value in
            withAnimation(DS.Motion.fade) { hovering = value }
        }
        .accessibilityHint(Text(L10n.t("只填入输入框，不会发送")))
    }
}
