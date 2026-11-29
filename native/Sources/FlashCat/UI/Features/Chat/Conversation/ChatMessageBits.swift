// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import SwiftUI

/// 回复操作行里的小按钮：无边框，悬停浮出底色。
struct MessageActionButton: View {
    let systemName: String
    let help: String
    var tint: Color = DS.text2
    let action: () -> Void

    @State private var hovering = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 11))
                .contentTransition(.symbolEffect(.replace))
                .foregroundStyle(tint)
                .frame(width: 24, height: 24)
                .background(DS.rect(6).fill(hovering ? DS.hover : .clear))
                .contentShape(DS.rect(6))
        }
        .buttonStyle(.plainHit)
        .onHover { value in
            if reduceMotion {
                hovering = value
            } else {
                withAnimation(DS.Motion.snappy) { hovering = value }
            }
        }
        .help(help)
        .accessibilityLabel(help)
    }
}
