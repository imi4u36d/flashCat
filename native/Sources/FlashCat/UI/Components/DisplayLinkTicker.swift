// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import QuartzCore
import SwiftUI

/// 与屏幕刷新同步的逐帧回调。
///
/// 吐字以前用 `Task.sleep(33ms)`，上限就是 30fps，120Hz 屏上也只动 30 次/秒。
/// 这里挂一条视图自己的 `CADisplayLink`：回调与显示器刷新（ProMotion 上
/// 120Hz）对齐，窗口不可见 / 离开屏幕时自动停。只在真正需要追字时插入，
/// 追上目标后 `isRunning` 变 false，链路暂停，不空转。
struct DisplayLinkTicker: NSViewRepresentable {
    var isRunning: Bool
    let onTick: () -> Void

    func makeNSView(context: Context) -> TickerView {
        let view = TickerView()
        view.onTick = onTick
        view.isRunning = isRunning
        return view
    }

    func updateNSView(_ view: TickerView, context: Context) {
        view.onTick = onTick
        view.isRunning = isRunning
    }

    static func dismantleNSView(_ view: TickerView, coordinator: ()) {
        view.stop()
    }

    final class TickerView: NSView {
        var onTick: (() -> Void)?
        var isRunning = false {
            didSet { sync() }
        }

        private var link: CADisplayLink?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if window == nil {
                stop()
            } else {
                sync()
            }
        }

        private func sync() {
            guard window != nil, isRunning else {
                link?.isPaused = true
                return
            }
            let link = link ?? makeLink()
            self.link = link
            link.isPaused = false
        }

        private func makeLink() -> CADisplayLink {
            let link = displayLink(target: self, selector: #selector(step(_:)))
            // 上限交给系统夹到当前屏幕：内置 ProMotion 120Hz，外接 60Hz 屏
            // 自动退回 60。
            link.preferredFrameRateRange = CAFrameRateRange(
                minimum: 30, maximum: 120, preferred: 120)
            link.add(to: .main, forMode: .common)
            return link
        }

        @objc private func step(_ link: CADisplayLink) {
            MainActor.assumeIsolated { onTick?() }
        }

        func stop() {
            link?.isPaused = true
            link?.invalidate()
            link = nil
        }
    }
}
