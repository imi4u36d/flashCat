// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 一条工具调用：收起时只有一行摘要，展开后是参数与结果。
///
/// 技能调用单独走一张卡（技能名 + 原文输出），其余 `fs.*` / `tool.*` /
/// `custom.*` 用紧凑的等宽结果块。
struct ConversationToolCallRow: View, Equatable {
    let step: ConversationToolStep
    let turnRunning: Bool
    let isOpen: Bool
    let onToggle: () -> Void

    @State private var hovering = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    nonisolated static func == (lhs: ConversationToolCallRow, rhs: ConversationToolCallRow) -> Bool {
        lhs.step == rhs.step
            && lhs.turnRunning == rhs.turnRunning
            && lhs.isOpen == rhs.isOpen
    }

    private var isSkill: Bool { ConversationToolName.isSkill(step.call.name) }
    private var detail: String { toolDetail(step.call) }
    private var failed: Bool { ConversationToolName.failed(step.result) }
    private var denied: Bool { ConversationToolName.denied(step.result) }

    private var statusText: String? {
        if step.running { return L10n.t("执行中") }
        if step.result == nil { return L10n.t("未完成") }
        if denied { return L10n.t("已拒绝") }
        if failed { return L10n.t("失败") }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header

            if isOpen {
                content
                    .padding(.top, 8)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : Motion.settle, value: isOpen)
    }

    private var header: some View {
        Button {
            withAnimation(reduceMotion ? nil : Motion.settle) { onToggle() }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: toolSymbol(step.call.name))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(
                        denied ? DS.text3 : (isWriteTool(step.call.name) ? DS.warn : DS.text3)
                    )
                    .frame(width: 14)

                Text(toolKind(step.call.name))
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(hovering ? DS.text : DS.text2)
                    .lineLimit(1)

                if !detail.isEmpty {
                    Text(detail)
                        .font(DS.Font.mono(11.5))
                        .foregroundStyle(DS.text3)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                if let statusText {
                    if failed {
                        Circle()
                            .fill(DS.err)
                            .frame(width: 5, height: 5)
                    }
                    Text(statusText)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(step.running ? DS.accent : (failed ? DS.err : DS.text3))
                        .lineLimit(1)
                }

                Spacer(minLength: 8)

                Image(systemName: "chevron.right")
                    .font(.system(size: 8.5, weight: .bold))
                    .foregroundStyle(DS.text3)
                    .rotationEffect(.degrees(isOpen ? 90 : 0))
                    .opacity(isOpen || hovering ? 1 : 0)
                    .frame(width: 10)
            }
            .frame(height: 22)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plainHit)
        .onHover { value in
            withAnimation(reduceMotion ? nil : Motion.quick) { hovering = value }
        }
        .help(step.result?.content ?? step.call.arguments)
        .accessibilityLabel("\(toolKind(step.call.name)) \(detail)")
        .accessibilityValue(isOpen ? L10n.t("已展开") : L10n.t("已收起"))
    }

    @ViewBuilder
    private var content: some View {
        if isSkill {
            skillCard
        } else {
            genericContent
        }
    }

    private var skillCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(L10n.t("技能"))
                    .font(.system(size: 12))
                    .foregroundStyle(DS.text3)
                Text(skillName)
                    .font(DS.Font.mono(12, weight: .medium))
                    .foregroundStyle(DS.text)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(DS.rect(6).fill(DS.bg))
            }

            if let arguments = skillArguments {
                HStack(alignment: .top, spacing: 8) {
                    Text(L10n.t("参数"))
                        .font(.system(size: 11.5))
                        .foregroundStyle(DS.text3)
                    Text(arguments)
                        .font(DS.Font.mono(11.5))
                        .foregroundStyle(DS.text3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            ScrollView(.vertical) {
                Text(step.result?.content ?? L10n.t("没有输出。"))
                    .font(DS.Font.mono(11.5))
                    .foregroundStyle(DS.text3)
                    .textSelectable(true)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollIndicators(.never)
            .frame(maxHeight: 140)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(DS.rect(12).fill(DS.surface))
        .overlay(DS.rect(12).strokeBorder(DS.line, lineWidth: 1))
    }

    private var genericContent: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let arguments = prettyArguments {
                VStack(alignment: .leading, spacing: 4) {
                    Text(L10n.t("参数"))
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(DS.text4)
                    Text(arguments)
                        .font(DS.Font.mono(11))
                        .foregroundStyle(DS.text3)
                        .textSelectable(true)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            if let result = step.result?.content, !result.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(failed ? L10n.t("错误") : L10n.t("结果"))
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(failed ? DS.err : DS.text4)
                    ScrollView(.vertical) {
                        Text(result)
                            .font(DS.Font.mono(11))
                            .foregroundStyle(failed ? DS.err : DS.text3)
                            .textSelectable(true)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .scrollIndicators(.never)
                    .frame(maxHeight: 220)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(DS.rect(8).fill(DS.bg))
    }

    // MARK: Parsing

    private var skillName: String {
        if let object = step.call.object {
            if let name = object["name"] as? String, !name.isEmpty { return name }
            if let skill = object["skill"] as? String, !skill.isEmpty { return skill }
        }
        return step.call.name.lowercased() == "skill" ? L10n.t("未知技能") : step.call.name
    }

    private var skillArguments: String? {
        guard let object = step.call.object else { return nil }
        let remaining = object.filter { key, _ in key != "name" && key != "skill" }
        guard !remaining.isEmpty,
            let data = try? JSONSerialization.data(
                withJSONObject: remaining, options: [.sortedKeys]),
            let text = String(data: data, encoding: .utf8),
            text != "{}"
        else { return nil }
        return text
    }

    private var prettyArguments: String? {
        guard let object = step.call.object,
            let data = try? JSONSerialization.data(
                withJSONObject: object, options: [.prettyPrinted, .sortedKeys]),
            let text = String(data: data, encoding: .utf8),
            text != "{}"
        else {
            return step.call.arguments.isEmpty ? nil : step.call.arguments
        }
        return text
    }

    private func toolDetail(_ call: ChatToolCall) -> String {
        guard let object = call.object else { return "" }
        for key in ["path", "source", "query", "pattern", "name", "title"] {
            if let value = object[key] as? String, !value.isEmpty, value != ".", value != "./" {
                return key == "query" || key == "pattern" ? "「\(value)」" : value
            }
        }
        return ""
    }

    private func isWriteTool(_ name: String) -> Bool {
        name == "fs.write" || name == "fs.copy" || name == "fs.move" || name == "fs.mkdir"
            || name == "fs.delete" || name == "tool.create" || name == "tool.update"
            || name == "tool.delete"
    }

    private func toolKind(_ name: String) -> String {
        switch name {
        case "fs.list": return L10n.t("列表")
        case "fs.read": return L10n.t("读取")
        case "fs.search": return L10n.t("搜索")
        case "fs.write": return L10n.t("写入")
        case "fs.copy": return L10n.t("复制")
        case "fs.move": return L10n.t("移动")
        case "fs.mkdir": return L10n.t("新建目录")
        case "fs.delete": return L10n.t("删除")
        case "fs.stat": return L10n.t("信息")
        case "tool.list": return L10n.t("工具列表")
        case "tool.get": return L10n.t("工具详情")
        case "tool.create": return L10n.t("新建工具")
        case "tool.update": return L10n.t("更新工具")
        case "tool.delete": return L10n.t("删除工具")
        case "tool.test": return L10n.t("测试工具")
        default:
            if ConversationToolName.isSkill(name) { return L10n.t("技能") }
            if name.hasPrefix("custom.") { return L10n.t("工具") }
            return name
        }
    }

    private func toolSymbol(_ name: String) -> String {
        switch name {
        case "fs.list": return "folder"
        case "fs.read": return "doc.text"
        case "fs.search": return "magnifyingglass"
        case "fs.write": return "pencil"
        case "fs.copy": return "doc.on.doc"
        case "fs.move": return "arrow.right"
        case "fs.mkdir": return "folder.badge.plus"
        case "fs.delete": return "trash"
        case "fs.stat": return "info.circle"
        case "tool.list", "tool.get", "tool.test": return "list.bullet"
        case "tool.create": return "plus.square"
        case "tool.update": return "pencil"
        case "tool.delete": return "trash"
        default:
            return ConversationToolName.isSkill(name) ? "sparkles" : "wrench.and.screwdriver"
        }
    }
}
