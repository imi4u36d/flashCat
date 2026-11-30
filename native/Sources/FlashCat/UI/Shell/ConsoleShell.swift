// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import Combine
import FlashCatCore
import FlashCatKit
import SwiftUI

/// 控制台根视图：原生 `NavigationSplitView` 边栏 + 七个原生页面。
struct ConsoleView: View {
    @ObservedObject var state: AppState
    /// 插件自己的状态：启用、工作目录列表、当前项目。壳层持有它，
    /// 侧栏和设置页分别观察；不塞进 AppState，避免装配根继续膨胀。
    /// 启用状态与侧栏标题来自 `state.pluginHost` 启动时扫描到的插件包。
    @StateObject private var plugins: WorkspaceCoordinator

    init(state: AppState) {
        _state = ObservedObject(wrappedValue: state)
        _plugins = StateObject(wrappedValue: WorkspaceCoordinator(host: state.pluginHost))
    }

    @State private var showHub = false
    /// 重命名弹窗里的输入。线程本身挂在 `pendingThreadRename` 上，壳层只负责
    /// 把输入框和落点接起来。
    @State private var renameText = ""
    @StateObject private var thinkingSky = ThinkingSkyController()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Agent 写盘审批：挂在壳层而不是对话页，切到别的页面也能看到并处理，
    /// 不会让后台工具循环一直等一个已经不在屏幕上的 sheet。
    private var toolApprovalShown: Binding<ToolApprovalRequest?> {
        Binding(
            get: { state.chatSession.pendingToolApproval },
            set: { value in
                if value == nil { state.chatSession.resolveToolApproval(false) }
            })
    }

    private var sidebarVisibility: Binding<NavigationSplitViewVisibility> {
        Binding(
            get: { state.showsSidebar ? .all : .detailOnly },
            set: { visibility in
                state.setShowsSidebar(visibility != .detailOnly)
            }
        )
    }

    var body: some View {
        NavigationSplitView(columnVisibility: sidebarVisibility) {
            ConsoleNavigationPanel(state: state, sidebar: state.chat.sidebar, plugins: plugins)
                .navigationSplitViewColumnWidth(min: 200, ideal: 224, max: 280)
        } detail: {
            // 尺寸在布局这一拍就拿到，页面按它决定宽 / 窄版式。以前每页自己
            // 用 `onGeometryChange` 先猜一遍再纠正：切页时页面会被重建，那一次
            // 纠正就表现为内容整体上下弹一下。
            GeometryReader { proxy in
                detailContent(pageSize: proxy.size)
                    // 右侧顶栏自己垫一条不透明页面底色：工具栏背景交给系统时，
                    // 它会按采到的内容调明度；完全透明时，自定义布局的页面
                    //（对话页）又会把正文画进标题栏。高度取运行时安全区，
                    // 不写死 44/48，换系统或全屏都跟得上。
                    .overlay(alignment: .top) {
                        DS.pageFill
                            .frame(height: proxy.safeAreaInsets.top)
                            .ignoresSafeArea(edges: .top)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
            }
            // 标题栏与内容之间只画一条发丝线；七个页面共用，不再各写一套。
            .overlay(alignment: .top) {
                Rectangle()
                    .fill(DS.line)
                    .frame(height: 1)
                    .accessibilityHidden(true)
            }
            .background(DS.pageFill)
        }
        .overlay {
            if isShowingOnboarding {
                LaunchPage(state: state, installs: state.installs)
                    .transition(.opacity.animation(Motion.pageCrossfade))
            }
        }
        .overlay(alignment: .bottomLeading) {
            if !isShowingOnboarding, let notice = state.islandNotice {
                FloatingNoticeToast(notice: notice) { state.dismissToast() }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(reduceMotion ? nil : DS.Motion.smooth, value: state.islandNotice?.id)
        .overlay {
            if thinkingSky.isVisible {
                ThinkingSkyOverlay(controller: thinkingSky)
                    .transition(reduceMotion ? .opacity : .identity)
            }
        }
        .background {
            TitlebarImmersionBridge(
                isImmersed: thinkingSky.isImmersed,
                reduceMotion: reduceMotion
            )
            .frame(width: 0, height: 0)
            .allowsHitTesting(false)
        }
        .animation(reduceMotion ? .easeOut(duration: 0.16) : nil, value: thinkingSky.isVisible)
        .coordinateSpace(name: ThinkingSkySpace.name)
        .environment(\.thinkingSkyController, thinkingSky)
        .onPreferenceChange(ThinkingChipOriginKey.self) { point in
            if let point {
                thinkingSky.chipOrigin = point
            }
        }
        .onChange(of: state.section) { _, _ in
            if thinkingSky.isVisible {
                thinkingSky.cancel(reduceMotion: true)
            }
        }
        .onChange(of: isShowingOnboarding) { _, shown in
            if shown, thinkingSky.isVisible {
                thinkingSky.cancel(reduceMotion: true)
            }
        }
        .sheet(isPresented: downloadsShown) { DownloadCenterSheet(state: state) }
        .sheet(isPresented: $showHub) {
            HubSheet(state: state, hub: state.hub, engine: state.libraryEngine)
        }
        .sheet(item: toolApprovalShown) { request in
            ToolApprovalSheet(request: request) { approved in
                state.chatSession.resolveToolApproval(approved)
            }
        }
        .alert("切换模型？", isPresented: modelSwitchShown) {
            Button("取消", role: .cancel) { state.cancelModelSwitchRequest() }
            Button("停止并切换") { state.confirmModelSwitch() }
        } message: {
            Text(modelSwitchMessage)
        }
        .alert(
            L10n.format(
                "%@ 还没安装",
                state.pendingEngineInstall?.displayName ?? L10n.t("该引擎")),
            isPresented: engineInstallShown,
            presenting: state.pendingEngineInstall
        ) { _ in
            Button("去安装") { state.confirmEngineInstall() }
            Button("取消", role: .cancel) { state.cancelEngineInstall() }
        } message: { engine in
            Text("这个模型由 \(engine.displayName) 引擎驱动，先安装 \(engine.displayName) 才能切换到它。")
        }
        .alert("切换引擎？", isPresented: libraryUseShown, presenting: state.pendingLibraryUse) { request in
            Button(L10n.t(request.needsDownload ? "切换并下载" : "切换并使用")) { state.confirmLibraryUse() }
            Button("取消", role: .cancel) { state.cancelLibraryUse() }
        } message: { request in
            Text(
                "\(request.model) 属于 \(request.engine.displayName)，切换会先停掉 \(state.activeEngine.displayName)，再以这个模型启动 \(request.engine.displayName)。"
            )
        }
        .alert("删除这段对话？", isPresented: threadDeleteShown, presenting: state.pendingThreadDelete) { _ in
            Button("删除", role: .destructive) { state.confirmThreadDelete() }
            Button("取消", role: .cancel) { state.cancelThreadDelete() }
        } message: { thread in
            Text("「\(thread.title)」里的 \(thread.messages.count) 条消息会一并删除，无法恢复。")
        }
        .alert("重命名对话", isPresented: threadRenameShown, presenting: state.pendingThreadRename) { _ in
            TextField("名称", text: $renameText)
            Button("重命名") { state.confirmThreadRename(renameText) }
                .disabled(renameText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("取消", role: .cancel) { state.cancelThreadRename() }
        } message: { thread in
            Text("给「\(thread.title)」换一个名字。")
        }
        .onChange(of: state.pendingThreadRename) { _, thread in
            if let thread { renameText = thread.title }
        }
    }

    private var isShowingOnboarding: Bool {
        state.isPresentingLaunchPage || state.showsRecommendationPage
    }

    @ViewBuilder
    private func detailContent(pageSize: CGSize) -> some View {
        switch state.section {
        case .overview: OverviewPage(state: state, metrics: state.metrics, pageSize: pageSize)
        case .chat:
            ChatPage(
                state: state,
                chat: state.chat,
                pageSize: pageSize,
                isActive: !isShowingOnboarding)
        case .models:
            ModelsPage(
                state: state,
                showingHub: $showHub,
                showingDownloads: downloadsShown,
                pageSize: pageSize)
        case .engines: EnginesPage(state: state, installs: state.installs, pageSize: pageSize)
        case .logs: LogsPage(state: state, logFeed: state.logFeed, pageSize: pageSize)
        case .settings: SettingsPage(state: state, pageSize: pageSize, plugins: plugins)
        case .lab: LabPage(state: state, pageSize: pageSize)
        }
    }

    /// 下载中心由 `AppState` 持有：模型页和顶栏状态簇都能把它叫出来。
    private var downloadsShown: Binding<Bool> {
        Binding(
            get: { state.showsDownloadCenter },
            set: { state.showsDownloadCenter = $0 })
    }

    private var modelSwitchShown: Binding<Bool> {
        Binding(
            get: { state.confirmingModelSwitch != nil },
            set: { if !$0 { state.cancelModelSwitchRequest() } })
    }

    private var threadDeleteShown: Binding<Bool> {
        Binding(
            get: { state.pendingThreadDelete != nil },
            set: { if !$0 { state.cancelThreadDelete() } })
    }

    private var threadRenameShown: Binding<Bool> {
        Binding(
            get: { state.pendingThreadRename != nil },
            set: { if !$0 { state.cancelThreadRename() } })
    }

    private var modelSwitchMessage: String {
        let next = state.shortModelName(state.confirmingModelSwitch ?? "")
        let running = state.shortModelName(state.selectedModel)
        return L10n.format("将停止 %@ 并加载 %@，切换期间引擎暂时无法应答。", running, next)
    }

    private var engineInstallShown: Binding<Bool> {
        Binding(
            get: { state.pendingEngineInstall != nil },
            set: { if !$0 { state.cancelEngineInstall() } })
    }

    private var libraryUseShown: Binding<Bool> {
        Binding(
            get: { state.pendingLibraryUse != nil },
            set: { if !$0 { state.cancelLibraryUse() } })
    }
}

// MARK: - Window chrome helpers

struct WindowDragArea: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ nsView: NSView, context: Context) {}

    private final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    }
}
