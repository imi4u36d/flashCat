// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import QuartzCore
import SwiftUI

/// 工具栏状态点的呼吸光晕，用 `CABasicAnimation` 而不是 `TimelineView`。
///
/// 计时器版每帧都会让 SwiftUI 重新求值，进而触发 `NSToolbarItemViewer`
/// 布局；实测空闲时就能吃掉 10% 以上主线程。图层动画跑在 Core Animation
/// 的渲染服务器上，主线程只在创建/换主题时改一次颜色，显示器照样按 120Hz
/// 插值。
struct BreathingDotLayer: NSViewRepresentable {
    var active: Bool = true

    func makeNSView(context: Context) -> DotView {
        let view = DotView()
        view.apply(active: active)
        return view
    }

    func updateNSView(_ view: DotView, context: Context) {
        view.apply(active: active)
    }

    final class DotView: NSView {
        private let halo = CALayer()
        private let core = CALayer()

        override init(frame frameRect: NSRect) {
            super.init(frame: frameRect)
            wantsLayer = true
            halo.cornerRadius = 7.5
            core.cornerRadius = 4
            layer?.addSublayer(halo)
            layer?.addSublayer(core)
            setAccessibilityElement(false)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) {
            nil
        }

        override func layout() {
            super.layout()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            halo.frame = CGRect(
                x: (bounds.width - 15) / 2, y: (bounds.height - 15) / 2,
                width: 15, height: 15)
            core.frame = CGRect(
                x: (bounds.width - 8) / 2, y: (bounds.height - 8) / 2,
                width: 8, height: 8)
            CATransaction.commit()
        }

        func apply(active: Bool) {
            let ok = NSColor(DS.ok)
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            halo.backgroundColor = ok.withAlphaComponent(0.22).cgColor
            core.backgroundColor = ok.cgColor
            CATransaction.commit()

            halo.removeAnimation(forKey: "breath")
            let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
            guard active, !reduceMotion else {
                halo.transform = CATransform3DMakeScale(0.85, 0.85, 1)
                halo.opacity = 1
                return
            }
            let scale = CABasicAnimation(keyPath: "transform.scale")
            scale.fromValue = 0.85
            scale.toValue = 1.40
            let opacity = CABasicAnimation(keyPath: "opacity")
            opacity.fromValue = 1.0
            opacity.toValue = 0.4
            let group = CAAnimationGroup()
            group.animations = [scale, opacity]
            // 2.4s 放大 + 2.4s 收回，和原来的 TimelineView 呼吸周期一致。
            group.duration = 2.4
            group.autoreverses = true
            group.repeatCount = .greatestFiniteMagnitude
            group.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            halo.add(group, forKey: "breath")
        }
    }
}
