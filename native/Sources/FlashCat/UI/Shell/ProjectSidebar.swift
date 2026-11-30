// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import FlashCatKit
import SwiftUI

/// 插件接管后的任务列表：工作目录 → 置顶任务 → 任务；最后是普通对话。
///
/// 这里是 Host 侧的原生渲染，不读文件、不拼路径；项目与任务都来自
/// `SidebarSnapshot`，动作回到 `AppState` / `WorkspaceCoordinator`。
struct ProjectSidebarTree: View {
    let snapshot: SidebarSnapshot
    let state: AppState
    let chat: ChatStore
    @ObservedObject var plugins: WorkspaceCoordinator
    let today: Date
    /// 新建任务：传工作目录路径；普通对话传 nil。
    let onNewTask: (String?) -> Void
    let onOpenWorkspace: () -> Void
    let onRemoveWorkspace: (SidebarProject) -> Void
    let onClearFilters: () -> Void

    /// 折叠与「显示更多」都是视图状态：不落盘，切页 / 搜索后仍保留。
    @State private var collapsed: Set<String> = []
    @State private var expanded: Set<String> = []

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.sidebarTypeScale) private var typeScale

    /// 任务区的动画高度是算出来的，不是量出来的：行高随字号档位走，折叠
    /// 容器只做「高度插值 + 上沿裁切」。数值必须和 `SidebarThreadRow`
    /// 与收起行保持一致。
    private enum Metrics {
        static let previewLimit = 4
    }

    private var taskRowHeight: CGFloat { typeScale.height(30) }
    private var moreRowHeight: CGFloat { typeScale.height(26) }
    /// 项目图标 + 行间距：任务标题与项目名落在同一条竖线上。
    private var taskIndent: CGFloat { typeScale.height(14) + 7 }

    /// 折叠项目与「显示更多」共用同一条曲线；减少动态效果时直接给终态。
    private var revealAnimation: Animation? {
        reduceMotion ? nil : DS.Motion.smooth
    }

    private var moveTargets: [SidebarMoveTarget] {
        plugins.workspaces.map { SidebarMoveTarget(id: $0.path, name: $0.name) }
    }

    var body: some View {
        Group {
            if snapshot.projects.isEmpty {
                if snapshot.isFiltered {
                    noResults
                } else {
                    emptyProjects
                }
            } else {
                VStack(spacing: 0) {
                    ForEach(snapshot.projects) { project in
                        projectGroup(project)
                    }
                }
                .padding(.top, 2)
            }
        }
        .onAppear { revealActiveThread(animated: false) }
        .onChange(of: state.currentThreadID) { _, _ in revealActiveThread() }
    }

    /// 新建 / 切换会话后，当前 thread 所在项目必须自己展开。「普通对话」
    /// 被折叠时只更新计数、不显示新会话，用户会以为消息没发出去。
    private func revealActiveThread(animated: Bool = true) {
        let id = state.currentThreadID
        guard
            !id.isEmpty,
            let project = snapshot.projects.first(where: { project in
                project.tasks.contains(where: { $0.id == id })
            })
        else { return }

        let index = project.tasks.firstIndex(where: { $0.id == id }) ?? 0
        let needsMore = index >= Metrics.previewLimit
        let isCollapsed = collapsed.contains(project.id)
        let needsExpanded = needsMore && !expanded.contains(project.id)
        guard isCollapsed || needsExpanded else { return }

        let change = {
            collapsed.remove(project.id)
            if needsMore { expanded.insert(project.id) }
        }
        if animated {
            withAnimation(revealAnimation, change)
        } else {
            change()
        }
    }

    @ViewBuilder
    private func projectGroup(_ project: SidebarProject) -> some View {
        let isCollapsed = !snapshot.isFiltered && collapsed.contains(project.id)
        let showsAll = snapshot.isFiltered || expanded.contains(project.id)
        let preview = Array(project.tasks.prefix(Metrics.previewLimit))
        let extra = Array(project.tasks.dropFirst(Metrics.previewLimit))
        let showsMore = !snapshot.isFiltered && !extra.isEmpty

        VStack(spacing: 0) {
            ProjectSidebarRow(
                project: project,
                active: project.isGeneral
                    ? plugins.activeWorkspaceID == nil
                    : plugins.activeWorkspaceID == project.id,
                onSelect: {
                    plugins.activate(project.isGeneral ? nil : project.id)
                    guard !snapshot.isFiltered, !project.tasks.isEmpty else { return }
                    withAnimation(revealAnimation) {
                        if isCollapsed {
                            collapsed.remove(project.id)
                        } else {
                            collapsed.insert(project.id)
                        }
                    }
                },
                onNewTask: {
                    withAnimation(revealAnimation) {
                        _ = collapsed.remove(project.id)
                    }
                    onNewTask(project.isGeneral ? nil : project.path)
                },
                onTogglePin: project.isGeneral
                    ? nil
                    : { plugins.togglePin(project.id) },
                onOpenInFinder: project.path.map { path in
                    { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)]) }
                },
                onRemove: project.isGeneral
                    ? nil
                    : { onRemoveWorkspace(project) })

            // 折叠不用条件渲染：那样整块行会按终态尺寸瞬间出现 / 消失，只有
            // 下面的分组在追动画。这里外框高度插值、按上沿裁切，行随高度逐行
            // 露出 / 收回，「显示更多」和项目折叠还能叠在同一条曲线里。
            SidebarReveal(
                isExpanded: !isCollapsed,
                height: isCollapsed
                    ? 0
                    : taskAreaHeight(
                        taskCount: project.tasks.count, showsAll: showsAll,
                        showsMore: showsMore)
            ) {
                VStack(spacing: 0) {
                    ForEach(preview) { task in
                        taskRow(task)
                    }

                    SidebarReveal(
                        isExpanded: showsAll,
                        height: showsAll
                            ? CGFloat(extra.count) * taskRowHeight
                            : 0
                    ) {
                        VStack(spacing: 0) {
                            ForEach(extra) { task in
                                taskRow(task)
                            }
                        }
                    }

                    if showsMore {
                        moreRow(project)
                    }
                }
            }
        }
        .padding(.bottom, 2)
    }

    private func taskAreaHeight(taskCount: Int, showsAll: Bool, showsMore: Bool) -> CGFloat {
        let visible =
            min(taskCount, Metrics.previewLimit)
            + (showsAll ? max(0, taskCount - Metrics.previewLimit) : 0)
        return CGFloat(visible) * taskRowHeight
            + (showsMore ? moreRowHeight : 0)
    }

    @ViewBuilder
    private func taskRow(_ task: SidebarTask) -> some View {
        if let thread = chat.threads.first(where: { $0.id == task.id }) {
            SidebarThreadRow(
                thread: thread,
                active: state.currentThreadID == thread.id && state.section == .chat,
                generating: state.generatingThreadID == thread.id,
                unread: state.unreadThreadIDs.contains(thread.id),
                timeText: ProjectTimeFormat.text(thread.updatedAt, now: today),
                extraLeading: taskIndent,
                showsPin: true,
                moveTargets: moveTargets,
                onMove: { workspaceID in
                    state.moveThread(thread.id, to: workspaceID)
                },
                onOpen: {
                    plugins.activate(thread.workspaceID)
                    state.openThread(thread)
                },
                onPin: { state.setThreadPinned(thread, !thread.pinned) },
                onRename: { state.requestThreadRename(thread) },
                onDelete: { state.requestThreadDelete(thread) }
            )
            .id(task.id)
        }
    }

    private func moreRow(_ project: SidebarProject) -> some View {
        let isExpanded = expanded.contains(project.id)
        return Button {
            withAnimation(revealAnimation) {
                if isExpanded {
                    expanded.remove(project.id)
                } else {
                    expanded.insert(project.id)
                }
            }
        } label: {
            Text(isExpanded ? L10n.t("收起") : L10n.t("显示更多"))
                .font(typeScale.font(12))
                .foregroundStyle(DS.text3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 10 + taskIndent)
                .frame(height: moreRowHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var noResults: some View {
        VStack(spacing: 6) {
            Text(L10n.t("没有匹配的任务"))
                .font(typeScale.font(13))
                .foregroundStyle(DS.text2)
            Button(L10n.t("清除搜索与筛选")) {
                onClearFilters()
            }
            .buttonStyle(.plain)
            .font(typeScale.font(12, weight: .medium))
            .foregroundStyle(DS.text2)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 34)
    }

    private var emptyProjects: some View {
        VStack(spacing: 7) {
            Image(systemName: "folder.badge.plus")
                .font(.system(size: typeScale.size(22)))
                .foregroundStyle(DS.text4)
                .padding(.bottom, 2)
            Text(L10n.t("还没有项目"))
                .font(typeScale.font(13, weight: .medium))
                .foregroundStyle(DS.text2)
            Text(L10n.t("打开一个工作目录，它本身就是项目；也可以直接新建普通对话。"))
                .font(typeScale.font(11.5))
                .foregroundStyle(DS.text3)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 18)
            Button(L10n.t("打开工作目录…")) {
                onOpenWorkspace()
            }
            .buttonStyle(.plain)
            .font(typeScale.font(12, weight: .medium))
            .foregroundStyle(DS.text2)
            .padding(.top, 3)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 38)
    }
}

/// 折叠区：外框高度跟随状态插值，内容按上沿裁切。
///
/// 收起动画期间内容仍然挂载（否则行会在动画一开始就消失，只剩一块空白在缩），
/// 动画结束后再释放，这样折叠项目不必常驻整棵任务列表。
private struct SidebarReveal<Content: View>: View {
    /// 终态是否展开：决定可交互、可朗读，以及收起后何时释放内容。
    let isExpanded: Bool
    /// 目标高度。行高固定，由调用方直接算，避免去量一个正在裁切的内容。
    let height: CGFloat
    @ViewBuilder var content: Content

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var keepsContent = false

    var body: some View {
        Group {
            if isExpanded || keepsContent {
                content
            }
        }
        .frame(height: height, alignment: .top)
        .clipped()
        .allowsHitTesting(isExpanded)
        .accessibilityHidden(!isExpanded)
        .task(id: isExpanded) {
            if isExpanded {
                keepsContent = true
                return
            }
            // 等高度动画走完再卸载（`DS.Motion.smooth` 0.28s，留一点余量）。
            if !reduceMotion {
                try? await Task.sleep(for: .milliseconds(400))
            }
            if !Task.isCancelled {
                keepsContent = false
            }
        }
    }
}

private struct ProjectSidebarRow: View {
    let project: SidebarProject
    let active: Bool
    let onSelect: () -> Void
    let onNewTask: () -> Void
    let onTogglePin: (() -> Void)?
    let onOpenInFinder: (() -> Void)?
    let onRemove: (() -> Void)?

    @State private var hovering = false
    @Environment(\.sidebarTypeScale) private var typeScale

    private var projectSymbol: String {
        project.isGeneral ? "bubble.left.and.bubble.right" : "folder"
    }

    var body: some View {
        ZStack(alignment: .trailing) {
            Button(action: onSelect) {
                HStack(spacing: 7) {
                    Image(systemName: projectSymbol)
                        .font(.system(size: typeScale.size(14), weight: .regular))
                        .foregroundStyle(active ? DS.text : DS.text3)
                        .frame(width: typeScale.height(14))

                    Text(project.isGeneral ? L10n.t(project.name) : project.name)
                        .font(typeScale.font(14, weight: active ? .regular : .light))
                        .foregroundStyle(DS.text)
                        .lineLimit(1)
                        .truncationMode(.tail)

                    if project.isPinned {
                        Image(systemName: "pin.fill")
                            .font(.system(size: typeScale.size(9), weight: .medium))
                            .foregroundStyle(DS.text3)
                            .accessibilityHidden(true)
                    }

                    if project.isGeneral, !project.tasks.isEmpty {
                        Text(verbatim: "\(project.tasks.count)")
                            .font(typeScale.numberFont(10.5))
                            .foregroundStyle(DS.text3)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 2)
                            .background(
                                RoundedRectangle(cornerRadius: 4, style: .continuous)
                                    .fill(Color.primary.opacity(0.055))
                            )
                    }

                    Spacer(minLength: 0)
                }
                .padding(.leading, 10)
                .padding(.trailing, typeScale.height(50))
                .frame(height: typeScale.height(30))
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if hovering {
                HStack(spacing: 1) {
                    ProjectRowActionButton(
                        systemName: "square.and.pencil",
                        help: L10n.t("新建会话"),
                        action: onNewTask)
                    if let onTogglePin, let onOpenInFinder, let onRemove {
                        ProjectRowMoreMenu(
                            project: project,
                            onTogglePin: onTogglePin,
                            onOpenInFinder: onOpenInFinder,
                            onRemove: onRemove)
                    }
                }
                .padding(.trailing, 5)
                .transition(.opacity)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                // 项目只是分组标题：选中靠图标颜色 / 字重表达，不再铺一块白卡，
                // 否则会比真正选中的会话更抢眼。
                .fill(hovering ? DS.hover : Color.clear)
        )
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .animation(DS.Motion.snappy, value: hovering)
        .contextMenu { menuItems }
        .help(project.path ?? L10n.t(project.name))
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    @ViewBuilder
    private var menuItems: some View {
        Button(L10n.t("新建会话")) { onNewTask() }
        if let onTogglePin {
            Button(project.isPinned ? L10n.t("取消置顶") : L10n.t("置顶")) {
                onTogglePin()
            }
        }
        if let onOpenInFinder {
            Button(L10n.t("在 Finder 中打开")) { onOpenInFinder() }
        }
        if let onRemove {
            Divider()
            Button(L10n.t("删除"), role: .destructive) { onRemove() }
        }
    }
}

private struct ProjectRowActionButton: View {
    let systemName: String
    let help: String
    let action: () -> Void

    @State private var hovering = false
    @Environment(\.sidebarTypeScale) private var typeScale

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: typeScale.size(11), weight: .medium))
                .foregroundStyle(hovering ? DS.text : DS.text3)
                .frame(width: typeScale.height(20), height: typeScale.height(20))
                .background(
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(hovering ? Color.primary.opacity(0.07) : Color.clear)
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(help)
        .accessibilityLabel(help)
    }
}

private struct ProjectRowMoreMenu: View {
    let project: SidebarProject
    let onTogglePin: () -> Void
    let onOpenInFinder: () -> Void
    let onRemove: () -> Void

    @State private var hovering = false
    @Environment(\.sidebarTypeScale) private var typeScale

    var body: some View {
        Menu {
            Button(project.isPinned ? L10n.t("取消置顶") : L10n.t("置顶")) {
                onTogglePin()
            }
            Button(L10n.t("在 Finder 中打开")) { onOpenInFinder() }
            Divider()
            Button(L10n.t("删除"), role: .destructive) { onRemove() }
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: typeScale.size(11), weight: .medium))
                .foregroundStyle(hovering ? DS.text : DS.text3)
                .frame(width: typeScale.height(20), height: typeScale.height(20))
                .background(
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(hovering ? Color.primary.opacity(0.07) : Color.clear)
                )
                .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(L10n.t("更多操作"))
        .accessibilityLabel(L10n.t("更多操作"))
    }
}

/// 项目树里的时间读数：今天 15分 / 3天，和设计稿一致；跨年只到月份。
enum ProjectTimeFormat {
    static func text(_ date: Date, now: Date = Date()) -> String {
        let seconds = max(0, now.timeIntervalSince(date))
        if seconds < 60 { return L10n.t("刚刚") }
        if seconds < 3_600 { return "\(Int(seconds / 60))\(L10n.t("分"))" }
        if seconds < 86_400 { return "\(Int(seconds / 3_600))\(L10n.t("小时"))" }
        if seconds < 604_800 { return "\(Int(seconds / 86_400))\(L10n.t("天"))" }

        let calendar = Calendar.current
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        let currentYear = calendar.component(.year, from: now)
        guard let year = parts.year, let month = parts.month, let day = parts.day else {
            return "—"
        }
        if year == currentYear {
            return String(format: "%02d-%02d", month, day)
        }
        return String(format: "%04d-%02d", year, month)
    }
}
