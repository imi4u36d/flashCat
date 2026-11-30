// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import SwiftUI

extension ChatThinkingChoice {
    static let maxLevelIndex: Int = 4

    var levelIndex: Int {
        switch self {
        case .off: return 0
        case .low: return 1
        case .medium: return 2
        case .high: return 3
        case .xhigh: return 4
        }
    }

    static func from(levelIndex: Int) -> ChatThinkingChoice {
        switch max(0, min(maxLevelIndex, levelIndex)) {
        case 0: return .off
        case 1: return .low
        case 2: return .medium
        case 3: return .high
        default: return .xhigh
        }
    }

    static func current(mode: ThinkingMode, effort: ReasoningEffort) -> ChatThinkingChoice {
        switch mode {
        case .off: return .off
        case .automatic, .on: return ChatThinkingChoice(effort: effort)
        }
    }
}

struct RGBColor: Equatable, Sendable {
    let r: Double
    let g: Double
    let b: Double

    init(_ r: Double, _ g: Double, _ b: Double) {
        self.r = r
        self.g = g
        self.b = b
    }

    init(hex: UInt32) {
        self.r = Double((hex >> 16) & 0xFF)
        self.g = Double((hex >> 8) & 0xFF)
        self.b = Double(hex & 0xFF)
    }

    static func lerp(_ a: RGBColor, _ b: RGBColor, _ t: Double) -> RGBColor {
        let clamped = ThinkingSkyPalette.clamp(t, 0, 1)
        return RGBColor(
            a.r + (b.r - a.r) * clamped,
            a.g + (b.g - a.g) * clamped,
            a.b + (b.b - a.b) * clamped
        )
    }

    func cgColor(alpha: Double = 1) -> CGColor {
        CGColor(
            srgbRed: CGFloat(ThinkingSkyPalette.clamp(r / 255.0, 0, 1)),
            green: CGFloat(ThinkingSkyPalette.clamp(g / 255.0, 0, 1)),
            blue: CGFloat(ThinkingSkyPalette.clamp(b / 255.0, 0, 1)),
            alpha: CGFloat(ThinkingSkyPalette.clamp(alpha, 0, 1))
        )
    }

    func swiftUIColor(alpha: Double = 1) -> Color {
        Color(
            .sRGB,
            red: ThinkingSkyPalette.clamp(r / 255.0, 0, 1),
            green: ThinkingSkyPalette.clamp(g / 255.0, 0, 1),
            blue: ThinkingSkyPalette.clamp(b / 255.0, 0, 1),
            opacity: ThinkingSkyPalette.clamp(alpha, 0, 1)
        )
    }

    func nsColor(alpha: Double = 1) -> NSColor {
        NSColor(
            srgbRed: CGFloat(ThinkingSkyPalette.clamp(r / 255.0, 0, 1)),
            green: CGFloat(ThinkingSkyPalette.clamp(g / 255.0, 0, 1)),
            blue: CGFloat(ThinkingSkyPalette.clamp(b / 255.0, 0, 1)),
            alpha: CGFloat(ThinkingSkyPalette.clamp(alpha, 0, 1))
        )
    }
}

/// 日间六个时辰的大气与山水色板：清晨破晓 -> 晨光 -> 晴岚 -> 日中 -> 午后斜阳 -> 傍晚日暮。
struct DayStage: Sendable {
    let skyTop: RGBColor
    let skyMid: RGBColor
    let skyHor: RGBColor
    let mFar: RGBColor
    let mMid: RGBColor
    let mNear: RGBColor
    let waterTop: RGBColor
    let waterBot: RGBColor
    let sunGlow: RGBColor
    let cloudHi: RGBColor
    let cloudLo: RGBColor
    let rim: RGBColor
    let mistA: Double
    let starA: Double
}

enum ThinkingSkyPalette {
    // MARK: - Math & Easing

    static func clamp(_ value: Double, _ minVal: Double, _ maxVal: Double) -> Double {
        min(maxVal, max(minVal, value))
    }

    static func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double {
        a + (b - a) * t
    }

    static func smoothstep(_ a: Double, _ b: Double, _ x: Double) -> Double {
        let t = clamp((x - a) / max(0.001, b - a), 0, 1)
        return t * t * (3 - 2 * t)
    }

    static func easeOutQuint(_ t: Double) -> Double {
        1 - pow(1 - clamp(t, 0, 1), 5)
    }

    static func easeInCubic(_ t: Double) -> Double {
        let c = clamp(t, 0, 1)
        return c * c * c
    }

    static func easeOutCubic(_ t: Double) -> Double {
        1 - pow(1 - clamp(t, 0, 1), 3)
    }

    static func easeOutQuart(_ t: Double) -> Double {
        1 - pow(1 - clamp(t, 0, 1), 4)
    }

    static func easeInOutCubic(_ t: Double) -> Double {
        let c = clamp(t, 0, 1)
        return c < 0.5 ? 4 * c * c * c : 1 - pow(-2 * c + 2, 3) / 2
    }

    // MARK: - 5-Stop Ember Color Ramps

    private struct Anchors {
        let dim: RGBColor
        let ink: RGBColor
        let a: RGBColor
        let b: RGBColor
        let c: RGBColor
        let d: RGBColor
    }

    private static let lightAnchors = Anchors(
        dim: RGBColor(hex: 0x6A645B),
        ink: RGBColor(hex: 0x2E2824),
        a: RGBColor(hex: 0x8A3618),
        b: RGBColor(hex: 0x9A3468),
        c: RGBColor(hex: 0x4A3468),
        d: RGBColor(hex: 0x25606A)
    )

    private static let darkAnchors = Anchors(
        dim: RGBColor(hex: 0x8A8178),
        ink: RGBColor(hex: 0xFFF6E8),
        a: RGBColor(hex: 0xFFB86B),
        b: RGBColor(hex: 0xFF98A8),
        c: RGBColor(hex: 0xC9A6FF),
        d: RGBColor(hex: 0x7FE3E8)
    )

    private static func buildRamps(_ anc: Anchors) -> [[RGBColor]] {
        [
            [anc.dim, anc.dim, anc.dim, anc.dim, anc.dim],
            [
                anc.ink,
                .lerp(anc.ink, anc.a, 0.34),
                .lerp(anc.ink, anc.a, 0.50),
                .lerp(anc.ink, anc.a, 0.34),
                anc.ink,
            ],
            [
                .lerp(anc.ink, anc.a, 0.55),
                anc.a,
                .lerp(anc.a, anc.b, 0.70),
                anc.a,
                .lerp(anc.ink, anc.a, 0.55),
            ],
            [
                .lerp(anc.ink, anc.a, 0.60),
                anc.a,
                .lerp(anc.a, anc.b, 0.55),
                .lerp(anc.b, anc.c, 0.60),
                .lerp(anc.ink, anc.c, 0.30),
            ],
            [
                anc.a,
                .lerp(anc.a, anc.b, 0.35),
                anc.b,
                anc.c,
                anc.d,
            ],
        ]
    }

    private static let lightRamps: [[RGBColor]] = buildRamps(lightAnchors)
    private static let darkRamps: [[RGBColor]] = buildRamps(darkAnchors)

    static func rampRGB(at pos: Double, isDark: Bool) -> [RGBColor] {
        let clamped = clamp(pos, 0, Double(ChatThinkingChoice.maxLevelIndex))
        let i = min(ChatThinkingChoice.maxLevelIndex, Int(floor(clamped)))
        let j = min(ChatThinkingChoice.maxLevelIndex, i + 1)
        let t = clamped - Double(i)
        let table = isDark ? darkRamps : lightRamps
        return zip(table[i], table[j]).map { RGBColor.lerp($0, $1, t) }
    }

    static func rampColors(at pos: Double, isDark: Bool) -> [Color] {
        rampRGB(at: pos, isDark: isDark).map { $0.swiftUIColor() }
    }

    private static let cachedComposerColors: [Int: NSColor] = {
        var result: [Int: NSColor] = [:]
        for levelIndex in 1...ChatThinkingChoice.maxLevelIndex {
            let idx = Double(levelIndex)
            result[levelIndex] = NSColor(name: nil) { appearance in
                let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                let stops = rampRGB(at: idx, isDark: isDark)
                return stops[2].nsColor()
            }
        }
        return result
    }()

    /// 供输入框 NSTextView 使用的自适应等级染色；关闭档位返回 nil 以沿用默认正文色。
    static func composerNSColor(for choice: ChatThinkingChoice) -> NSColor? {
        cachedComposerColors[choice.levelIndex]
    }

    // MARK: - Day Stages (0...5)

    static let dayStages: [DayStage] = [
        DayStage(
            skyTop: RGBColor(176, 200, 218), skyMid: RGBColor(226, 232, 232), skyHor: RGBColor(245, 218, 196),
            mFar: RGBColor(148, 174, 188), mMid: RGBColor(104, 138, 146), mNear: RGBColor(58, 84, 88),
            waterTop: RGBColor(220, 224, 224), waterBot: RGBColor(188, 202, 210),
            sunGlow: RGBColor(255, 224, 184), cloudHi: RGBColor(255, 248, 240), cloudLo: RGBColor(176, 192, 210),
            rim: RGBColor(255, 228, 188), mistA: 0.74, starA: 0.14
        ),
        DayStage(
            skyTop: RGBColor(138, 186, 224), skyMid: RGBColor(216, 232, 238), skyHor: RGBColor(250, 234, 210),
            mFar: RGBColor(130, 168, 186), mMid: RGBColor(86, 132, 140), mNear: RGBColor(48, 82, 80),
            waterTop: RGBColor(212, 228, 234), waterBot: RGBColor(178, 202, 214),
            sunGlow: RGBColor(255, 236, 196), cloudHi: RGBColor(255, 253, 248), cloudLo: RGBColor(182, 200, 220),
            rim: RGBColor(255, 240, 206), mistA: 0.48, starA: 0
        ),
        DayStage(
            skyTop: RGBColor(110, 172, 224), skyMid: RGBColor(202, 228, 242), skyHor: RGBColor(250, 240, 220),
            mFar: RGBColor(120, 160, 186), mMid: RGBColor(74, 124, 136), mNear: RGBColor(42, 76, 74),
            waterTop: RGBColor(198, 222, 238), waterBot: RGBColor(162, 194, 218),
            sunGlow: RGBColor(255, 244, 208), cloudHi: RGBColor(255, 255, 252), cloudLo: RGBColor(176, 196, 222),
            rim: RGBColor(255, 246, 218), mistA: 0.30, starA: 0
        ),
        DayStage(
            skyTop: RGBColor(96, 158, 214), skyMid: RGBColor(194, 222, 240), skyHor: RGBColor(248, 236, 212),
            mFar: RGBColor(118, 152, 182), mMid: RGBColor(74, 116, 130), mNear: RGBColor(42, 70, 70),
            waterTop: RGBColor(188, 216, 236), waterBot: RGBColor(152, 186, 214),
            sunGlow: RGBColor(255, 246, 212), cloudHi: RGBColor(255, 255, 255), cloudLo: RGBColor(170, 190, 216),
            rim: RGBColor(255, 248, 222), mistA: 0.22, starA: 0
        ),
        DayStage(
            skyTop: RGBColor(88, 124, 176), skyMid: RGBColor(218, 184, 156), skyHor: RGBColor(248, 182, 118),
            mFar: RGBColor(130, 118, 148), mMid: RGBColor(92, 84, 106), mNear: RGBColor(52, 46, 60),
            waterTop: RGBColor(210, 176, 152), waterBot: RGBColor(130, 112, 120),
            sunGlow: RGBColor(255, 204, 132), cloudHi: RGBColor(255, 224, 182), cloudLo: RGBColor(162, 130, 144),
            rim: RGBColor(255, 206, 136), mistA: 0.34, starA: 0.05
        ),
        DayStage(
            skyTop: RGBColor(34, 48, 92), skyMid: RGBColor(148, 86, 108), skyHor: RGBColor(238, 126, 74),
            mFar: RGBColor(94, 72, 106), mMid: RGBColor(60, 46, 72), mNear: RGBColor(28, 22, 38),
            waterTop: RGBColor(144, 84, 92), waterBot: RGBColor(34, 28, 48),
            sunGlow: RGBColor(255, 166, 92), cloudHi: RGBColor(255, 186, 128), cloudLo: RGBColor(106, 68, 96),
            rim: RGBColor(255, 178, 102), mistA: 0.44, starA: 0.58
        ),
    ]

    static func sampleDayStage(pos: Double) -> DayStage {
        let t = clamp(pos / Double(ChatThinkingChoice.maxLevelIndex), 0, 1)
        let scaled = t * Double(dayStages.count - 1)
        let i0 = min(dayStages.count - 1, Int(floor(scaled)))
        let i1 = min(dayStages.count - 1, i0 + 1)
        let f = scaled - Double(i0)
        let a = dayStages[i0]
        let b = dayStages[i1]
        return DayStage(
            skyTop: .lerp(a.skyTop, b.skyTop, f),
            skyMid: .lerp(a.skyMid, b.skyMid, f),
            skyHor: .lerp(a.skyHor, b.skyHor, f),
            mFar: .lerp(a.mFar, b.mFar, f),
            mMid: .lerp(a.mMid, b.mMid, f),
            mNear: .lerp(a.mNear, b.mNear, f),
            waterTop: .lerp(a.waterTop, b.waterTop, f),
            waterBot: .lerp(a.waterBot, b.waterBot, f),
            sunGlow: .lerp(a.sunGlow, b.sunGlow, f),
            cloudHi: .lerp(a.cloudHi, b.cloudHi, f),
            cloudLo: .lerp(a.cloudLo, b.cloudLo, f),
            rim: .lerp(a.rim, b.rim, f),
            mistA: lerp(a.mistA, b.mistA, f),
            starA: lerp(a.starA, b.starA, f)
        )
    }
}
