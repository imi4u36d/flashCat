// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import FlashCatKit
import SwiftUI

/// 插件详情页。版式由插件清单里的 `detail` 选择，Host 只实现
/// `toolbox` / `workspaces` / `generic` 三种原生页面，插件不能塞任意视图。
struct PluginDetailPage: View {
    let package: PluginPackage
    @ObservedObject var host: PluginHost
    @ObservedObject var plugins: WorkspaceCoordinator
    @ObservedObject var toolbox: ToolboxStore
    let onBack: () -> Void
    let onOpenChat: () -> Void

    @State private var editor: ToolEditorContext?
    @State private var pendingDelete: ToolboxDefinition?
    @State private var confirmingRestore = false

    private var descriptor: PluginDescriptor { package.descriptor }
    private var isEnabled: Bool { host.isEnabled(package.id) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            backRow
            header
            switch descriptor.detailKind {
            case .workspaces:
                workspacesDetail
            case .toolbox:
                toolboxDetail
            case .generic:
                genericDetail
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(item: $editor) { context in
            ToolEditorSheet(
                toolbox: toolbox, definition: context.definition, isNew: context.isNew)
        }
        .alert(
            L10n.t("删除工具？"),
            isPresented: Binding(
                get: { pendingDelete != nil },
                set: { if !$0 { pendingDelete = nil } }),
            presenting: pendingDelete
        ) { tool in
            Button(L10n.t("删除"), role: .destructive) {
                toolbox.delete(id: tool.id)
                pendingDelete = nil
            }
            Button(L10n.t("取消"), role: .cancel) { pendingDelete = nil }
        } message: { tool in
            Text(
                L10n.t(
                    tool.isBuiltIn
                        ? "可从「恢复内置」找回。"
                        : "删除后不能恢复；历史消息不受影响。"))
        }
        .confirmationDialog(
            L10n.t("恢复内置工具？"),
            isPresented: $confirmingRestore,
            titleVisibility: .visible
        ) {
            Button(L10n.t("恢复")) { toolbox.restoreBuiltIns() }
            Button(L10n.t("取消"), role: .cancel) {}
        } message: {
            Text(L10n.t("会重置内置工具，自定义工具不变。"))
        }
    }

    // MARK: - Chrome

    private var backRow: some View {
        Button(action: onBack) {
            HStack(spacing: 5) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 10, weight: .semibold))
                Text(L10n.t("插件"))
                    .font(DS.Font.xs.weight(.medium))
            }
            .foregroundStyle(DS.text2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(L10n.t("返回插件"))
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 11) {
                IconTile(
                    symbol: descriptor.icon ?? "puzzlepiece.extension",
                    color: DS.accent, size: 38)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(L10n.t(descriptor.name))
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(DS.text)
                        Tag(text: L10n.t(descriptor.origin.title), tone: .neutral)
                        Tag(text: "v\(descriptor.version)", tone: .accent)
                    }
                    Text(L10n.t(descriptor.summary))
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text3)
                    HStack(spacing: 5) {
                        ForEach(descriptor.capabilities, id: \.self) { capability in
                            Tag(text: L10n.t(capability.title), tone: .accent)
                        }
                    }
                }
                Spacer(minLength: 8)
                Toggle(
                    "",
                    isOn: Binding(
                        get: { isEnabled },
                        set: { host.setEnabled($0, id: package.id) })
                )
                .toggleStyle(.switch)
                .controlSize(.small)
                .labelsHidden()
                .tint(DS.accent)
                .accessibilityLabel(L10n.t("启用 \(descriptor.name)"))
            }
            if !isEnabled {
                Text(L10n.t("已停用：运行时不会加载这个插件的侧栏接管或工具。"))
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
            }
            permissionRow
        }
    }

    private var permissionRow: some View {
        HStack(spacing: 6) {
            Text(L10n.t("权限"))
                .font(DS.Font.xs)
                .foregroundStyle(DS.text3)
            ForEach(descriptor.permissions) { permission in
                Tag(
                    text: "\(permission.title) \(permission.mode.title)",
                    tone: tone(for: permission.mode))
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 2)
    }

    private func tone(for mode: PluginPermissionMode) -> TagTone {
        switch mode {
        case .automatic: return .success
        case .ask: return .warning
        case .denied: return .neutral
        }
    }

    // MARK: - Workspaces

    private var workspacesDetail: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 0) {
                detailSectionTitle(L10n.t("工作目录"))
                ForEach(plugins.workspaces) { workspace in
                    HStack(spacing: 8) {
                        Image(systemName: "folder")
                            .font(.system(size: 11))
                            .foregroundStyle(DS.text3)
                            .frame(width: 14)
                        Text(workspace.name)
                            .font(DS.Font.sm)
                            .foregroundStyle(DS.text)
                        Spacer(minLength: 8)
                        Text(NSString(string: workspace.path).abbreviatingWithTildeInPath)
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(DS.text4)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    if workspace.id != plugins.workspaces.last?.id {
                        DSDivider().padding(.leading, 38)
                    }
                }
                if plugins.workspaces.isEmpty {
                    Text(L10n.t("在侧栏「项目」中添加工作目录。"))
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text3)
                        .padding(16)
                }
            }
        }
    }

    // MARK: - Toolbox

    private var toolboxDetail: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Text(verbatim: "\(toolbox.tools.count)")
                    .font(DS.Font.md.monospacedDigit().weight(.semibold))
                    .foregroundStyle(DS.text)
                Text(L10n.t("个工具"))
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                Text(L10n.format("· %d 个自定义", toolbox.customTools.count))
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                Spacer(minLength: 8)
                Button(L10n.t("在对话中创建")) { onOpenChat() }
                    .buttonStyle(.ds(.secondary, size: .small))
                    .disabled(!isEnabled)
                Button(L10n.t("恢复内置")) { confirmingRestore = true }
                    .buttonStyle(.ds(.ghost, size: .small))
                    .disabled(!isEnabled)
                Button {
                    editor = ToolEditorContext(definition: nil, isNew: true)
                } label: {
                    Label(L10n.t("新增工具"), systemImage: "plus")
                }
                .buttonStyle(.ds(.primary, size: .small))
                .disabled(!isEnabled)
            }

            toolSection(
                L10n.t("自定义工具"), tools: toolbox.customTools,
                empty: L10n.t("还没有自定义工具。"))
            toolSection(
                L10n.t("内置工具"),
                tools: toolbox.tools.filter { $0.isBuiltIn && !$0.isMeta },
                empty: nil)
            let meta = toolbox.metaTools
            if !meta.isEmpty {
                toolSection(L10n.t("工具管理"), tools: meta, empty: nil)
            }
        }
    }

    // MARK: - Generic

    private var genericDetail: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 0) {
                detailSectionTitle(L10n.t("插件信息"))
                infoRow(L10n.t("标识"), package.id, mono: true)
                DSDivider().padding(.leading, 16)
                infoRow(L10n.t("版本"), descriptor.version)
                DSDivider().padding(.leading, 16)
                infoRow(L10n.t("来源"), L10n.t(descriptor.origin.title))
                DSDivider().padding(.leading, 16)
                infoRow(
                    L10n.t("位置"),
                    NSString(string: package.directory.path).abbreviatingWithTildeInPath,
                    mono: true)
                if !package.manifest.tools.isEmpty {
                    DSDivider().padding(.leading, 16)
                    infoRow(
                        L10n.t("工具"),
                        L10n.format("%d 个", package.manifest.tools.count))
                }
            }
        }
    }

    private func infoRow(_ title: String, _ value: String, mono: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(title)
                .font(DS.Font.xs)
                .foregroundStyle(DS.text3)
                .frame(width: 64, alignment: .leading)
            Text(value)
                .font(mono ? .system(size: 10, design: .monospaced) : DS.Font.sm)
                .foregroundStyle(DS.text2)
                .textSelection(.enabled)
                .lineLimit(1)
                .truncationMode(.middle)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    // MARK: - Tools

    private func toolSection(
        _ title: String, tools: [ToolboxDefinition], empty: String?
    ) -> some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text(title)
                        .font(DS.Font.sm.weight(.semibold))
                        .foregroundStyle(DS.text)
                    Text(verbatim: "\(tools.count)")
                        .font(DS.Font.xs.monospacedDigit())
                        .foregroundStyle(DS.text3)
                    Spacer(minLength: 8)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                DSDivider()
                if tools.isEmpty {
                    Text(empty ?? "")
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text3)
                        .padding(16)
                } else {
                    ForEach(tools) { tool in
                        ToolboxToolRow(
                            tool: tool,
                            onToggle: {
                                toolbox.setToolEnabled(!tool.enabled, id: tool.id)
                            },
                            onEdit: {
                                editor = ToolEditorContext(definition: tool, isNew: false)
                            },
                            onDuplicate: {
                                var copy = tool
                                copy.id = ""
                                copy.title += " 副本"
                                copy.isBuiltIn = false
                                copy.metaAction = nil
                                copy.enabled = false
                                editor = ToolEditorContext(definition: copy, isNew: true)
                            },
                            onDelete: { pendingDelete = tool })
                        if tool.id != tools.last?.id {
                            DSDivider().padding(.leading, 40)
                        }
                    }
                }
            }
        }
    }

    private func detailSectionTitle(_ text: String) -> some View {
        HStack {
            Text(text)
                .font(DS.Font.sm.weight(.semibold))
                .foregroundStyle(DS.text)
            Spacer(minLength: 8)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
    }
}

private struct ToolboxToolRow: View {
    let tool: ToolboxDefinition
    let onToggle: () -> Void
    let onEdit: () -> Void
    let onDuplicate: () -> Void
    let onDelete: () -> Void

    @State private var hovering = false

    var body: some View {
        HStack(spacing: 9) {
            Button(action: onToggle) {
                Image(systemName: tool.enabled ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 15))
                    .foregroundStyle(tool.enabled ? DS.accent : DS.text4)
                    .frame(width: 18, height: 18)
            }
            .buttonStyle(.plain)
            .help(tool.enabled ? L10n.t("停用") : L10n.t("启用"))

            Image(systemName: symbol)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(DS.text3)
                .frame(width: 15)

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Text(tool.title)
                        .font(DS.Font.sm.weight(.medium))
                        .foregroundStyle(DS.text)
                        .lineLimit(1)
                    if tool.isBuiltIn {
                        Tag(text: L10n.t("内置"), tone: .neutral)
                    } else if !tool.isMeta {
                        Tag(text: L10n.t("自定义"), tone: .accent)
                    }
                    if tool.isMeta {
                        Tag(text: L10n.t("工具管理"), tone: .accent)
                    }
                }
                Text(tool.summary)
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                    .lineLimit(1)
            }

            Spacer(minLength: 8)

            Menu {
                Button(L10n.t("编辑")) { onEdit() }
                Button(L10n.t("复制")) { onDuplicate() }
                Divider()
                Button(L10n.t("删除"), role: .destructive) { onDelete() }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(DS.text3)
                    .frame(width: 22, height: 22)
                    .contentShape(Rectangle())
            }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 7)
        .background(hovering ? DS.hover : Color.clear)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .contextMenu {
            Button(L10n.t("编辑")) { onEdit() }
            Button(L10n.t("复制")) { onDuplicate() }
            Divider()
            Button(L10n.t("删除"), role: .destructive) { onDelete() }
        }
    }

    private var symbol: String {
        if tool.isMeta { return "wrench.and.screwdriver" }
        switch tool.steps.first?.operation {
        case "fs.list": return "folder"
        case "fs.read": return "doc.text"
        case "fs.search": return "magnifyingglass"
        case "fs.write": return "pencil"
        case "fs.copy": return "doc.on.doc"
        case "fs.move": return "arrow.right"
        case "fs.mkdir": return "folder.badge.plus"
        case "fs.delete": return "trash"
        default: return "wrench.and.screwdriver"
        }
    }
}

struct ToolEditorContext: Identifiable {
    let id = UUID()
    let definition: ToolboxDefinition?
    let isNew: Bool
}
