// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

/// 运行中的底部反馈：Orbit 图标 + 扫光「工作中」+ 连续计时。
///
/// 顶部不再重复状态；只有这一行跟着这一轮走，结束后整行消失。
struct ConversationWorkingIndicator: View {
    let startedAt: Date
    /// 快速回答不闪一下「工作中」；测试和截图可以传 `.zero` 立即显示。
    var delay: Duration = .milliseconds(350)

    @State private var visible: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(startedAt: Date, delay: Duration = .milliseconds(350)) {
        self.startedAt = startedAt
        self.delay = delay
        _visible = State(initialValue: delay == .zero)
    }

    var body: some View {
        Group {
            if visible {
                TimelineView(.periodic(from: startedAt, by: 1)) { context in
                    let seconds = max(0, context.date.timeIntervalSince(startedAt))
                    HStack(spacing: 8) {
                        OrbitGlyph(size: 14, active: !reduceMotion)
                        ShimmerLabel(text: L10n.t("工作中"), active: !reduceMotion)
                        Text(ConversationDuration.label(seconds))
                            .font(DS.Font.number(10.5, weight: .medium))
                            .foregroundStyle(DS.text3)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(
                        L10n.format("工作中 %@", ConversationDuration.label(seconds)))
                }
                .transition(.opacity)
            }
        }
        .task {
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            withAnimation(reduceMotion ? nil : Motion.quick) { visible = true }
        }
    }
}

/// 一圈会呼吸的圆点。ZCode 原版是 105 个点做球面形变；这里保留同样的
/// 「在轨运行」语义，但用 9 个点把每帧成本压到可以忽略。
struct OrbitGlyph: View {
    var size: CGFloat = 14
    var active: Bool = true

    var body: some View {
        if active {
            // 跟随屏幕刷新：ProMotion 上 120Hz。9 个点的 Canvas 很便宜。
            TimelineView(.animation) { context in
                Canvas { canvas, canvasSize in
                    draw(in: &canvas, size: canvasSize, time: context.date.timeIntervalSinceReferenceDate)
                }
            }
            .frame(width: size, height: size)
        } else {
            ZStack {
                Circle().strokeBorder(DS.text3.opacity(0.55), lineWidth: 1)
                Circle().fill(DS.text3).frame(width: 3, height: 3)
            }
            .frame(width: size, height: size)
        }
    }

    private func draw(in canvas: inout GraphicsContext, size: CGSize, time: TimeInterval) {
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        let radius = min(size.width, size.height) / 2 - 1.5
        let phase = time.truncatingRemainder(dividingBy: 2.4) / 2.4
        let count = 9

        for index in 0..<count {
            let angle = Double(index) / Double(count) * Double.pi * 2 + phase * Double.pi * 2
            let point = CGPoint(
                x: center.x + cos(angle) * radius,
                y: center.y + sin(angle) * radius)
            // 沿轨道跑的一颗亮点头，其余点按距离衰减。
            let head = (phase + 0.5).truncatingRemainder(dividingBy: 1)
            let normalized = Double(index) / Double(count)
            var distance = abs(normalized - head)
            distance = min(distance, 1 - distance)
            let alpha = max(0.12, 1 - distance * 3.2)
            let dotRadius = 0.65 + (1 - distance) * 0.65
            canvas.fill(
                Path(
                    ellipseIn: CGRect(
                        x: point.x - dotRadius,
                        y: point.y - dotRadius,
                        width: dotRadius * 2,
                        height: dotRadius * 2)),
                with: .color(DS.text3.opacity(alpha)))
        }
    }
}
