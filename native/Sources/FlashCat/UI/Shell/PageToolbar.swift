// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import FlashCatKit
import SwiftUI

// MARK: - Page title in the native toolbar

/// toolbar 三类槽位的稳定标识。切页时每个页面都会重建自己的 `ToolbarItem`；
/// 不给 id 的话 AppKit 会把三枚 item 整排删掉再插回去（状态胶囊、动作按钮都会
/// 跟着走一段进出场），给了 id 才会原地更新内容。
enum DSToolbarSlot {
    static let title = "flashCat.toolbar.title"
    static let anchor = "flashCat.toolbar.anchor"
    static let actions = "flashCat.toolbar.actions"
}

/// 原生 toolbar 的页名：左对齐、贴住内容左缘。
/// 页名不承载页面统计或全局状态；统计留在内容区，全局状态在右端仪表胶囊里。
/// 窄窗口同样只留页名。
struct DSToolbarPageTitle: View {
    var title: String

    var body: some View {
        Text(L10n.t(title))
            .font(DS.Font.prose(15, weight: .semibold))
            .tracking(-0.2)
            .foregroundStyle(DS.text)
            .lineLimit(1)
            .fixedSize()
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Toolbar action row

/// macOS 26 的 toolbar 在没有 principal 槽时，会把 trailing 动作紧贴在页名后面；
/// 放一枚 1pt 的透明锚点占住 principal，动作与仪表胶囊才会贴住内容右缘。
struct DSToolbarAnchor: View {
    var body: some View {
        Color.clear
            .frame(width: 1, height: 1)
            .accessibilityHidden(true)
    }
}

/// 页面动作在左、状态区在右；动作之间 6pt，动作组与状态区 12pt。
/// 所有控制台页面共用这一条结构，右侧不再各写一套。
struct DSToolbarActionRow<Actions: View>: View {
    @ObservedObject var state: AppState
    var compact: Bool = false
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        HStack(spacing: 12) {
            HStack(spacing: 6) {
                actions()
            }
            DSGlobalStatusCluster(state: state, compact: compact)
        }
        .fixedSize()
        // toolbar 自带 trailing 内缩；补 15pt 让铃铛右缘落在内容右缘（20pt 留白）。
        .padding(.trailing, 15)
    }
}

// MARK: - Global status cluster

/// 原生 toolbar 最右端的状态区：引擎开关 / 下载进度 / 通知。
/// 没有胶囊外壳：静止只显示状态图形，悬停才浮出操作图标。
struct DSGlobalStatusCluster: View {
    @ObservedObject var state: AppState
    var compact: Bool = false

    @State private var activityOpen = false
    @State private var bellSwing = 0

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(state: AppState, compact: Bool = false) {
        self.state = state
        self.compact = compact
    }

    // MARK: Derived state

    private var activeDownload: ModelDownloadTask? {
        state.downloadTasks.first { $0.status == .downloading }
            ?? state.downloadTasks.first { $0.status == .paused }
    }

    private var downloadFraction: Double? {
        if let fraction = activeDownload?.fraction { return fraction }
        return state.downloadFraction
    }

    private var downloadPaused: Bool {
        activeDownload?.status == .paused
    }

    private var showsDownload: Bool {
        !compact
            && (state.downloadingModel != nil
                || state.downloadTasks.contains {
                    $0.status == .downloading || $0.status == .paused
                })
    }

    // MARK: Body

    var body: some View {
        HStack(spacing: 8) {
            DSEnginePowerButton(state: state)
            if showsDownload {
                DSDownloadButton(
                    fraction: downloadFraction,
                    paused: downloadPaused,
                    activityOpen: $activityOpen)
            }
            noticeSegment
        }
        .frame(height: 24)
        .accessibilityElement(children: .contain)
    }

    private var noticeSegment: some View {
        Button {
            activityOpen.toggle()
        } label: {
            DSNoticeBell(unread: state.islandUnread > 0, swing: bellSwing)
        }
        .buttonStyle(.plain)
        .onHover { inside in
            guard inside, !reduceMotion else { return }
            bellSwing += 1
        }
        .help(L10n.t("下载与通知"))
        .accessibilityLabel(L10n.t("通知"))
        .popover(isPresented: $activityOpen, arrowEdge: .top) {
            DSActivityToolbarPopover(state: state, isPresented: $activityOpen)
        }
    }
}

// MARK: - Engine power button

/// 引擎状态与启停：静止只有状态图形，悬停变成对应操作（▶ / ■ / ↻）。
/// 点击直接启停；启动中可取消；重启 / 日志 / 端点收进右键菜单。
private struct DSEnginePowerButton: View {
    @ObservedObject var state: AppState

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hovering = false

    private enum Phase: Equatable {
        case off, on, starting, stopping, failed
    }

    private var phase: Phase {
        switch state.serverState {
        case .failed: return .failed
        case .ready where state.canChat: return .on
        case .starting, .ready: return .starting
        case .stopping: return .stopping
        case .stopped: return .off
        }
    }

    private var actionHelp: String {
        switch phase {
        case .off: return L10n.t("启动")
        case .on: return L10n.t("停止")
        case .starting: return L10n.t("取消")
        case .stopping: return L10n.t("停止中")
        case .failed: return L10n.t("重启")
        }
    }

    private var canMorph: Bool {
        phase == .off || phase == .on || phase == .failed
    }

    private var showsAction: Bool {
        hovering && canMorph
    }

    private var showsFill: Bool {
        hovering && phase != .stopping
    }

    var body: some View {
        Button(action: perform) {
            ZStack {
                restingGlyph
                    .opacity(showsAction ? 0 : 1)
                    .scaleEffect(showsAction ? 0.7 : 1)
                actionGlyph
                    .opacity(showsAction ? 1 : 0)
                    .scaleEffect(showsAction ? 1 : 0.7)
            }
            .frame(width: 24, height: 24)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(showsFill ? DS.hover : Color.clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(actionHelp)
        .accessibilityLabel(actionHelp)
        .contextMenu {
            Button(L10n.t("重启")) { state.restartService() }
                .disabled(!state.isRunning && phase != .failed)
            Button(L10n.t("日志")) { state.section = .logs }
            Button(L10n.t("复制接口地址")) {
                state.copy("127.0.0.1:\(state.port)")
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.14), value: hovering)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.14), value: phase)
    }

    @ViewBuilder private var restingGlyph: some View {
        switch phase {
        case .off:
            Circle()
                .strokeBorder(DS.text3, lineWidth: 1.5)
                .frame(width: 8, height: 8)
        case .on:
            DSBreathingDot()
        case .starting, .stopping:
            DSSpinGlyph()
        case .failed:
            Image(systemName: "exclamationmark.circle")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(DS.err)
        }
    }

    @ViewBuilder private var actionGlyph: some View {
        switch phase {
        case .off:
            Image(systemName: "play.fill")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(DS.text)
        case .on:
            Image(systemName: "stop.fill")
                .font(.system(size: 9))
                .foregroundStyle(DS.text)
        case .failed:
            Image(systemName: "arrow.clockwise")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(DS.err)
        case .starting, .stopping:
            EmptyView()
        }
    }

    private func perform() {
        switch phase {
        case .off, .on:
            state.toggleService()
        case .starting:
            // 进程已经起来才允许取消，避免把「安装中」再启动一遍。
            if state.isRunning { state.toggleService() }
        case .stopping:
            break
        case .failed:
            state.restartService()
        }
    }
}

// MARK: - Toolbar-safe looping

/// toolbar 里不能用 `repeatForever`：那条无限动画会把 AppKit 的 toolbar
/// item 布局一起带上同一条曲线，整组状态图形会沿对角线持续漂移。
/// 连续动效一律按时间取相位、由 `TimelineView` 重画图形，不产生动画事务。
private enum DSToolbarLoop {
    static let frameInterval = 1.0 / 24.0

    /// 把时间折成 `0..<1` 的循环进度。
    static func cycle(at date: Date, period: TimeInterval) -> Double {
        let offset = date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period)
        return offset / period
    }

    /// `0 → 1 → 0` 的正弦往返，对应一次完整的呼吸周期。
    static func wave(at date: Date, period: TimeInterval) -> Double {
        (1 - cos(cycle(at: date, period: period) * 2 * .pi)) / 2
    }
}

/// 运行中的状态点：实心绿点 + 呼吸光晕；减少动态效果时保持静态光晕。
private struct DSBreathingDot: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// 一次完整的呼吸往返：2.4s 放大 + 2.4s 收回。
    private static let period: TimeInterval = 4.8

    var body: some View {
        ZStack {
            if reduceMotion {
                halo(level: 0)
            } else {
                TimelineView(.animation(minimumInterval: DSToolbarLoop.frameInterval)) { context in
                    halo(level: DSToolbarLoop.wave(at: context.date, period: Self.period))
                }
            }
            Circle()
                .fill(DS.ok)
                .frame(width: 8, height: 8)
        }
        .frame(width: 24, height: 24)
    }

    private func halo(level: Double) -> some View {
        Circle()
            .fill(DS.ok.opacity(0.22))
            .frame(width: 15, height: 15)
            .scaleEffect(0.85 + 0.55 * level)
            .opacity(1 - 0.6 * level)
    }
}

/// 启动 / 停止中的转圈：淡轨道 + 亮弧。
private struct DSSpinGlyph: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let period: TimeInterval = 0.85

    var body: some View {
        ZStack {
            Circle()
                .stroke(DS.warn.opacity(0.22), lineWidth: 1.6)
            if reduceMotion {
                arc(turn: 0)
            } else {
                TimelineView(.animation(minimumInterval: DSToolbarLoop.frameInterval)) { context in
                    arc(turn: DSToolbarLoop.cycle(at: context.date, period: Self.period))
                }
            }
        }
        .frame(width: 12, height: 12)
    }

    private func arc(turn: Double) -> some View {
        Circle()
            .trim(from: 0, to: 0.72)
            .stroke(DS.warn, style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
            .rotationEffect(.degrees(turn * 360))
    }
}

// MARK: - Download ring

private struct DSDownloadButton: View {
    var fraction: Double?
    var paused: Bool
    @Binding var activityOpen: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hovering = false

    var body: some View {
        Button {
            activityOpen.toggle()
        } label: {
            DSDownloadRing(fraction: fraction, paused: paused)
                .scaleEffect(hovering ? 1.07 : 1)
                .frame(width: 24, height: 24)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.14), value: hovering)
        .help(L10n.t("下载"))
        .accessibilityLabel(L10n.t(paused ? "已暂停" : "下载"))
    }
}

/// 14pt 进度圈：强调色进度弧；下载中叠一段绕圈游标，暂停时转灰并显示暂停记号。
private struct DSDownloadRing: View {
    var fraction: Double?
    var paused: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let orbitPeriod: TimeInterval = 1.6

    private var progress: Double {
        min(max(fraction ?? 0, 0), 1)
    }

    var body: some View {
        ZStack {
            Circle()
                .stroke(paused ? DS.line2 : DS.accent.opacity(0.24), lineWidth: 1.8)
            if progress > 0 {
                Circle()
                    .trim(from: 0, to: progress)
                    .stroke(
                        paused ? DS.text3 : DS.accent,
                        style: StrokeStyle(lineWidth: 1.8, lineCap: .round)
                    )
                    .rotationEffect(.degrees(-90))
            }
            if paused {
                HStack(spacing: 1.5) {
                    Capsule().frame(width: 1.5, height: 5.5)
                    Capsule().frame(width: 1.5, height: 5.5)
                }
                .foregroundStyle(DS.text3)
            } else if reduceMotion {
                orbit(turn: 0)
            } else {
                TimelineView(.animation(minimumInterval: DSToolbarLoop.frameInterval)) { context in
                    orbit(turn: DSToolbarLoop.cycle(at: context.date, period: Self.orbitPeriod))
                }
            }
        }
        .frame(width: 14, height: 14)
        .accessibilityHidden(true)
    }

    private func orbit(turn: Double) -> some View {
        Circle()
            .trim(from: 0, to: 0.09)
            .stroke(
                DS.accent.opacity(0.55),
                style: StrokeStyle(lineWidth: 1.8, lineCap: .round)
            )
            .rotationEffect(.degrees(turn * 360))
    }
}

// MARK: - Notice bell

/// 铃铛：有未读时在正文色与主题色之间呼吸；悬停摆动一次，不铺灰底。
/// 呼吸同样按时间取相位，避免 toolbar item 的布局被无限动画带着走。
private struct DSNoticeBell: View {
    var unread: Bool
    var swing: Int

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// 与引擎呼吸点同一节奏（2.4s 一程）。
    private static let period: TimeInterval = 4.8

    private var bell: some View {
        Image(systemName: "bell")
            .font(.system(size: 12, weight: .regular))
            .frame(width: 24, height: 24)
    }

    var body: some View {
        Group {
            if unread, !reduceMotion {
                TimelineView(.animation(minimumInterval: DSToolbarLoop.frameInterval)) { context in
                    bell.foregroundStyle(
                        DS.text2.mix(
                            with: DS.accent,
                            by: DSToolbarLoop.wave(at: context.date, period: Self.period)))
                }
            } else {
                bell.foregroundStyle(unread ? DS.accent : DS.text3)
            }
        }
        .keyframeAnimator(initialValue: 0.0, trigger: swing) { content, angle in
            content.rotationEffect(
                .degrees(angle),
                anchor: UnitPoint(x: 0.5, y: 0.34))
        } keyframes: { _ in
            KeyframeTrack {
                CubicKeyframe(-14, duration: 0.14)
                CubicKeyframe(10, duration: 0.14)
                CubicKeyframe(-5, duration: 0.14)
                CubicKeyframe(2, duration: 0.14)
                CubicKeyframe(0, duration: 0.16)
            }
        }
    }
}

// MARK: - Activity popover

private struct DSActivityToolbarPopover: View {
    @ObservedObject var state: AppState
    @Binding var isPresented: Bool

    private var tasks: [ModelDownloadTask] {
        Array(
            state.downloadTasks
                .filter { $0.status == .downloading || $0.status == .paused || $0.status == .failed }
                .prefix(2))
    }

    private var notices: [IslandNotice] {
        Array(state.islandNotices.prefix(3))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(L10n.t("活动"))
                    .font(DS.Font.prose(13.5, weight: .semibold))
                    .foregroundStyle(DS.text)
                Text(L10n.t(activitySubtitle))
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                Spacer(minLength: 8)
                if state.islandUnread > 0 {
                    Button(L10n.t("全部已读")) {
                        state.markIslandNoticesRead()
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(DS.accent)
                }
            }
            .padding(.bottom, 9)

            if !tasks.isEmpty {
                sectionLabel("进行中")
                VStack(spacing: 6) {
                    ForEach(tasks) { task in
                        downloadRow(task)
                    }
                }
            }

            sectionLabel("通知")
            if notices.isEmpty {
                Text(L10n.t("暂无阻塞通知"))
                    .font(DS.Font.prose(11.5))
                    .foregroundStyle(DS.text3)
                    .padding(.horizontal, 2)
                    .padding(.vertical, 8)
            } else {
                VStack(spacing: 0) {
                    ForEach(notices) { notice in
                        noticeRow(notice)
                    }
                }
            }

            Rectangle().fill(DS.line).frame(height: 1).padding(.top, 8)

            HStack(spacing: 6) {
                Button(L10n.t("打开下载中心")) {
                    isPresented = false
                    DispatchQueue.main.async {
                        state.showsDownloadCenter = true
                    }
                }
                .buttonStyle(.ds(.ghost, size: .small))

                Button(L10n.t("查看日志")) {
                    isPresented = false
                    state.section = .logs
                }
                .buttonStyle(.ds(.ghost, size: .small))
                Spacer(minLength: 0)
            }
            .padding(.top, 4)
        }
        .padding(12)
        .frame(width: 340)
        .dsPopoverSurface()
    }

    private var activitySubtitle: String {
        var parts: [String] = []
        if !tasks.isEmpty { parts.append(L10n.format("%lld 个下载", Int64(tasks.count))) }
        if state.islandUnread > 0 {
            parts.append(L10n.format("%lld 条未读", Int64(state.islandUnread)))
        }
        return parts.isEmpty ? L10n.t("暂无后台任务") : parts.joined(separator: " · ")
    }

    private func sectionLabel(_ text: String) -> some View {
        Text(L10n.t(text))
            .font(.system(size: 10.5, weight: .semibold))
            .foregroundStyle(DS.text3)
            .padding(.top, 2)
            .padding(.bottom, 5)
    }

    private func downloadRow(_ task: ModelDownloadTask) -> some View {
        let fraction = task.fraction ?? (task.status == .downloading ? state.downloadFraction : nil)
        let speed = task.status == .downloading ? state.downloadSpeed : 0
        let percent = Int(((fraction ?? 0) * 100).rounded())
        let statusText: String =
            switch task.status {
            case .downloading: "\(percent)%"
            case .paused: L10n.t("已暂停")
            case .failed: L10n.t("失败")
            }

        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: "arrow.down")
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(DS.accent)
                .frame(width: 22, height: 22)
                .background(DS.rect(6).fill(DS.accentSoft))

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(state.shortModelName(task.model))
                        .font(DS.Font.prose(11.5, weight: .medium))
                        .foregroundStyle(DS.text)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 4)
                    Text(verbatim: statusText)
                        .font(DS.Font.number(10.5, weight: .semibold))
                        .foregroundStyle(task.status == .failed ? DS.err : DS.accent)
                }

                DSMeter(value: fraction ?? 0, tint: DS.accent)
                    .frame(height: 3)

                HStack(spacing: 8) {
                    Text(verbatim: downloadDetail(task, fraction: fraction, speed: speed))
                        .font(.system(size: 10.5))
                        .foregroundStyle(DS.text3)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Spacer(minLength: 4)
                    downloadControls(task)
                }
            }
        }
        .padding(9)
        .background(DS.rect(DS.Radius.md).fill(DS.bg))
    }

    private func downloadDetail(
        _ task: ModelDownloadTask,
        fraction: Double?,
        speed: Double
    ) -> String {
        if task.status == .paused {
            return L10n.format(
                "已下载 %@ / %@",
                Format.size(task.downloadedBytes),
                task.totalBytes > 0 ? Format.size(task.totalBytes) : "—")
        }
        if task.status == .failed {
            return L10n.t("传输中断，可继续")
        }
        let speedText = Format.rate(speed)
        if task.totalBytes > 0 {
            return "\(speedText) · \(Format.size(task.downloadedBytes)) / \(Format.size(task.totalBytes))"
        }
        return speedText
    }

    @ViewBuilder
    private func downloadControls(_ task: ModelDownloadTask) -> some View {
        HStack(spacing: 1) {
            if task.status == .downloading {
                iconButton("pause.fill", help: "暂停下载") {
                    state.pauseDownload()
                }
            } else {
                iconButton("play.fill", help: "继续下载") {
                    state.resumeDownload(task)
                }
            }
            iconButton("xmark", help: "取消下载") {
                state.cancelDownload(task)
            }
        }
    }

    private func iconButton(
        _ systemName: String,
        help: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(DS.text3)
                .frame(width: 20, height: 20)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(L10n.t(help))
    }

    private func noticeRow(_ notice: IslandNotice) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Circle()
                .fill(noticeColor(notice.kind))
                .frame(width: 6, height: 6)
                .padding(.top, 4)
            VStack(alignment: .leading, spacing: 1) {
                Text(notice.title)
                    .font(DS.Font.prose(11.5, weight: .medium))
                    .foregroundStyle(DS.text)
                    .lineLimit(1)
                Text(notice.message)
                    .font(.system(size: 10.5))
                    .foregroundStyle(DS.text3)
                    .lineLimit(2)
            }
            Spacer(minLength: 6)
            Text(verbatim: Format.clock(notice.date))
                .font(.system(size: 10))
                .foregroundStyle(DS.text4)
                .monospacedDigit()
        }
        .padding(.horizontal, 2)
        .padding(.vertical, 6)
    }

    private func noticeColor(_ kind: IslandNotice.Kind) -> Color {
        switch kind {
        case .info: return DS.info
        case .success: return DS.ok
        case .warning: return DS.warn
        case .error: return DS.err
        }
    }
}
