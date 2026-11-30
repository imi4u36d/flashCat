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
    let onTick: (TimeInterval) -> Void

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
        var onTick: ((TimeInterval) -> Void)?
        var isRunning = false {
            didSet {
                if oldValue != isRunning { sync() }
            }
        }

        private var link: CADisplayLink?
        private var lastTimestamp: CFTimeInterval?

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
                lastTimestamp = nil
                return
            }
            let link = link ?? makeLink()
            self.link = link
            if link.isPaused {
                lastTimestamp = nil
                link.isPaused = false
            }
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
            MainActor.assumeIsolated {
                let dt: TimeInterval
                if let previous = lastTimestamp {
                    dt = max(1.0 / 240.0, min(0.05, link.timestamp - previous))
                } else {
                    let nominal = link.targetTimestamp - link.timestamp
                    dt = nominal > 0 ? max(1.0 / 240.0, min(0.05, nominal)) : (1.0 / 60.0)
                }
                lastTimestamp = link.timestamp
                onTick?(dt)
            }
        }

        func stop() {
            link?.isPaused = true
            link?.invalidate()
            link = nil
            lastTimestamp = nil
        }
    }
}

/// 吐字节奏累加器：把指数追字与最低恒定吐字率合并到一个小数预算里。
///
/// 120Hz 下直接 `max(1, ...)` 会把最低消化速度抬到 120 字/秒，低于这个速度的
/// 模型每来一批字就立刻抽干并停住；小数累加后，慢流会按固定间隔均匀吐出，
/// 没攒够 1 个字符的帧返回 0，零视图重绘。
struct StreamingTextPacer: Equatable {
    static let timeConstant: TimeInterval = 0.085
    static let minCharsPerSecond: Double = 28.0

    private(set) var carry: Double = 0

    mutating func reset() {
        carry = 0
    }

    mutating func advance(dt: TimeInterval, behind: Int) -> Int {
        guard behind > 0 else {
            carry = 0
            return 0
        }
        let clamped = max(1.0 / 240.0, min(0.05, dt))
        let chase = Double(behind) * (1 - exp(-clamped / Self.timeConstant))
        let floorRate = Self.minCharsPerSecond * clamped
        carry += max(chase, floorRate)
        let whole = Int(carry)
        guard whole > 0 else { return 0 }
        let step = min(behind, whole)
        if step >= behind {
            carry = 0
        } else {
            carry -= Double(step)
        }
        return step
    }
}
