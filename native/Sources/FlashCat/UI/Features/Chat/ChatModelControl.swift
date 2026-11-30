// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Combine
import FlashCatCore
import FlashCatKit
import SwiftUI

/// 模型选择器：引擎图标 + 完整模型 id。没有胶囊底色、没有描边、没有箭头；
/// 点名字本身就是「换模型」的唯一动作，右侧紧邻的是思考级别控件。
/// 底排按位置传入高度。
struct ChatModelControl: View {
    @ObservedObject var state: AppState
    let chat: ChatStore
    var height: CGFloat = 26
    var isActive: Bool = true
    /// 模型列表是否正从输入卡里展开。
    var isPickerOpen: Bool = false
    var onTogglePicker: () -> Void

    @State private var generating = false

    private var modelText: String {
        let raw = state.selectedModel.trimmingCharacters(in: .whitespaces)
        guard !raw.isEmpty else { return L10n.t("选择模型") }
        // 底排只放短名；完整仓库 id 在悬停提示里。
        return state.shortModelName(raw)
    }

    var body: some View {
        Button {
            onTogglePicker()
        } label: {
            HStack(spacing: 6) {
                engineBadge

                Text(modelText)
                    .font(DS.Font.prose(12, weight: .medium))
                    .foregroundStyle(isPickerOpen ? DS.accent : DS.text)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: 300, alignment: .leading)
            }
            .padding(.horizontal, 5)
            .frame(height: height)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plainHit)
        .disabled(generating)
        .opacity(generating ? 0.55 : 1)
        .onAppear { generating = chat.generating }
        .onReceive(chat.$generating) { value in
            if generating != value { generating = value }
        }
        // 底排放短名；完整仓库 id 与引擎名留在悬停提示里。
        .help(
            isPickerOpen
                ? L10n.t("收起模型列表")
                : (state.selectedModel.isEmpty
                    ? L10n.t("切换模型")
                    : "\(state.activeEngine.displayName) · \(state.selectedModel)")
        )
        .accessibilityLabel(L10n.t("模型"))
        .accessibilityValue(modelText)
    }

    /// 引擎图标上的状态角标：只在异常或加载中提示，正常运行时不再留一颗
    /// 孤立的灰点。停机的可发送状态由发送键自己表达。
    private var engineBadge: some View {
        ZStack(alignment: .bottomTrailing) {
            EngineMark(id: state.activeEngine, size: 16)
            if showsStatusBadge {
                DSStatusDot(color: statusColor, live: false, size: 5)
                    .offset(x: 2, y: 2)
            }
        }
        .frame(width: 18, height: 18)
    }

    private var showsStatusBadge: Bool {
        isActive && (state.serverState == .failed || state.isModelBusy)
    }

    private var statusColor: Color {
        if state.serverState == .failed { return DS.err }
        if state.isModelBusy { return DS.warn }
        return state.canChat ? DS.ok : DS.text4
    }
}

/// 思考等级怎么读成一句话：生成参数弹层的无障碍读数与测试共用。
enum ChatThinkingLevel {
    static func text(mode: ThinkingMode, effort: ReasoningEffort) -> String {
        switch mode {
        case .automatic: return "自动"
        case .off: return "关闭"
        case .on: return effort.label
        }
    }
}

/// 输入卡底排的思考级别：脑图标 + 当前档位，点开切换。
/// 五档和生成参数面板里的模式 / 等级对应：
/// 关闭，以及开启后的低 / 中 / 高 / 极高。
struct ChatThinkingControl: View {
    let settings: AppSettings

    @AppStorage("thinkingMode") private var storedMode = ThinkingMode.automatic.rawValue
    @AppStorage("reasoningEffort") private var storedEffort = ReasoningEffort.medium.rawValue
    @State private var hovering = false
    @State private var lastPulseTick: Int = 0
    @State private var haloOpacity: Double = 0
    @State private var haloExpansion: CGFloat = 0
    @State private var labelScale: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.thinkingSkyController) private var thinkingSky
    @Environment(\.colorScheme) private var colorScheme

    private var mode: ThinkingMode {
        ThinkingMode(rawValue: storedMode) ?? .automatic
    }

    private var effort: ReasoningEffort {
        ReasoningEffort.stored(storedEffort)
    }

    private var choice: ChatThinkingChoice {
        ChatThinkingChoice.current(mode: mode, effort: effort)
    }

    private var rampColors: [Color] {
        ThinkingSkyPalette.rampColors(
            at: Double(choice.levelIndex),
            isDark: colorScheme == .dark
        )
    }

    private var iconInk: Color {
        if hovering { return DS.text }
        if choice.levelIndex >= 1, rampColors.count >= 3 {
            return rampColors[2]
        }
        return choice.tint
    }

    private var pulsePublisher: AnyPublisher<Int, Never> {
        thinkingSky?.$commitPulseTick.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()
    }

    var body: some View {
        Button {
            thinkingSky?.open(settings: settings, reduceMotion: reduceMotion)
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "brain")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(iconInk)
                Text(choice.title)
                    .font(DS.Font.prose(12, weight: .medium))
                    .foregroundStyle(
                        LinearGradient(
                            colors: rampColors,
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                    )
                    .lineLimit(1)
                    .scaleEffect(labelScale)
                    .background {
                        GeometryReader { geo in
                            let frame = geo.frame(in: .named(ThinkingSkySpace.name))
                            Color.clear.preference(
                                key: ThinkingChipOriginKey.self,
                                value: CGPoint(x: frame.midX, y: frame.midY)
                            )
                        }
                    }
            }
            .padding(.horizontal, 5)
            .frame(height: 26)
            .contentShape(Rectangle())
            .overlay {
                if haloOpacity > 0.001 {
                    RoundedRectangle(cornerRadius: 7 + haloExpansion * 0.4, style: .continuous)
                        .stroke(
                            RGBColor(255, 132, 56).swiftUIColor(alpha: haloOpacity),
                            lineWidth: max(1.0, 2.5 - haloExpansion * 0.15)
                        )
                        .padding(-haloExpansion)
                        .allowsHitTesting(false)
                }
            }
        }
        .buttonStyle(.plain)
        .fixedSize()
        .onHover { value in
            if reduceMotion {
                hovering = value
            } else {
                withAnimation(DS.Motion.snappy) { hovering = value }
            }
        }
        .onReceive(pulsePublisher) { tick in
            guard tick > lastPulseTick else { return }
            lastPulseTick = tick
            triggerCommitPulse()
        }
        .help(L10n.t("切换思考级别"))
        .accessibilityLabel(L10n.t("思考级别"))
        .accessibilityValue(choice.title)
    }

    private func triggerCommitPulse() {
        guard !reduceMotion else { return }
        haloExpansion = 0
        haloOpacity = 0.55
        labelScale = 1.0

        withAnimation(.timingCurve(0.2, 0, 0, 1, duration: 0.78)) {
            haloExpansion = 9
            haloOpacity = 0
        }
        withAnimation(.timingCurve(0.2, 0, 0, 1, duration: 0.23)) {
            labelScale = 1.16
        }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 230_000_000)
            withAnimation(.timingCurve(0.2, 0, 0, 1, duration: 0.55)) {
                labelScale = 1.0
            }
        }
    }
}

/// 底排的五档思考级别。文案用短中文，以免把模型名挤掉；
/// 设置页仍保留 Low / Medium / High / XHigh。
enum ChatThinkingChoice: String, CaseIterable, Identifiable {
    case off
    case low
    case medium
    case high
    case xhigh

    var id: String { rawValue }

    init(effort: ReasoningEffort) {
        switch effort {
        case .low: self = .low
        case .medium: self = .medium
        case .high: self = .high
        case .xhigh: self = .xhigh
        }
    }

    var effort: ReasoningEffort? {
        switch self {
        case .off: return nil
        case .low: return .low
        case .medium: return .medium
        case .high: return .high
        case .xhigh: return .xhigh
        }
    }

    var title: String {
        switch self {
        case .off: return L10n.t("关闭")
        case .low: return L10n.t("低")
        case .medium: return L10n.t("中")
        case .high: return L10n.t("高")
        case .xhigh: return L10n.t("极高")
        }
    }

    var tint: Color {
        switch self {
        case .off: return DS.text4
        case .low: return DS.text3
        case .medium, .high: return DS.text2
        case .xhigh: return DS.accent
        }
    }
}
