// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import FlashCatKit
import SwiftUI

/// Agent 写盘前的审批。diff / 摘要来自工具执行器，按钮只把决定交回
/// `ChatSessionStore`，真正的写入仍在 ChatRunner 的后台任务里完成。
struct ToolApprovalSheet: View {
    let request: ToolApprovalRequest
    let onDecision: (Bool) -> Void

    private var isDelete: Bool { request.kind == .fileDelete }
    private var isToolbox: Bool { request.kind == .toolbox }

    private var symbol: String {
        if isToolbox { return "wrench.and.screwdriver" }
        return isDelete ? "trash" : "pencil"
    }

    private var accent: Color {
        if isToolbox { return DS.accent }
        return isDelete ? DS.err : DS.warn
    }

    private var title: String {
        if let title = request.title { return title }
        if isToolbox { return L10n.t("工具箱改动") }
        return L10n.t(isDelete ? "Agent 请求删除文件" : "Agent 请求写入文件")
    }

    private var tag: (text: String, tone: TagTone) {
        if isToolbox { return ("工具箱", .accent) }
        return isDelete ? ("删除", .danger) : ("写盘", .warning)
    }

    private var note: String {
        if let note = request.note { return note }
        if isToolbox { return L10n.t("只修改工具箱；拒绝不会改动任何数据。") }
        if isDelete { return L10n.t("拒绝不会改动磁盘。") }
        return L10n.t("只写入这一个文件；拒绝不会改动磁盘。")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 11) {
                IconTile(symbol: symbol, color: accent, size: 34)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 7) {
                        Text(title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(DS.text)
                        Tag(text: L10n.t(tag.text), tone: tag.tone)
                    }
                    Text(request.path)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(DS.text3)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text(request.summary)
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text2)
                }
                Spacer(minLength: 8)
            }

            ScrollView {
                Text(request.preview)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(DS.text2)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
            }
            .frame(maxHeight: 260)
            .background(DS.bg, in: DS.rect(DS.Radius.md))
            .overlay(DS.rect(DS.Radius.md).strokeBorder(DS.line, lineWidth: 1))

            HStack(spacing: 8) {
                Text(note)
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                Spacer(minLength: 8)
                if isDelete {
                    // 删除不可逆：Enter 默认拒绝，必须明确点红色「删除」。
                    Button(L10n.t("拒绝")) { onDecision(false) }
                        .buttonStyle(.ds(.secondary, size: .regular))
                        .keyboardShortcut(.defaultAction)
                    Button(L10n.t(request.confirmTitle ?? "删除")) { onDecision(true) }
                        .buttonStyle(.ds(.danger, size: .regular))
                } else {
                    Button(L10n.t("拒绝")) { onDecision(false) }
                        .buttonStyle(.ds(.secondary, size: .regular))
                    Button(L10n.t(request.confirmTitle ?? "允许本次")) { onDecision(true) }
                        .buttonStyle(.ds(.primary, size: .regular))
                        .keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(20)
        .frame(minWidth: 540, idealWidth: 600, maxWidth: 660)
        .interactiveDismissDisabled()
        .onExitCommand { onDecision(false) }
    }
}
