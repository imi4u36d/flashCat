// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 连续只读调用的聚合行：ZCode 的 Explore。
///
/// 收起时只占一行「查阅 N 项」，展开后仍是逐条工具行；同一组里的运行 / 失败
/// 状态提到组头上，避免一长串 `fs.read` 把工作历史撑满。
struct ConversationToolBatchRow: View, Equatable {
    let batch: ConversationToolBatch
    let turnRunning: Bool
    let isOpen: Bool
    let onToggle: () -> Void
    let openTools: Set<String>
    let onToolToggle: (String) -> Void

    @State private var hovering = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    nonisolated static func == (lhs: ConversationToolBatchRow, rhs: ConversationToolBatchRow) -> Bool {
        lhs.batch == rhs.batch
            && lhs.turnRunning == rhs.turnRunning
            && lhs.isOpen == rhs.isOpen
            && lhs.openTools == rhs.openTools
    }

    private var running: Bool {
        batch.calls.contains(where: \.running)
    }

    private var failed: Bool {
        batch.calls.contains { ConversationToolName.failed($0.result) }
    }

    private var denied: Bool {
        batch.calls.contains { ConversationToolName.denied($0.result) }
    }

    private var unfinished: Bool {
        !running && batch.calls.contains { $0.result == nil }
    }

    private var statusText: String? {
        if running { return L10n.t("执行中") }
        if denied { return L10n.t("已拒绝") }
        if failed { return L10n.t("失败") }
        if unfinished { return L10n.t("未完成") }
        return nil
    }

    private var summary: String {
        L10n.format("%lld 项", Int64(batch.calls.count))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header

            if isOpen {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(batch.calls) { call in
                        ConversationToolCallRow(
                            step: call,
                            turnRunning: turnRunning,
                            isOpen: openTools.contains(call.id),
                            onToggle: { onToolToggle(call.id) }
                        )
                        .equatable()
                    }
                }
                .padding(.leading, 14)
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
                Image(systemName: "binoculars")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(DS.text3)
                    .frame(width: 14)

                Text(L10n.t("查阅"))
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(hovering ? DS.text : DS.text2)
                    .lineLimit(1)

                Text(summary)
                    .font(DS.Font.number(11.5))
                    .foregroundStyle(DS.text3)
                    .lineLimit(1)

                if let statusText {
                    if failed {
                        Circle()
                            .fill(DS.err)
                            .frame(width: 5, height: 5)
                    }
                    Text(statusText)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(running ? DS.accent : (failed ? DS.err : DS.text3))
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
        .help(toolTip)
        .accessibilityLabel("\(L10n.t("查阅")) \(summary)")
        .accessibilityValue(isOpen ? L10n.t("已展开") : L10n.t("已收起"))
    }

    private var toolTip: String {
        let names = batch.calls.compactMap { call -> String? in
            guard let object = call.call.object else { return nil }
            for key in ["path", "query", "pattern"] {
                if let value = object[key] as? String, !value.isEmpty { return value }
            }
            return nil
        }
        return names.isEmpty ? summary : names.joined(separator: "\n")
    }
}
