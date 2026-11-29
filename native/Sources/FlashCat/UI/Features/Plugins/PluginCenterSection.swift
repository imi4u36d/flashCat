// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import FlashCatKit
import SwiftUI

/// 设置 → 插件。列表完全来自启动扫描：装一个新目录就多一张卡，
/// 删掉目录就少一张，不在这里写死任何插件 id。
struct PluginCenterSection: View {
    @ObservedObject var host: PluginHost
    @ObservedObject var plugins: WorkspaceCoordinator
    @ObservedObject var toolbox: ToolboxStore
    let onOpen: (String) -> Void

    var body: some View {
        VStack(spacing: 12) {
            if host.packages.isEmpty {
                emptyCard
            } else {
                ForEach(host.packages) { package in
                    pluginCard(package)
                }
            }
            directoryCard
            if !host.issues.isEmpty {
                issuesCard
            }
        }
    }

    // MARK: - Cards

    private func pluginCard(_ package: PluginPackage) -> some View {
        let descriptor = package.descriptor
        return SettingsCard {
            HStack(alignment: .top, spacing: 12) {
                IconTile(
                    symbol: descriptor.icon ?? "puzzlepiece.extension",
                    color: DS.accent, size: 34)
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        Text(L10n.t(descriptor.name))
                            .font(DS.Font.md.weight(.semibold))
                            .foregroundStyle(DS.text)
                        Tag(
                            text: L10n.t(descriptor.origin.title),
                            tone: .neutral)
                        Tag(text: "v\(descriptor.version)", tone: .accent)
                    }
                    Text(L10n.t(descriptor.summary))
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text3)
                        .lineLimit(2)
                    HStack(spacing: 5) {
                        ForEach(descriptor.capabilities, id: \.self) { capability in
                            Tag(text: L10n.t(capability.title), tone: .accent)
                        }
                    }
                    Text(stats(for: package))
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text3)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 7) {
                    Toggle(
                        "",
                        isOn: Binding(
                            get: { host.isEnabled(package.id) },
                            set: { host.setEnabled($0, id: package.id) })
                    )
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .labelsHidden()
                    .tint(DS.accent)
                    .accessibilityLabel(L10n.t("启用 \(descriptor.name)"))
                    Button(L10n.t("详情")) {
                        onOpen(package.id)
                    }
                    .buttonStyle(.ds(.secondary, size: .small))
                }
            }
            .padding(16)
        }
    }

    private var emptyCard: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.t("没有找到插件"))
                    .font(DS.Font.md.weight(.semibold))
                    .foregroundStyle(DS.text)
                Text(L10n.t("把插件目录放到下面这个路径，App 下次启动会自动加载。"))
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                Text(abbreviated(host.userPluginsDirectory))
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(DS.text4)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            .padding(16)
        }
    }

    private var directoryCard: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "folder")
                        .font(.system(size: 12))
                        .foregroundStyle(DS.text3)
                    Text(L10n.t("插件目录"))
                        .font(DS.Font.sm.weight(.semibold))
                        .foregroundStyle(DS.text)
                    Spacer(minLength: 8)
                    Button(L10n.t("打开目录")) {
                        NSWorkspace.shared.open(host.userPluginsDirectory)
                    }
                    .buttonStyle(.ds(.secondary, size: .small))
                    Button(L10n.t("重新扫描")) {
                        host.reload()
                    }
                    .buttonStyle(.ds(.ghost, size: .small))
                }
                Text(abbreviated(host.userPluginsDirectory))
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(DS.text4)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let bundled = host.bundledPluginsDirectory {
                    HStack(spacing: 5) {
                        Text(L10n.t("随 App 分发"))
                            .font(DS.Font.xs)
                            .foregroundStyle(DS.text3)
                        Text(abbreviated(bundled))
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(DS.text4)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
                Text(
                    host.lastScanDate.map {
                        L10n.format(
                            "上次扫描 %@ · %d 个插件",
                            $0.formatted(date: .omitted, time: .shortened),
                            host.packages.count)
                    } ?? L10n.t("尚未扫描")
                )
                .font(DS.Font.xs)
                .foregroundStyle(DS.text4)
            }
            .padding(16)
        }
    }

    private var issuesCard: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text(L10n.t("加载问题"))
                        .font(DS.Font.sm.weight(.semibold))
                        .foregroundStyle(DS.text)
                    Text(verbatim: "\(host.issues.count)")
                        .font(DS.Font.xs.monospacedDigit())
                        .foregroundStyle(DS.text3)
                    Spacer(minLength: 8)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                DSDivider()
                ForEach(host.issues) { issue in
                    HStack(alignment: .top, spacing: 8) {
                        Image(
                            systemName: issue.severity == .error
                                ? "exclamationmark.triangle.fill"
                                : "info.circle"
                        )
                        .font(.system(size: 11))
                        .foregroundStyle(issue.severity == .error ? DS.dangerText : DS.text3)
                        .frame(width: 14)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(issue.directory.lastPathComponent)
                                .font(DS.Font.xs.weight(.medium))
                                .foregroundStyle(DS.text2)
                            Text(issue.message)
                                .font(DS.Font.xs)
                                .foregroundStyle(DS.text3)
                        }
                        Spacer(minLength: 8)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 7)
                    if issue.id != host.issues.last?.id {
                        DSDivider().padding(.leading, 38)
                    }
                }
            }
        }
    }

    // MARK: - Helpers

    private func stats(for package: PluginPackage) -> String {
        guard host.isEnabled(package.id) else { return L10n.t("已停用") }
        if package.manifest.capabilities.contains(.agentTools) {
            return L10n.format(
                "%d / %d 个工具启用", toolbox.enabledTools.count, toolbox.tools.count)
        }
        if package.manifest.capabilities.contains(.sidebar) {
            return L10n.format("%d 个工作目录", plugins.workspaces.count)
        }
        return abbreviated(package.directory)
    }

    private func abbreviated(_ url: URL) -> String {
        NSString(string: url.path).abbreviatingWithTildeInPath
    }
}
