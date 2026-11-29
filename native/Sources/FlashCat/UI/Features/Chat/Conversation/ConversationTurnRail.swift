// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 对话左侧的轮次导航条。ZCode 用一列会「起峰」的小横条表示每一问，
/// 点一下跳到那一轮；条数太多时在自己的 420pt 高度里滚动。
struct ConversationTurnRail: View {
    let turns: [ConversationTurn]
    let activeID: String?
    let onSelect: (String) -> Void

    @State private var hoveredID: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 1) {
                ForEach(Array(turns.enumerated()), id: \.element.id) { index, turn in
                    marker(turn, index: index)
                }
            }
            .padding(.vertical, 4)
        }
        .scrollIndicators(.never)
        .frame(width: 28)
        .frame(height: railHeight)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(L10n.t("对话轮次"))
    }

    private var railHeight: CGFloat {
        min(420, CGFloat(turns.count) * 25 + 8)
    }

    private func marker(_ turn: ConversationTurn, index: Int) -> some View {
        let active = turn.id == activeID
        let hovered = turn.id == hoveredID
        let proximity = proximityToHover(index: index)
        let width: CGFloat = active ? 18 : 11 + proximity * 5

        return Button {
            onSelect(turn.id)
        } label: {
            RoundedRectangle(cornerRadius: 1.25, style: .continuous)
                .fill(active ? DS.accent : (hovered ? DS.text2 : DS.text4.opacity(0.85)))
                .frame(width: width, height: active ? 3 : 2.5)
                // 24×24 的命中区；条本身仍然只有 2–3pt 厚。
                .frame(width: 24, height: 24, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plainHit)
        .onHover { value in
            withAnimation(reduceMotion ? nil : Motion.quick) {
                hoveredID = value ? turn.id : nil
            }
        }
        .help(preview(turn, index: index))
        .accessibilityLabel(L10n.format("跳转到第 %lld 条问题", Int64(index + 1)))
        .accessibilityValue(preview(turn, index: index))
    }

    private func proximityToHover(index: Int) -> CGFloat {
        guard let hoveredID,
            let hoveredIndex = turns.firstIndex(where: { $0.id == hoveredID })
        else { return 0 }
        let distance = abs(index - hoveredIndex)
        return max(0, 1 - CGFloat(distance) / 4)
    }

    private func preview(_ turn: ConversationTurn, index: Int) -> String {
        let text =
            turn.user?.content.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? turn.finalContent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return L10n.format("第 %lld 条问题", Int64(index + 1)) }
        let firstLine = text.split(separator: "\n", omittingEmptySubsequences: true).first
        let line = (firstLine.map(String.init) ?? text).trimmingCharacters(
            in: .whitespacesAndNewlines)
        return line.count > 80 ? String(line.prefix(80)) + "…" : line
    }
}
