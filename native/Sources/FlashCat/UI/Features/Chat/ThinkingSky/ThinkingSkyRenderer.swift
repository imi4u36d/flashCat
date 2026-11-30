// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import CoreGraphics
import Foundation

// MARK: - Sprite Atlas

private final class ThinkingSkySprites: @unchecked Sendable {
    static let shared = ThinkingSkySprites()

    let spikeSprite: CGImage?
    let crescentMoon: CGImage?

    let puffWhite: CGImage?
    let puffWarm: CGImage?
    let puffSunset: CGImage?
    let puffDuskShadow: CGImage?
    let puffCool: CGImage?
    let puffShadow: CGImage?

    private static let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    private init() {
        self.spikeSprite = Self.makeSpikeSprite()
        self.crescentMoon = Self.makeCrescentMoon()

        self.puffWhite = Self.makePuffSprite(core: RGBColor(255, 255, 255), edge: RGBColor(255, 250, 242))
        self.puffWarm = Self.makePuffSprite(core: RGBColor(255, 238, 208), edge: RGBColor(255, 214, 174))
        self.puffSunset = Self.makePuffSprite(core: RGBColor(255, 174, 120), edge: RGBColor(228, 106, 98))
        self.puffDuskShadow = Self.makePuffSprite(core: RGBColor(98, 70, 104), edge: RGBColor(68, 48, 78))
        self.puffCool = Self.makePuffSprite(core: RGBColor(216, 230, 248), edge: RGBColor(176, 198, 232))
        self.puffShadow = Self.makePuffSprite(core: RGBColor(168, 174, 200), edge: RGBColor(142, 148, 176))
    }

    /// 精灵图只是装饰：位图上下文建不出来时返回 nil，绘制端跳过这一张，
    /// 不为了「一定画得出来」在用户机器上崩掉。
    private static func makeCanvas(width: Int, height: Int, draw: (CGContext) -> Void) -> CGImage? {
        guard
            let ctx = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        ctx.clear(CGRect(x: 0, y: 0, width: width, height: height))
        // 使用左上角原点绘制，保持与设计稿一致的坐标系。
        ctx.translateBy(x: 0, y: CGFloat(height))
        ctx.scaleBy(x: 1, y: -1)
        draw(ctx)
        return ctx.makeImage()
    }

    private static func makeGradient(colors: [(CGColor, CGFloat)]) -> CGGradient? {
        let cfColors = colors.map(\.0) as CFArray
        let locations = colors.map(\.1)
        return CGGradient(colorsSpace: colorSpace, colors: cfColors, locations: locations)
    }

    private static func makeSpikeSprite() -> CGImage? {
        makeCanvas(width: 96, height: 96) { ctx in
            let cx: CGFloat = 48
            let cy: CGFloat = 48

            func drawSpike(len: CGFloat, width: CGFloat, rot: CGFloat, alpha: Double) {
                ctx.saveGState()
                ctx.translateBy(x: cx, y: cy)
                ctx.rotate(by: rot)
                ctx.beginPath()
                ctx.move(to: CGPoint(x: 0, y: -len))
                ctx.addQuadCurve(to: CGPoint(x: len, y: 0), control: CGPoint(x: width, y: -width))
                ctx.addQuadCurve(to: CGPoint(x: 0, y: len), control: CGPoint(x: width, y: width))
                ctx.addQuadCurve(to: CGPoint(x: -len, y: 0), control: CGPoint(x: -width, y: width))
                ctx.addQuadCurve(to: CGPoint(x: 0, y: -len), control: CGPoint(x: -width, y: -width))
                ctx.closePath()
                ctx.clip()
                if let g = makeGradient(colors: [
                    (RGBColor(255, 252, 244).cgColor(alpha: alpha), 0),
                    (RGBColor(222, 236, 255).cgColor(alpha: alpha * 0.34), 0.28),
                    (RGBColor(222, 236, 255).cgColor(alpha: 0), 1.0),
                ]) {
                    ctx.drawRadialGradient(
                        g,
                        startCenter: .zero,
                        startRadius: 0,
                        endCenter: .zero,
                        endRadius: len,
                        options: [.drawsBeforeStartLocation]
                    )
                }
                ctx.restoreGState()
            }

            drawSpike(len: 44, width: 1.55, rot: 0, alpha: 0.95)
            drawSpike(len: 12.5, width: 1.0, rot: .pi / 4, alpha: 0.45)

            if let cg = makeGradient(colors: [
                (RGBColor(255, 255, 255).cgColor(alpha: 0.9), 0),
                (RGBColor(255, 255, 255).cgColor(alpha: 0), 1.0),
            ]) {
                ctx.drawRadialGradient(
                    cg,
                    startCenter: CGPoint(x: cx, y: cy),
                    startRadius: 0,
                    endCenter: CGPoint(x: cx, y: cy),
                    endRadius: 10,
                    options: [.drawsBeforeStartLocation]
                )
            }
        }
    }

    private static func makePuffSprite(core: RGBColor, edge: RGBColor) -> CGImage? {
        makeCanvas(width: 128, height: 128) { ctx in
            let lobes: [(CGFloat, CGFloat, CGFloat, Double)] = [
                (64, 64, 46, 0.58),
                (46, 58, 34, 0.48),
                (82, 58, 32, 0.45),
                (52, 74, 34, 0.42),
                (78, 72, 30, 0.38),
            ]
            for (x, y, r, a) in lobes {
                let center = CGPoint(x: x, y: y)
                if let g = makeGradient(colors: [
                    (core.cgColor(alpha: a), 0),
                    (edge.cgColor(alpha: a * 0.48), 0.52),
                    (edge.cgColor(alpha: 0), 1.0),
                ]) {
                    ctx.drawRadialGradient(
                        g,
                        startCenter: center,
                        startRadius: 0,
                        endCenter: center,
                        endRadius: r,
                        options: [.drawsBeforeStartLocation]
                    )
                }
            }
        }
    }

    private static func makeCrescentMoon() -> CGImage? {
        makeCanvas(width: 96, height: 96) { ctx in
            ctx.setFillColor(RGBColor(255, 253, 248).cgColor(alpha: 0.95))
            ctx.addArc(center: CGPoint(x: 48, y: 48), radius: 28, startAngle: 0, endAngle: .pi * 2, clockwise: false)
            ctx.fillPath()

            ctx.setBlendMode(.destinationOut)
            ctx.setFillColor(RGBColor(0, 0, 0).cgColor(alpha: 1.0))
            ctx.addArc(center: CGPoint(x: 36, y: 42), radius: 25, startAngle: 0, endAngle: .pi * 2, clockwise: false)
            ctx.fillPath()
        }
    }
}

// MARK: - Deterministic Scene Geometry

private struct ThinkingSkySceneData: Sendable {
    static let shared = ThinkingSkySceneData()

    struct RidgePoint: Sendable {
        let x: Double
        let y: Double
    }

    struct Pine: Sendable {
        let x: Double
        let h: Double
    }

    struct Bird: Sendable {
        let x: Double
        let y: Double
        let sz: Double
        let ph: Double
    }

    struct CloudLuff: Sendable {
        let dx: Double
        let dy: Double
        let rx: Double
        let ry: Double
    }

    struct Cloud: Sendable {
        let x: Double
        let y: Double
        let w: Double
        let h: Double
        let depth: Double
        let sp: Double
        let luffs: [CloudLuff]
    }

    struct Cirrus: Sendable {
        let x: Double
        let y: Double
        let w: Double
        let amp: Double
        let ph: Double
        let sp: Double
    }

    struct Mist: Sendable {
        let x: Double
        let yOff: Double
        let w: Double
        let h: Double
        let sp: Double
    }

    struct Star: Sendable {
        let dx: Double
        let dy: Double
        let r: Double
        let layer: Int
        let spec: Int
        let ph: Double
        let ph2: Double
        let a: Double
    }

    struct SkylineWindow: Sendable {
        let rx: Double
        let ry: Double
        let onAt: Double
        let c: RGBColor
    }

    struct SkylineBlock: Sendable {
        let x: Double
        let w: Double
        let h: Double
        let wins: [SkylineWindow]
        let beacon: Bool
    }

    struct BayWindow: Sendable {
        let u0: Double
        let u1: Double
        let v0: Double
        let v1: Double
        let onAt: Double
        let c: RGBColor
    }

    struct BayShop: Sendable {
        let u0: Double
        let u1: Double
        let v0: Double
        let v1: Double
        let onAt: Double
        let c: RGBColor
    }

    struct BaySign: Sendable {
        let u: Double
        let v0: Double
        let v1: Double
        let onAt: Double
        let c: RGBColor
        let ph: Double
    }

    struct StreetBay: Sendable {
        let side: Double
        let z0: Double
        let z1: Double
        let bh: Double
        let shade: Double
        let windows: [BayWindow]
        let shop: BayShop
        let sign: BaySign?
    }

    struct StreetLamp: Sendable {
        let side: Double
        let z: Double
        let onAt: Double
    }

    struct StreetRipple: Sendable {
        let z: Double
        let ox: Double
        let w: Double
        let ph: Double
    }

    struct StreetBokeh: Sendable {
        let x: Double
        let y: Double
        let r: Double
        let c: RGBColor
        let onAt: Double
        let ph: Double
    }

    struct Mote: Sendable {
        let x: Double
        let y: Double
        let r: Double
        let ph: Double
        let sp: Double
        let warm: Bool
    }

    let ridgeFar: [RidgePoint]
    let ridgeMid: [RidgePoint]
    let ridgeNear: [RidgePoint]
    let pines: [Pine]
    let birds: [Bird]
    let clouds: [Cloud]
    let cirrus: [Cirrus]
    let mists: [Mist]

    let stars: [Star]
    let skyline: [SkylineBlock]
    let bays: [StreetBay]
    let lamps: [StreetLamp]
    let wires: [Double]
    let ripples: [StreetRipple]
    let bokeh: [StreetBokeh]
    let motes: [Mote]

    private init() {
        var seed: Int64 = 20_261_130
        func rnd() -> Double {
            seed = (seed * 16807) % 2_147_483_647
            return Double(seed) / 2_147_483_647.0
        }

        func peak(_ x: Double) -> Double {
            1.0 - abs(sin(x))
        }

        func buildRidge(_ count: Int, _ fn: (Double) -> Double) -> [RidgePoint] {
            (0...count).map { i in
                let x = -0.04 + (Double(i) / Double(count)) * 1.08
                return RidgePoint(x: x, y: fn(x))
            }
        }

        self.ridgeFar = buildRidge(140) { x in
            0.105 + 0.075 * peak(x * 4.4 + 0.5) + 0.045 * peak(x * 9.8 + 1.4) + 0.022 * sin(x * 18)
        }
        self.ridgeMid = buildRidge(140) { x in
            let valleyDip = 1.0 - 0.42 * exp(-pow((x - 0.58) / 0.22, 2))
            return (0.065 + 0.095 * peak(x * 5.6 + 2.1) + 0.038 * peak(x * 13.2 + 0.7)) * valleyDip
        }
        self.ridgeNear = buildRidge(150) { x in
            let leftMass =
                exp(-pow((x - 0.11) / 0.18, 2))
                * (0.165 + 0.055 * peak(x * 14 + 1.2) + 0.025 * peak(x * 29))
            let rightMass =
                exp(-pow((x - 0.90) / 0.16, 2))
                * (0.125 + 0.042 * peak(x * 16 + 0.3) + 0.02 * peak(x * 31))
            let shore = -0.012 + 0.006 * sin(x * 11)
            return max(shore, leftMass + rightMass - 0.01)
        }

        self.pines = [
            Pine(x: 0.06, h: 16), Pine(x: 0.082, h: 22), Pine(x: 0.105, h: 19), Pine(x: 0.132, h: 25),
            Pine(x: 0.156, h: 17), Pine(x: 0.18, h: 14),
            Pine(x: 0.845, h: 15), Pine(x: 0.87, h: 20), Pine(x: 0.895, h: 18), Pine(x: 0.922, h: 14),
        ]

        self.birds = (0..<5).map { i in
            Bird(
                x: 0.26 + Double(i) * 0.032 + rnd() * 0.01,
                y: 0.38 + Double(abs(i - 2)) * 0.014 + rnd() * 0.01,
                sz: 4.5 + (i == 2 ? 1.5 : rnd() * 1.2),
                ph: rnd() * 6.283
            )
        }

        let cloudDefs: [(Double, Double, Double, Double, Double, Double)] = [
            (0.16, 0.22, 0.22, 0.09, 0.45, 0.0022),
            (0.52, 0.16, 0.26, 0.09, 0.45, 0.0018),
            (0.82, 0.24, 0.22, 0.09, 0.45, 0.0020),
            (0.30, 0.35, 0.25, 0.10, 1.0, 0.0034),
            (0.68, 0.32, 0.27, 0.11, 1.0, 0.0030),
        ]
        self.clouds = cloudDefs.map { def -> Cloud in
            let luffs: [CloudLuff] = (0..<5).map { k in
                let centerDyBias: Double = k == 2 ? 0.10 : 0.0
                let centerRxBoost: Double = k == 2 ? 0.18 : rnd() * 0.16
                let centerRyBoost: Double = k == 2 ? 0.18 : rnd() * 0.16
                let dx = Double(k - 2) * 0.22 + (rnd() - 0.5) * 0.08
                let dy = (rnd() - 0.5) * 0.24 - centerDyBias
                let rx = 0.42 + centerRxBoost
                let ry = 0.52 + centerRyBoost
                return CloudLuff(dx: dx, dy: dy, rx: rx, ry: ry)
            }
            return Cloud(x: def.0, y: def.1, w: def.2, h: def.3, depth: def.4, sp: def.5, luffs: luffs)
        }

        self.cirrus = (0..<4).map { i in
            Cirrus(
                x: 0.10 + Double(i) * 0.24,
                y: 0.10 + Double(i % 2) * 0.06,
                w: 0.18 + rnd() * 0.10,
                amp: 8 + rnd() * 10,
                ph: rnd() * 6.283,
                sp: 0.0014 + rnd() * 0.001
            )
        }

        self.mists = (0..<9).map { i in
            Mist(
                x: Double(i) / 8.0,
                yOff: (rnd() - 0.5) * 0.03,
                w: 0.26 + rnd() * 0.16,
                h: 0.07 + rnd() * 0.03,
                sp: 0.0024 + rnd() * 0.0015
            )
        }

        self.stars = (0..<220).map { _ in
            let l = 1 + Int(floor(rnd() * 3))
            let spRoll = rnd()
            let spec = spRoll < 0.24 ? 0 : (spRoll < 0.56 ? 1 : (spRoll < 0.82 ? 2 : 3))
            return Star(
                dx: rnd() - 0.5,
                dy: rnd() - 0.5,
                r: 0.25 + pow(rnd(), 1.8) * 0.95,
                layer: l,
                spec: spec,
                ph: rnd() * 6.283,
                ph2: rnd() * 6.283,
                a: 0.22 + rnd() * 0.66
            )
        }

        let winPalette = [
            RGBColor(255, 210, 138),
            RGBColor(255, 240, 204),
            RGBColor(255, 178, 114),
            RGBColor(170, 214, 255),
        ]
        let shopPalette = [
            RGBColor(255, 196, 118),
            RGBColor(255, 224, 158),
            RGBColor(255, 156, 110),
            RGBColor(124, 216, 204),
        ]
        let signPalette = [
            RGBColor(255, 126, 76),
            RGBColor(255, 206, 112),
            RGBColor(114, 220, 208),
        ]

        self.skyline = (0..<18).map { i in
            let x = 0.30 + (Double(i) / 17.0) * 0.40 + (rnd() - 0.5) * 0.018
            let w = 0.022 + rnd() * 0.028
            let h = 0.028 + rnd() * 0.078
            let winCount = 2 + Int(floor(rnd() * 4))
            let wins = (0..<winCount).map { _ in
                SkylineWindow(
                    rx: 0.2 + rnd() * 0.6,
                    ry: 0.18 + rnd() * 0.65,
                    onAt: 0.04 + rnd() * 0.82,
                    c: winPalette[Int(floor(rnd() * 3))]
                )
            }
            return SkylineBlock(x: x, w: w, h: h, wins: wins, beacon: i == 5 || i == 12)
        }

        let zStops = [0.16, 0.27, 0.38, 0.50, 0.63, 0.78, 0.94, 1.08]
        var builtBays: [StreetBay] = []
        for side in [-1.0, 1.0] {
            for b in 0..<7 {
                let z0 = zStops[b]
                let z1 = zStops[b + 1]
                let bh = 0.25 + Double(b % 3) * 0.055 + rnd() * 0.05
                let cols = 2 + (b % 2)
                let rows = 2 + (b % 2)
                var windows: [BayWindow] = []
                for row in 0..<rows {
                    for col in 0..<cols {
                        if rnd() < 0.12 { continue }
                        let u0 = 0.14 + (Double(col) / Double(cols)) * 0.72
                        let u1 = u0 + 0.46 / Double(cols)
                        let v0 = 0.34 + (Double(row) / Double(rows)) * 0.52
                        let v1 = v0 + 0.28 / Double(rows)
                        let onAt = (b == 1 && row == 0 && col == 0) ? 0.01 : (0.08 + rnd() * 0.82)
                        let ci = rnd() < 0.86 ? Int(floor(rnd() * 3)) : 3
                        windows.append(BayWindow(u0: u0, u1: u1, v0: v0, v1: v1, onAt: onAt, c: winPalette[ci]))
                    }
                }
                let shopColor = shopPalette[(b + (side > 0 ? 1 : 0)) % shopPalette.count]
                let hasSign = b >= 1 && b <= 5 && ((b + (side > 0 ? 1 : 0)) % 2 == 0)
                let shop = BayShop(
                    u0: 0.12, u1: 0.86, v0: 0.02, v1: 0.23,
                    onAt: 0.18 + (Double(b) / 6.0) * 0.58 + rnd() * 0.10,
                    c: shopColor
                )
                let sign: BaySign? =
                    hasSign
                    ? BaySign(
                        u: 0.48, v0: 0.26, v1: 0.46,
                        onAt: 0.30 + (Double(b) / 6.0) * 0.56,
                        c: signPalette[(b + (side > 0 ? 2 : 0)) % signPalette.count],
                        ph: rnd() * 6.283
                    )
                    : nil
                builtBays.append(
                    StreetBay(
                        side: side, z0: z0, z1: z1, bh: bh,
                        shade: 11.0 + Double(b % 3) * 2.0,
                        windows: windows, shop: shop, sign: sign
                    ))
            }
        }
        self.bays = builtBays

        let lampZs = [0.20, 0.35, 0.52, 0.70, 0.88]
        var builtLamps: [StreetLamp] = []
        for (i, z) in lampZs.enumerated() {
            for side in [-1.0, 1.0] {
                builtLamps.append(
                    StreetLamp(
                        side: side,
                        z: z,
                        onAt: 0.10 + (Double(i) / Double(lampZs.count - 1)) * 0.70 + (side > 0 ? 0.04 : 0)
                    ))
            }
        }
        self.lamps = builtLamps

        self.wires = [0.30, 0.48, 0.66, 0.84]

        self.ripples = (0..<42).map { i in
            StreetRipple(
                z: 0.18 + (Double(i) / 41.0) * 0.80,
                ox: (rnd() - 0.5) * 0.65,
                w: 0.10 + rnd() * 0.24,
                ph: rnd() * 6.283
            )
        }

        self.bokeh = (0..<8).map { _ in
            StreetBokeh(
                x: 0.28 + rnd() * 0.44,
                y: 0.42 + rnd() * 0.22,
                r: 8 + rnd() * 14,
                c: shopPalette[Int(floor(rnd() * 3))],
                onAt: 0.38 + rnd() * 0.50,
                ph: rnd() * 6.283
            )
        }

        self.motes = (0..<90).map { _ in
            Mote(
                x: rnd(),
                y: 0.08 + rnd() * 0.74,
                r: 0.5 + rnd() * 1.1,
                ph: rnd() * 6.283,
                sp: 0.35 + rnd() * 0.75,
                warm: rnd() < 0.75
            )
        }
    }
}

// MARK: - CoreGraphics Renderer

@MainActor
final class ThinkingSkyEngine {
    private struct ActiveReflection {
        let x: Double
        let y: Double
        let z: Double
        let c: RGBColor
        let a: Double
    }

    private var visPos: Double = 0
    private var bodyX: Double = 0
    private var bodyY: Double = 0
    private var bodyInit: Bool = false
    private var pointerWeight: Double = 0
    private var lastPointer: CGPoint = .zero
    private var prevTime: TimeInterval? = nil

    private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    func resetForOpen(pos: Double) {
        visPos = pos
        bodyInit = false
        pointerWeight = 0
        lastPointer = .zero
        prevTime = nil
    }

    func resetFrameClock() {
        prevTime = nil
    }

    static func trackPadding(forWidth w: Double) -> Double {
        w >= 1000 ? 56 : (w >= 700 ? 36 : 20)
    }

    private func arcPoint(tNorm: Double, w: Double, h: Double, isDay: Bool) -> CGPoint {
        if !isDay {
            return CGPoint(x: w * 0.50, y: h * 0.46)
        }
        let pad = Self.trackPadding(forWidth: w)
        let x = pad + (w - 2 * pad) * (0.10 + 0.80 * tNorm)
        let y = h * (0.47 - 0.29 * sin(tNorm * .pi))
        return CGPoint(x: x, y: y)
    }

    func stepPhysics(
        now: TimeInterval,
        size: CGSize,
        targetPos: Double,
        isDragging: Bool,
        pointer: CGPoint?,
        isDark: Bool,
        reduceMotion: Bool
    ) {
        let w = Double(size.width)
        let h = Double(size.height)
        guard w > 0, h > 0 else { return }

        let dt = prevTime.map { ThinkingSkyPalette.clamp(now - $0, 0.001, 0.05) } ?? 0.016
        prevTime = now

        let isDay = !isDark
        if reduceMotion {
            visPos = targetPos
        } else {
            let alpha = isDragging ? (1.0 - exp(-28.0 * dt)) : (1.0 - exp(-22.0 * dt))
            visPos += (targetPos - visPos) * alpha
        }

        if let ptr = pointer {
            lastPointer = ptr
        }
        if reduceMotion {
            pointerWeight = pointer == nil ? 0 : 1
        } else {
            let targetWeight = pointer == nil ? 0.0 : 1.0
            let wAlpha = pointer == nil ? (1.0 - exp(-6.5 * dt)) : (1.0 - exp(-12.0 * dt))
            pointerWeight += (targetWeight - pointerWeight) * wAlpha
        }

        let maxPos = Double(ChatThinkingChoice.maxLevelIndex)
        let arc = arcPoint(tNorm: ThinkingSkyPalette.clamp(visPos / maxPos, 0, 1), w: w, h: h, isDay: isDay)
        var tx = Double(arc.x)
        var ty = Double(arc.y)
        if isDay && pointerWeight > 0.001 {
            let clampedPtrY = ThinkingSkyPalette.clamp(Double(lastPointer.y), h * 0.14, h * 0.56)
            tx = ThinkingSkyPalette.lerp(tx, Double(lastPointer.x), 0.35 * pointerWeight)
            ty = ThinkingSkyPalette.lerp(ty, clampedPtrY, 0.30 * pointerWeight)
        }

        if !bodyInit || reduceMotion {
            bodyX = tx
            bodyY = ty
            bodyInit = true
        } else {
            let bAlpha = 1.0 - exp(-(isDragging ? 20.0 : 11.0) * dt)
            bodyX += (tx - bodyX) * bAlpha
            bodyY += (ty - bodyY) * bAlpha
        }
    }

    func draw(
        in cg: CGContext,
        size: CGSize,
        now: TimeInterval,
        revealK: Double,
        origin: CGPoint,
        isDark: Bool,
        reduceMotion: Bool
    ) {
        let w = Double(size.width)
        let h = Double(size.height)
        guard w > 0, h > 0 else { return }

        let k = ThinkingSkyPalette.clamp(revealK, 0, 1)
        let ox = Double(origin.x)
        let oy = Double(origin.y)
        let isDay = !isDark
        let maxPos = Double(ChatThinkingChoice.maxLevelIndex)
        let pos = visPos
        let scale = ThinkingSkyPalette.clamp(w / 1120.0, 0.42, 1.0)
        let nowMs = now * 1000.0
        let breath = reduceMotion ? 1.0 : (0.94 + 0.06 * sin(nowMs / 7200.0))

        let arc = arcPoint(tNorm: ThinkingSkyPalette.clamp(pos / maxPos, 0, 1), w: w, h: h, isDay: isDay)
        var fx = bodyInit ? bodyX : Double(arc.x)
        var fy = bodyInit ? bodyY : Double(arc.y)
        if isDay && k < 0.999 {
            let pull = (1.0 - k) * 0.85
            fx += (ox - fx) * pull
            fy += (oy - fy) * pull
        }

        let needsRevealMask = k < 0.999
        if needsRevealMask {
            cg.beginTransparencyLayer(auxiliaryInfo: nil)
            if !isDay {
                cg.setFillColor(RGBColor(9, 12, 22).cgColor())
                cg.fill(CGRect(x: 0, y: 0, width: w, height: h))
            }
        }

        cg.saveGState()
        let zoom = 0.94 + 0.06 * k
        if k < 0.999 {
            cg.translateBy(x: ox, y: oy)
            cg.scaleBy(x: zoom, y: zoom)
            cg.translateBy(x: -ox, y: -oy)
        }

        if isDay {
            paintDay(cg: cg, w: w, h: h, nowMs: nowMs, pos: pos, breath: breath, fx: fx, fy: fy, scale: scale)
        } else {
            paintNight(
                cg: cg,
                w: w,
                h: h,
                nowMs: nowMs,
                pos: pos,
                breath: breath,
                scale: scale,
                reduceMotion: reduceMotion
            )
        }
        cg.restoreGState()

        if needsRevealMask {
            // 收敛光斑种子
            let seed = pow(1.0 - k, 2)
            if seed > 0.01 {
                let haloRGB = isDay ? RGBColor(255, 214, 150) : RGBColor(255, 132, 56)
                if let sg = makeGradient(colors: [
                    (RGBColor(255, 250, 240).cgColor(alpha: 0.92 * seed), 0),
                    (haloRGB.cgColor(alpha: 0.46 * seed), 0.35),
                    (haloRGB.cgColor(alpha: 0), 1.0),
                ]) {
                    cg.drawRadialGradient(
                        sg,
                        startCenter: CGPoint(x: ox, y: oy),
                        startRadius: 0,
                        endCenter: CGPoint(x: ox, y: oy),
                        endRadius: 34,
                        options: [.drawsBeforeStartLocation]
                    )
                }
                cg.setFillColor(RGBColor(255, 250, 240).cgColor(alpha: 0.85 * seed))
                cg.addArc(
                    center: CGPoint(x: ox, y: oy), radius: 1.8, startAngle: 0, endAngle: .pi * 2, clockwise: false)
                cg.fillPath()
            }

            let maxR = max(
                max(hypot(ox, oy), hypot(w - ox, oy)),
                max(hypot(ox, h - oy), hypot(w - ox, h - oy))
            )
            let radius = max(12.0, maxR * 1.02 * k)

            if let maskG = makeGradient(colors: [
                (RGBColor(0, 0, 0).cgColor(alpha: 1.0), 0),
                (RGBColor(0, 0, 0).cgColor(alpha: 0), 1.0),
            ]) {
                cg.saveGState()
                cg.setBlendMode(.destinationIn)
                cg.drawRadialGradient(
                    maskG,
                    startCenter: CGPoint(x: ox, y: oy),
                    startRadius: radius * 0.985,
                    endCenter: CGPoint(x: ox, y: oy),
                    endRadius: radius,
                    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                )
                cg.restoreGState()
            }
            cg.endTransparencyLayer()

            let rimColor =
                isDay
                ? RGBColor(150, 110, 64).cgColor(alpha: 0.16 + 0.24 * (1.0 - k))
                : RGBColor(164, 212, 255).cgColor(alpha: 0.14 + 0.22 * (1.0 - k))
            cg.setStrokeColor(rimColor)
            cg.setLineWidth(1.0)
            cg.addArc(
                center: CGPoint(x: ox, y: oy),
                radius: max(1.0, radius - 0.5),
                startAngle: 0,
                endAngle: .pi * 2,
                clockwise: false
            )
            cg.strokePath()
        }
    }

    // MARK: - Helpers

    private func makeGradient(colors: [(CGColor, CGFloat)]) -> CGGradient? {
        let cfColors = colors.map(\.0) as CFArray
        let locations = colors.map(\.1)
        return CGGradient(colorsSpace: colorSpace, colors: cfColors, locations: locations)
    }

    private func fillLinearGradient(
        in cg: CGContext,
        rect: CGRect,
        start: CGPoint,
        end: CGPoint,
        colors: [(CGColor, CGFloat)]
    ) {
        guard let g = makeGradient(colors: colors) else { return }
        cg.saveGState()
        cg.clip(to: rect)
        cg.drawLinearGradient(g, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        cg.restoreGState()
    }

    private func drawSprite(_ image: CGImage?, in rect: CGRect, cg: CGContext) {
        guard let image else { return }
        cg.saveGState()
        cg.translateBy(x: rect.minX, y: rect.maxY)
        cg.scaleBy(x: 1, y: -1)
        cg.draw(image, in: CGRect(origin: .zero, size: rect.size))
        cg.restoreGState()
    }

    private func bloom(cg: CGContext, x: Double, y: Double, r: Double, rgb: RGBColor, a: Double) {
        guard a > 0.001, r > 1 else { return }
        guard
            let g = makeGradient(colors: [
                (rgb.cgColor(alpha: a), 0),
                (rgb.cgColor(alpha: a * 0.42), 0.44),
                (rgb.cgColor(alpha: 0), 1.0),
            ])
        else { return }
        let center = CGPoint(x: x, y: y)
        cg.drawRadialGradient(
            g,
            startCenter: center,
            startRadius: 0,
            endCenter: center,
            endRadius: r,
            options: [.drawsBeforeStartLocation]
        )
    }

    private func drawRidge(
        cg: CGContext,
        pts: [ThinkingSkySceneData.RidgePoint],
        w: Double,
        h: Double,
        waterY: Double,
        topRgb: RGBColor,
        botRgb: RGBColor,
        rimRgb: RGBColor,
        rimAlpha: Double,
        sunX: Double
    ) {
        guard let first = pts.first else { return }
        cg.saveGState()

        cg.beginPath()
        cg.move(to: CGPoint(x: first.x * w, y: waterY - first.y * h))
        for p in pts.dropFirst() {
            cg.addLine(to: CGPoint(x: p.x * w, y: waterY - p.y * h))
        }
        cg.addLine(to: CGPoint(x: w * 1.04, y: waterY + 6))
        cg.addLine(to: CGPoint(x: -w * 0.04, y: waterY + 6))
        cg.closePath()

        cg.saveGState()
        cg.clip()
        if let g = makeGradient(colors: [
            (topRgb.cgColor(), 0),
            (botRgb.cgColor(), 1),
        ]) {
            cg.drawLinearGradient(
                g,
                start: CGPoint(x: 0, y: waterY - 0.26 * h),
                end: CGPoint(x: 0, y: waterY + 6),
                options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
            )
        }
        cg.restoreGState()

        if rimAlpha > 0.01 {
            cg.beginPath()
            cg.move(to: CGPoint(x: first.x * w, y: waterY - first.y * h))
            for p in pts.dropFirst() {
                cg.addLine(to: CGPoint(x: p.x * w, y: waterY - p.y * h))
            }
            cg.setLineWidth(1.25)
            cg.replacePathWithStrokedPath()
            cg.clip()
            if let rg = makeGradient(colors: [
                (rimRgb.cgColor(alpha: 0), 0),
                (rimRgb.cgColor(alpha: rimAlpha), 0.5),
                (rimRgb.cgColor(alpha: 0), 1),
            ]) {
                cg.drawLinearGradient(
                    rg,
                    start: CGPoint(x: sunX - w * 0.45, y: 0),
                    end: CGPoint(x: sunX + w * 0.45, y: 0),
                    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                )
            }
        }

        cg.restoreGState()
    }

    // MARK: - Day Scene: Chinese Shanshui Dawn -> Dusk

    private func paintDay(
        cg: CGContext,
        w: Double,
        h: Double,
        nowMs: Double,
        pos: Double,
        breath: Double,
        fx: Double,
        fy: Double,
        scale: Double
    ) {
        let scene = ThinkingSkySceneData.shared
        let sprites = ThinkingSkySprites.shared
        let maxPos = Double(ChatThinkingChoice.maxLevelIndex)
        let tNorm = ThinkingSkyPalette.clamp(pos / maxPos, 0, 1)
        let st = ThinkingSkyPalette.sampleDayStage(pos: pos)
        let waterY = h * 0.685
        let duskT = ThinkingSkyPalette.clamp((tNorm - 0.58) / 0.42, 0, 1)
        let dawnT = ThinkingSkyPalette.clamp(1.0 - tNorm / 0.28, 0, 1)
        let noonT = sin(tNorm * .pi)

        // 1. 晨昏天幕渐变
        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: 0, width: w, height: waterY + 4),
            start: CGPoint(x: 0, y: 0),
            end: CGPoint(x: 0, y: waterY + 2),
            colors: [
                (st.skyTop.cgColor(), 0),
                (st.skyMid.cgColor(), 0.54),
                (st.skyHor.cgColor(), 1.0),
            ]
        )

        // 2. 晨星 / 暮星 与 晓月 / 弯月
        if st.starA > 0.01 {
            cg.saveGState()
            for i in 0..<42 {
                let s = scene.stars[i]
                let sx = (s.dx + 0.5) * w
                let sy = ((s.dy + 0.5) * 0.45) * h
                let tw = 0.65 + 0.35 * sin(nowMs / 1500.0 + s.ph)
                cg.setAlpha(st.starA * s.a * tw)
                cg.setFillColor(RGBColor(255, 248, 238).cgColor())
                cg.addArc(
                    center: CGPoint(x: sx, y: sy), radius: s.r * 0.85, startAngle: 0, endAngle: .pi * 2,
                    clockwise: false)
                cg.fillPath()
            }
            cg.restoreGState()
        }

        let moonAlpha = max(dawnT * 0.22, duskT * 0.42)
        if moonAlpha > 0.01 {
            let mx = w * (0.82 - 0.64 * tNorm)
            let my = h * (0.16 + 0.04 * (1.0 - noonT))
            let moonTilt = ThinkingSkyPalette.lerp(-0.34, 0.34, ThinkingSkyPalette.smoothstep(0.35, 0.65, tNorm))
            cg.saveGState()
            cg.setAlpha(moonAlpha)
            cg.translateBy(x: mx, y: my)
            cg.rotate(by: moonTilt)
            drawSprite(sprites.crescentMoon, in: CGRect(x: -20, y: -20, width: 40, height: 40), cg: cg)
            cg.restoreGState()
        }

        // 3. 高空卷云丝与流云
        cg.saveGState()
        for c in scene.cirrus {
            let wrapped = (c.x + (nowMs / 1000.0) * c.sp).truncatingRemainder(dividingBy: 1.25)
            let cx = (wrapped - 0.12) * w
            let cy = c.y * h
            let cw = c.w * w
            cg.saveGState()
            cg.beginPath()
            cg.move(to: CGPoint(x: cx, y: cy))
            cg.addCurve(
                to: CGPoint(x: cx + cw, y: cy - 3),
                control1: CGPoint(x: cx + cw * 0.33, y: cy - c.amp + sin(nowMs / 6500.0 + c.ph) * 4),
                control2: CGPoint(x: cx + cw * 0.66, y: cy + c.amp * 0.6)
            )
            cg.setLineWidth(4)
            cg.replacePathWithStrokedPath()
            cg.clip()
            if let gradient = makeGradient(colors: [
                (st.cloudHi.cgColor(alpha: 0), 0),
                (st.cloudHi.cgColor(alpha: 0.24 + 0.16 * duskT), 0.5),
                (st.cloudHi.cgColor(alpha: 0), 1),
            ]) {
                cg.drawLinearGradient(
                    gradient,
                    start: CGPoint(x: cx, y: cy),
                    end: CGPoint(x: cx + cw, y: cy),
                    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                )
            }
            cg.restoreGState()
        }
        cg.restoreGState()

        let shadowDuskW = ThinkingSkyPalette.smoothstep(0.16, 0.80, duskT)
        let bodySunsetW = ThinkingSkyPalette.smoothstep(0.20, 0.86, duskT)
        let warmSunsetW = ThinkingSkyPalette.smoothstep(0.10, 0.76, duskT)

        cg.saveGState()
        for c in scene.clouds {
            let rawX = c.x + (nowMs / 1000.0) * c.sp + (pos - 2.0) * 0.006 * c.depth
            let wrapped = ((rawX.truncatingRemainder(dividingBy: 1.32)) + 1.32).truncatingRemainder(dividingBy: 1.32)
            let cx = (wrapped - 0.16) * w
            let cy = c.y * h
            let cw = c.w * w
            let ch = c.h * h
            let lx = fx - cx
            let ly = fy - cy
            let ld = max(1.0, hypot(lx, ly))
            let ux = lx / ld
            let uy = ly / ld
            let alphaBase = c.depth < 0.7 ? 0.36 : 0.46
            let dayBodySprite = c.depth < 0.7 ? sprites.puffCool : sprites.puffWhite

            for l in c.luffs {
                let px = cx + l.dx * cw
                let py = cy + l.dy * ch
                let pw = l.rx * cw
                let ph = l.ry * ch * 1.45

                let shadowAlpha = alphaBase * (0.36 + 0.24 * duskT) * breath
                let shadowRect = CGRect(x: px - ux * 8 - pw * 0.5, y: py - uy * 6 + 5 - ph * 0.5, width: pw, height: ph)
                if 1.0 - shadowDuskW > 0.004 {
                    cg.setAlpha(shadowAlpha * (1.0 - shadowDuskW))
                    drawSprite(sprites.puffShadow, in: shadowRect, cg: cg)
                }
                if shadowDuskW > 0.004 {
                    cg.setAlpha(shadowAlpha * shadowDuskW)
                    drawSprite(sprites.puffDuskShadow, in: shadowRect, cg: cg)
                }

                let bodyAlpha = alphaBase * 0.70 * breath
                let bodyRect = CGRect(x: px - pw * 0.5, y: py - ph * 0.5, width: pw, height: ph)
                if 1.0 - bodySunsetW > 0.004 {
                    cg.setAlpha(bodyAlpha * (1.0 - bodySunsetW))
                    drawSprite(dayBodySprite, in: bodyRect, cg: cg)
                }
                if bodySunsetW > 0.004 {
                    cg.setAlpha(bodyAlpha * bodySunsetW)
                    drawSprite(sprites.puffSunset, in: bodyRect, cg: cg)
                }

                let warmAlpha = (0.28 + 0.42 * max(noonT, duskT)) * alphaBase * breath
                let warmRect = CGRect(
                    x: px + ux * 9 - pw * 0.42, y: py + uy * 7 - ph * 0.42, width: pw * 0.84, height: ph * 0.84)
                if 1.0 - warmSunsetW > 0.004 {
                    cg.setAlpha(warmAlpha * (1.0 - warmSunsetW))
                    drawSprite(sprites.puffWarm, in: warmRect, cg: cg)
                }
                if warmSunsetW > 0.004 {
                    cg.setAlpha(warmAlpha * warmSunsetW)
                    drawSprite(sprites.puffSunset, in: warmRect, cg: cg)
                }
            }
        }
        cg.restoreGState()

        // 4. 曜阳、日晕与体积丁达尔光束
        let coreR = 11.0 + 6.0 * max(noonT * 0.5, duskT)
        cg.saveGState()
        cg.setBlendMode(.screen)
        bloom(
            cg: cg, x: fx, y: fy, r: 320 + 180 * duskT, rgb: st.sunGlow, a: (0.28 + 0.26 * max(noonT, duskT)) * breath)
        bloom(cg: cg, x: fx, y: fy, r: 130 + 90 * duskT, rgb: st.sunGlow, a: (0.46 + 0.28 * duskT) * breath)

        let rayStrength = 0.25 + 0.55 * max(noonT, duskT)
        for i in 0..<8 {
            let dir: Double = (i % 2 == 1) ? 1.0 : -1.0
            let ang = (Double(i) / 8.0) * 6.2832 + nowMs * 0.000016 * dir + sin(nowMs / 8000.0 + Double(i)) * 0.04
            let spread = 0.055 + 0.035 * sin(nowMs / 5200.0 + Double(i) * 1.4)
            let len = 240.0 + 280.0 * max(noonT, duskT)
            cg.saveGState()
            cg.beginPath()
            cg.move(to: CGPoint(x: fx, y: fy))
            cg.addLine(to: CGPoint(x: fx + cos(ang - spread) * len, y: fy + sin(ang - spread) * len))
            cg.addLine(to: CGPoint(x: fx + cos(ang + spread) * len, y: fy + sin(ang + spread) * len))
            cg.closePath()
            cg.clip()
            if let rg = makeGradient(colors: [
                (st.sunGlow.cgColor(alpha: 0.18 * rayStrength), 0),
                (st.sunGlow.cgColor(alpha: 0.06 * rayStrength), 0.5),
                (st.sunGlow.cgColor(alpha: 0), 1.0),
            ]) {
                cg.drawRadialGradient(
                    rg,
                    startCenter: CGPoint(x: fx, y: fy),
                    startRadius: 10,
                    endCenter: CGPoint(x: fx, y: fy),
                    endRadius: len,
                    options: [.drawsBeforeStartLocation]
                )
            }
            cg.restoreGState()
        }
        cg.restoreGState()

        let haloR = (88.0 + 42.0 * noonT) * scale
        if let hg = makeGradient(colors: [
            (st.sunGlow.cgColor(alpha: 0), 0),
            (st.sunGlow.cgColor(alpha: 0.12), 0.45),
            (RGBColor(196, 232, 255).cgColor(alpha: 0.07 * noonT), 0.72),
            (RGBColor(196, 232, 255).cgColor(alpha: 0), 1.0),
        ]) {
            cg.drawRadialGradient(
                hg,
                startCenter: CGPoint(x: fx, y: fy),
                startRadius: haloR * 0.86,
                endCenter: CGPoint(x: fx, y: fy),
                endRadius: haloR * 1.14,
                options: []
            )
        }

        if let sunCore = makeGradient(colors: [
            (RGBColor(255, 255, 250).cgColor(alpha: 1.0), 0),
            (st.sunGlow.cgColor(alpha: 0.92), 0.28),
            (st.sunGlow.cgColor(alpha: 0.34), 0.62),
            (st.sunGlow.cgColor(alpha: 0), 1.0),
        ]) {
            cg.drawRadialGradient(
                sunCore,
                startCenter: CGPoint(x: fx, y: fy),
                startRadius: 0,
                endCenter: CGPoint(x: fx, y: fy),
                endRadius: coreR * 3.1,
                options: [.drawsBeforeStartLocation]
            )
        }
        cg.setFillColor(RGBColor(255, 254, 250).cgColor())
        cg.addArc(
            center: CGPoint(x: fx, y: fy), radius: coreR * 0.65, startAngle: 0, endAngle: .pi * 2, clockwise: false)
        cg.fillPath()

        // 5. 远山 -> 山谷薄雾 -> 中峰 -> 近岸山峦与松林
        drawRidge(
            cg: cg, pts: scene.ridgeFar, w: w, h: h, waterY: waterY,
            topRgb: st.mFar, botRgb: .lerp(st.mFar, st.skyHor, 0.52),
            rimRgb: st.rim, rimAlpha: 0.14 + 0.22 * duskT, sunX: fx
        )

        let mistWarmW = ThinkingSkyPalette.smoothstep(0.15, 0.82, duskT)

        cg.saveGState()
        for m in scene.mists {
            let wrapped = (m.x + (nowMs / 1000.0) * m.sp).truncatingRemainder(dividingBy: 1.3)
            let mx = (wrapped - 0.15) * w
            let my = waterY - (0.055 + m.yOff) * h
            let mw = m.w * w
            let mh = m.h * h * 1.8
            let mistAlpha = st.mistA * 0.52 * breath
            let rect = CGRect(x: mx - mw / 2, y: my - mh / 2, width: mw, height: mh)
            if 1.0 - mistWarmW > 0.004 {
                cg.setAlpha(mistAlpha * (1.0 - mistWarmW))
                drawSprite(sprites.puffWhite, in: rect, cg: cg)
            }
            if mistWarmW > 0.004 {
                cg.setAlpha(mistAlpha * mistWarmW)
                drawSprite(sprites.puffWarm, in: rect, cg: cg)
            }
        }
        cg.restoreGState()

        drawRidge(
            cg: cg, pts: scene.ridgeMid, w: w, h: h, waterY: waterY,
            topRgb: st.mMid, botRgb: .lerp(st.mMid, st.skyHor, 0.26),
            rimRgb: st.rim, rimAlpha: 0.18 + 0.32 * duskT, sunX: fx
        )

        cg.saveGState()
        for i in stride(from: 0, to: scene.mists.count, by: 2) {
            let m = scene.mists[i]
            let wrapped = (1.0 - m.x + (nowMs / 1000.0) * m.sp * 0.8).truncatingRemainder(dividingBy: 1.3)
            let mx = (wrapped - 0.15) * w
            let my = waterY - (0.015 + m.yOff) * h
            let mw = m.w * w * 0.9
            let mh = m.h * h * 1.5
            let mistAlpha = st.mistA * 0.40 * breath
            let rect = CGRect(x: mx - mw / 2, y: my - mh / 2, width: mw, height: mh)
            if 1.0 - mistWarmW > 0.004 {
                cg.setAlpha(mistAlpha * (1.0 - mistWarmW))
                drawSprite(sprites.puffWhite, in: rect, cg: cg)
            }
            if mistWarmW > 0.004 {
                cg.setAlpha(mistAlpha * mistWarmW)
                drawSprite(sprites.puffWarm, in: rect, cg: cg)
            }
        }
        cg.restoreGState()

        drawRidge(
            cg: cg, pts: scene.ridgeNear, w: w, h: h, waterY: waterY,
            topRgb: st.mNear, botRgb: .lerp(st.mNear, st.waterBot, 0.18),
            rimRgb: st.rim, rimAlpha: 0.12 + 0.24 * duskT, sunX: fx
        )

        // 近岸松树剪影
        cg.saveGState()
        cg.setFillColor(st.mNear.cgColor())
        for p in scene.pines {
            let idx = Int(round(((p.x + 0.04) / 1.08) * Double(scene.ridgeNear.count - 1)))
            let pt = scene.ridgeNear[max(0, min(scene.ridgeNear.count - 1, idx))]
            let px = p.x * w
            let py = waterY - pt.y * h + 3
            let ph = p.h * scale
            cg.beginPath()
            cg.move(to: CGPoint(x: px, y: py - ph))
            cg.addLine(to: CGPoint(x: px - ph * 0.34, y: py))
            cg.addLine(to: CGPoint(x: px + ph * 0.34, y: py))
            cg.closePath()
            cg.fillPath()
        }
        cg.restoreGState()

        // 远山飞鸟
        cg.saveGState()
        cg.setStrokeColor(st.mNear.cgColor(alpha: 0.55))
        cg.setLineWidth(1.1)
        for b in scene.birds {
            let wrapped = (b.x + (nowMs / 1000.0) * 0.0035).truncatingRemainder(dividingBy: 1.12)
            let bx = (wrapped - 0.06) * w
            let by = b.y * h + sin(nowMs / 1400.0 + b.ph) * 5
            let flap = sin(nowMs / 260.0 + b.ph) * b.sz * 0.42
            cg.beginPath()
            cg.move(to: CGPoint(x: bx - b.sz, y: by + flap))
            cg.addQuadCurve(to: CGPoint(x: bx, y: by), control: CGPoint(x: bx - b.sz * 0.4, y: by - b.sz * 0.4))
            cg.addQuadCurve(
                to: CGPoint(x: bx + b.sz, y: by + flap), control: CGPoint(x: bx + b.sz * 0.4, y: by - b.sz * 0.4))
            cg.strokePath()
        }
        cg.restoreGState()

        // 6. 镜湖水天倒影与金色粼粼水波
        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: waterY, width: w, height: h - waterY),
            start: CGPoint(x: 0, y: waterY),
            end: CGPoint(x: 0, y: h),
            colors: [
                (st.waterTop.cgColor(), 0),
                (st.waterBot.cgColor(), 1),
            ]
        )

        cg.saveGState()
        cg.clip(to: CGRect(x: 0, y: waterY, width: w, height: h - waterY))

        cg.saveGState()
        cg.translateBy(x: 0, y: waterY * 2)
        cg.scaleBy(x: 1, y: -0.56)
        cg.setAlpha(0.24)
        drawRidge(
            cg: cg, pts: scene.ridgeFar, w: w, h: h, waterY: waterY, topRgb: st.mFar, botRgb: st.mFar, rimRgb: st.rim,
            rimAlpha: 0, sunX: fx)
        drawRidge(
            cg: cg, pts: scene.ridgeMid, w: w, h: h, waterY: waterY, topRgb: st.mMid, botRgb: st.mMid, rimRgb: st.rim,
            rimAlpha: 0, sunX: fx)
        drawRidge(
            cg: cg, pts: scene.ridgeNear, w: w, h: h, waterY: waterY, topRgb: st.mNear, botRgb: st.mNear,
            rimRgb: st.rim, rimAlpha: 0, sunX: fx)
        cg.restoreGState()

        // 日光水柱倒影与波光
        cg.setBlendMode(.screen)
        if let refG = makeGradient(colors: [
            (st.sunGlow.cgColor(alpha: 0.42 + 0.22 * duskT), 0),
            (st.sunGlow.cgColor(alpha: 0.14 + 0.12 * duskT), 0.45),
            (st.sunGlow.cgColor(alpha: 0), 1.0),
        ]) {
            cg.drawRadialGradient(
                refG,
                startCenter: CGPoint(x: fx, y: waterY + 20),
                startRadius: 6,
                endCenter: CGPoint(x: fx, y: waterY + (h - waterY) * 0.45),
                endRadius: max(1, (h - waterY) * 0.95),
                options: [.drawsBeforeStartLocation]
            )
        }

        for i in 0..<48 {
            let k = Double(i) / 47.0
            let ry = waterY + 5 + pow(k, 1.35) * (h - waterY - 12)
            let halfW = (12 + k * 76) * (0.55 + 0.45 * sin(nowMs / 1100.0 + Double(i) * 1.9))
            let rx = fx + sin(nowMs / 1800.0 + Double(i) * 2.3) * (6 + k * 24)
            let ra =
                (1.0 - k * 0.65)
                * (0.18 + 0.26 * max(noonT * 0.5, duskT))
                * (0.6 + 0.4 * sin(nowMs / 700.0 + Double(i) * 3.1))
            cg.setStrokeColor(st.sunGlow.cgColor(alpha: ra))
            cg.setLineWidth(1.0 + k * 1.6)
            cg.beginPath()
            cg.move(to: CGPoint(x: rx - halfW, y: ry))
            cg.addLine(to: CGPoint(x: rx + halfW, y: ry))
            cg.strokePath()
        }
        cg.restoreGState()

        // 水岸分界薄雾
        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: waterY - 10, width: w, height: 24),
            start: CGPoint(x: 0, y: waterY - 10),
            end: CGPoint(x: 0, y: waterY + 14),
            colors: [
                (st.skyHor.cgColor(alpha: 0), 0),
                (st.skyHor.cgColor(alpha: 0.26 + 0.16 * st.mistA), 0.5),
                (st.skyHor.cgColor(alpha: 0), 1),
            ]
        )

        // 逆光金尘
        cg.saveGState()
        let moteCnt = max(0, min(scene.motes.count, Int(round(52 * scale))))
        cg.setFillColor(st.sunGlow.cgColor())
        for i in 0..<moteCnt {
            let m = scene.motes[i]
            let ph = (nowMs / 18000.0 * m.sp + m.ph / 6.283).truncatingRemainder(dividingBy: 1.0)
            let env = sin(ph * .pi)
            let mx = ((m.x + ph * 0.03).truncatingRemainder(dividingBy: 1.0)) * w + sin(nowMs / 3200.0 + Double(i)) * 10
            let my = h * 0.86 - ph * h * 0.68
            let a = env * (0.08 + 0.20 * max(noonT * 0.6, duskT))
            cg.setAlpha(a)
            cg.addArc(
                center: CGPoint(x: mx, y: my), radius: m.r * 0.85, startAngle: 0, endAngle: .pi * 2, clockwise: false)
            cg.fillPath()
        }
        cg.restoreGState()

        // 底部微弱衬底渐变，保证无边框滑块文字清晰
        let scrimW = ThinkingSkyPalette.smoothstep(0.12, 0.72, duskT)
        let botColor = RGBColor.lerp(RGBColor(244, 240, 232), RGBColor(18, 14, 28), scrimW)
        let botAlpha = ThinkingSkyPalette.lerp(0.24, 0.36 + 0.28 * duskT, scrimW)
        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: h * 0.76, width: w, height: h * 0.24),
            start: CGPoint(x: 0, y: h * 0.76),
            end: CGPoint(x: 0, y: h),
            colors: [(botColor.cgColor(alpha: 0), 0), (botColor.cgColor(alpha: botAlpha), 1)]
        )
    }

    // MARK: - Night Scene: Street Lights Awakening

    private func paintNight(
        cg: CGContext,
        w: Double,
        h: Double,
        nowMs: Double,
        pos: Double,
        breath: Double,
        scale: Double,
        reduceMotion: Bool
    ) {
        let scene = ThinkingSkySceneData.shared
        let sprites = ThinkingSkySprites.shared
        let maxPos = Double(ChatThinkingChoice.maxLevelIndex)
        let tNorm = ThinkingSkyPalette.clamp(pos / maxPos, 0, 1)
        let vpX = w * 0.50
        let vpY = h * 0.44

        func groundY(_ z: Double) -> Double {
            vpY + (h - vpY) * pow(z, 1.25)
        }
        func roadHalf(_ z: Double) -> Double {
            w * (0.042 + 0.44 * pow(z, 1.25))
        }
        func sideHalf(_ z: Double) -> Double {
            w * (0.056 + 0.54 * pow(z, 1.25))
        }
        func roofY(_ z: Double, _ bh: Double) -> Double {
            vpY - h * bh * (0.14 + 0.86 * pow(z, 1.15))
        }
        func proj(_ side: Double, _ z: Double, _ bh: Double, _ v: Double) -> CGPoint {
            CGPoint(
                x: vpX + side * sideHalf(z),
                y: ThinkingSkyPalette.lerp(groundY(z), roofY(z, bh), v)
            )
        }

        // 1. 夜晚蓝调天幕与渐起的城市暖光天晕
        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: 0, width: w, height: vpY + 16),
            start: CGPoint(x: 0, y: 0),
            end: CGPoint(x: 0, y: vpY + 12),
            colors: [
                (RGBColor.lerp(RGBColor(5, 8, 18), RGBColor(9, 12, 26), tNorm).cgColor(), 0),
                (RGBColor.lerp(RGBColor(10, 15, 32), RGBColor(20, 22, 42), tNorm).cgColor(), 0.55),
                (RGBColor.lerp(RGBColor(18, 24, 44), RGBColor(54, 38, 48), tNorm).cgColor(), 1.0),
            ]
        )

        cg.saveGState()
        cg.setBlendMode(.screen)
        bloom(cg: cg, x: vpX, y: vpY, r: w * 0.42, rgb: RGBColor(255, 146, 86), a: (0.06 + 0.28 * tNorm) * breath)
        bloom(cg: cg, x: vpX, y: vpY - h * 0.04, r: w * 0.24, rgb: RGBColor(196, 118, 146), a: 0.04 + 0.12 * tNorm)
        cg.restoreGState()

        // 夜空微星与残月
        cg.saveGState()
        for st in scene.stars {
            let sx = (st.dx + 0.5) * w
            let sy = ((st.dy + 0.5) * 0.42) * h
            let tw = 0.72 + 0.28 * sin(nowMs / Double(1300 + st.layer * 240) + st.ph)
            cg.setAlpha(st.a * tw * (0.78 - 0.28 * tNorm))
            let starColor =
                st.spec == 0
                ? RGBColor(198, 221, 255)
                : (st.spec == 1 ? RGBColor(235, 241, 255) : RGBColor(255, 241, 210))
            cg.setFillColor(starColor.cgColor())
            cg.addArc(center: CGPoint(x: sx, y: sy), radius: st.r, startAngle: 0, endAngle: .pi * 2, clockwise: false)
            cg.fillPath()
        }
        cg.setAlpha(0.34 - 0.08 * tNorm)
        cg.translateBy(x: w * 0.34, y: h * 0.15)
        cg.rotate(by: -0.32)
        drawSprite(sprites.crescentMoon, in: CGRect(x: -18, y: -18, width: 36, height: 36), cg: cg)
        cg.restoreGState()

        // 夜空轻云
        cg.saveGState()
        for c in scene.clouds {
            let wrapped = (c.x + (nowMs / 1000.0) * c.sp * 0.5).truncatingRemainder(dividingBy: 1.3)
            let cx = (wrapped - 0.15) * w
            let cy = c.y * 0.72 * h
            let cw = c.w * w * 0.9
            let ch = c.h * h * 1.1
            cg.setAlpha(0.08 + 0.12 * tNorm)
            drawSprite(
                sprites.puffDuskShadow, in: CGRect(x: cx - cw / 2, y: cy - ch / 2, width: cw, height: ch), cg: cg)
            cg.setAlpha(0.03 + 0.09 * tNorm)
            drawSprite(
                sprites.puffWarm, in: CGRect(x: cx - cw * 0.4, y: cy - ch * 0.2, width: cw * 0.8, height: ch * 0.65),
                cg: cg)
        }
        cg.restoreGState()

        // 地平线以下全幅不透明夜色衬底，避免街区远端与建筑背后透出底层页面文字
        let horizonY = floor(vpY)
        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: horizonY, width: w, height: h - horizonY + 1),
            start: CGPoint(x: 0, y: horizonY),
            end: CGPoint(x: 0, y: h),
            colors: [
                (RGBColor(11, 15, 28).cgColor(), 0),
                (RGBColor(18, 21, 36).cgColor(), 1),
            ]
        )

        // 2. 远处城市天际线剪影
        cg.saveGState()
        for sk in scene.skyline {
            let sx = (sk.x - 0.5) * w * 1.1 + vpX
            let sw = sk.w * w
            let sh = sk.h * h
            cg.setFillColor(RGBColor(11, 15, 28).cgColor())
            cg.fill(CGRect(x: sx, y: vpY - sh, width: sw, height: sh + 4))
            for win in sk.wins {
                let lit = ThinkingSkyPalette.smoothstep(win.onAt - 0.08, win.onAt + 0.08, tNorm)
                if lit <= 0.02 { continue }
                cg.setFillColor(win.c.cgColor(alpha: 0.75 * lit))
                cg.fill(
                    CGRect(
                        x: sx + win.rx * sw,
                        y: vpY - sh * (1.0 - win.ry),
                        width: max(1.5, sw * 0.12),
                        height: 1.8
                    ))
            }
            if sk.beacon {
                let pulse = 0.35 + 0.65 * max(0, sin(nowMs / 700.0 + sk.x * 20))
                cg.setFillColor(RGBColor(255, 98, 84).cgColor(alpha: 0.55 * pulse))
                cg.addArc(
                    center: CGPoint(x: sx + sw * 0.5, y: vpY - sh - 2), radius: 1.5, startAngle: 0, endAngle: .pi * 2,
                    clockwise: false)
                cg.fillPath()
            }
        }
        cg.restoreGState()

        // 3. 湿润柏油路面与两侧人行道（zFar = 0 保持与天际线无缝衔接）
        let zNear = 1.08
        let zFar = 0.0
        let gyN = groundY(zNear)
        let gyF = groundY(zFar)
        let sN = sideHalf(zNear)
        let sF = sideHalf(zFar)
        let rN = roadHalf(zNear)
        let rF = roadHalf(zFar)

        cg.saveGState()
        cg.beginPath()
        cg.move(to: CGPoint(x: vpX - sF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + sF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + sN, y: gyN))
        cg.addLine(to: CGPoint(x: vpX - sN, y: gyN))
        cg.closePath()
        cg.clip()
        if let swG = makeGradient(colors: [
            (RGBColor(18, 21, 36).cgColor(), 0),
            (RGBColor(25, 27, 42).cgColor(), 1),
        ]) {
            cg.drawLinearGradient(
                swG, start: CGPoint(x: 0, y: gyF), end: CGPoint(x: 0, y: h),
                options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        }
        cg.restoreGState()

        cg.saveGState()
        cg.beginPath()
        cg.move(to: CGPoint(x: vpX - rF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + rF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + rN, y: gyN))
        cg.addLine(to: CGPoint(x: vpX - rN, y: gyN))
        cg.closePath()
        cg.clip()
        if let rdG = makeGradient(colors: [
            (RGBColor(9, 12, 22).cgColor(), 0),
            (RGBColor(13, 16, 27).cgColor(), 0.5),
            (RGBColor(20, 23, 36).cgColor(), 1),
        ]) {
            cg.drawLinearGradient(
                rdG, start: CGPoint(x: 0, y: gyF), end: CGPoint(x: 0, y: h),
                options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        }
        cg.restoreGState()

        // 路缘石高光线与虚线中线
        cg.setStrokeColor(RGBColor(138, 162, 210).cgColor(alpha: 0.12 + 0.18 * tNorm))
        cg.setLineWidth(1.0)
        cg.beginPath()
        cg.move(to: CGPoint(x: vpX - rF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX - rN, y: gyN))
        cg.move(to: CGPoint(x: vpX + rF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + rN, y: gyN))
        cg.strokePath()

        cg.saveGState()
        cg.setStrokeColor(RGBColor(218, 214, 200).cgColor(alpha: 0.09 + 0.10 * tNorm))
        cg.setLineWidth(1.4)
        cg.setLineDash(phase: 0, lengths: [12, 18])
        cg.beginPath()
        cg.move(to: CGPoint(x: vpX, y: gyF + 6))
        cg.addLine(to: CGPoint(x: vpX, y: gyN))
        cg.strokePath()
        cg.restoreGState()

        // 4. 两侧透视街区建筑、亮灯窗户、底层橱窗与招牌灯笼
        var activeReflections: [ActiveReflection] = []
        for bay in scene.bays {
            let p00 = proj(bay.side, bay.z0, bay.bh, 0)
            let p10 = proj(bay.side, bay.z1, bay.bh, 0)
            let p11 = proj(bay.side, bay.z1, bay.bh, 1)
            let p01 = proj(bay.side, bay.z0, bay.bh, 1)

            cg.saveGState()
            cg.beginPath()
            cg.move(to: p00)
            cg.addLine(to: p10)
            cg.addLine(to: p11)
            cg.addLine(to: p01)
            cg.closePath()
            cg.clip()
            let cTop = bay.shade + tNorm * 5.0
            if let fg = makeGradient(colors: [
                (RGBColor(cTop, cTop + 2, cTop + 12).cgColor(), 0),
                (RGBColor(cTop + 5, cTop + 6, cTop + 16).cgColor(), 1),
            ]) {
                cg.drawLinearGradient(
                    fg,
                    start: CGPoint(x: p00.x, y: p11.y),
                    end: CGPoint(x: p10.x, y: p10.y),
                    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                )
            }
            cg.restoreGState()

            // 建筑轮廓微光
            cg.setStrokeColor(RGBColor(130, 154, 210).cgColor(alpha: 0.08 + 0.14 * tNorm))
            cg.setLineWidth(0.9)
            cg.beginPath()
            cg.move(to: p00)
            cg.addLine(to: p01)
            cg.addLine(to: p11)
            cg.strokePath()

            // 楼上窗户
            for wItem in bay.windows {
                let zA = ThinkingSkyPalette.lerp(bay.z0, bay.z1, wItem.u0)
                let zB = ThinkingSkyPalette.lerp(bay.z0, bay.z1, wItem.u1)
                let q0 = proj(bay.side, zA, bay.bh, wItem.v0)
                let q1 = proj(bay.side, zB, bay.bh, wItem.v0)
                let q2 = proj(bay.side, zB, bay.bh, wItem.v1)
                let q3 = proj(bay.side, zA, bay.bh, wItem.v1)
                let lit = ThinkingSkyPalette.smoothstep(wItem.onAt - 0.10, wItem.onAt + 0.11, tNorm)

                let fill = RGBColor.lerp(RGBColor(16, 20, 34), wItem.c, lit)
                    .cgColor(alpha: ThinkingSkyPalette.lerp(0.82, 1.0, lit))
                cg.setFillColor(fill)
                cg.beginPath()
                cg.move(to: q0)
                cg.addLine(to: q1)
                cg.addLine(to: q2)
                cg.addLine(to: q3)
                cg.closePath()
                cg.fillPath()

                let winGlow = ThinkingSkyPalette.smoothstep(0.06, 1.0, lit)
                if winGlow > 0.005 {
                    let wx = (q0.x + q2.x) * 0.5
                    let wy = (q0.y + q2.y) * 0.5
                    let wr = max(8.0, abs(q1.x - q0.x) * 2.2)
                    cg.saveGState()
                    cg.setBlendMode(.screen)
                    bloom(cg: cg, x: wx, y: wy, r: wr, rgb: wItem.c, a: 0.22 * winGlow)
                    cg.restoreGState()
                }
            }

            // 底层商铺橱窗
            let sh = bay.shop
            let shLit = ThinkingSkyPalette.smoothstep(sh.onAt - 0.11, sh.onAt + 0.12, tNorm)
            let zA = ThinkingSkyPalette.lerp(bay.z0, bay.z1, sh.u0)
            let zB = ThinkingSkyPalette.lerp(bay.z0, bay.z1, sh.u1)
            let q0 = proj(bay.side, zA, bay.bh, sh.v0)
            let q1 = proj(bay.side, zB, bay.bh, sh.v0)
            let q2 = proj(bay.side, zB, bay.bh, sh.v1)
            let q3 = proj(bay.side, zA, bay.bh, sh.v1)

            cg.setFillColor(
                RGBColor.lerp(RGBColor(14, 17, 28), sh.c, shLit)
                    .cgColor(alpha: ThinkingSkyPalette.lerp(0.85, 0.98, shLit))
            )
            cg.beginPath()
            cg.move(to: q0)
            cg.addLine(to: q1)
            cg.addLine(to: q2)
            cg.addLine(to: q3)
            cg.closePath()
            cg.fillPath()

            cg.setStrokeColor(RGBColor(8, 10, 18).cgColor(alpha: 0.9))
            cg.setLineWidth(max(1.5, 3.0 * ThinkingSkyPalette.lerp(bay.z0, bay.z1, 0.5)))
            cg.beginPath()
            cg.move(to: q3)
            cg.addLine(to: q2)
            cg.strokePath()

            let spill = ThinkingSkyPalette.smoothstep(0.02, 1.0, shLit)
            if spill > 0.005 {
                let zMid = ThinkingSkyPalette.lerp(bay.z0, bay.z1, 0.5)
                let cx = (q0.x + q1.x) * 0.5
                let cy = (q0.y + q2.y) * 0.5
                let spillR = max(18.0, abs(q1.x - q0.x) * 1.4)
                cg.saveGState()
                cg.setBlendMode(.screen)
                bloom(cg: cg, x: cx, y: cy, r: spillR, rgb: sh.c, a: 0.32 * spill)
                bloom(
                    cg: cg, x: cx - bay.side * spillR * 0.28, y: Double(q0.y) + 4, r: spillR * 0.85, rgb: sh.c,
                    a: 0.20 * spill)
                cg.restoreGState()

                activeReflections.append(
                    ActiveReflection(
                        x: vpX + bay.side * roadHalf(zMid) * 1.02,
                        y: groundY(zMid),
                        z: zMid,
                        c: sh.c,
                        a: spill * 0.42
                    ))
            }

            // 悬挑灯箱 / 暖灯笼
            if let sg = bay.sign {
                let sgLit = ThinkingSkyPalette.smoothstep(sg.onAt - 0.10, sg.onAt + 0.11, tNorm)
                let sz = ThinkingSkyPalette.lerp(bay.z0, bay.z1, sg.u)
                let ptB = proj(bay.side, sz, bay.bh, sg.v0)
                let ptT = proj(bay.side, sz, bay.bh, sg.v1)
                let sway = reduceMotion ? 0.0 : (sin(nowMs / 1800.0 + sg.ph) * 2.2 * sz)
                let sx = Double(ptB.x) - bay.side * (10 + 16 * sz) + sway
                let boxW = max(2.2, 6.5 * sz)
                let boxH = max(5.0, abs(Double(ptB.y - ptT.y)) * 0.72)
                let sy = Double(ptB.y + ptT.y) * 0.5

                cg.setStrokeColor(RGBColor(26, 30, 44).cgColor(alpha: 0.9))
                cg.setLineWidth(max(0.8, 1.4 * sz))
                cg.beginPath()
                cg.move(to: CGPoint(x: Double(ptT.x), y: sy - boxH * 0.35))
                cg.addLine(to: CGPoint(x: sx, y: sy - boxH * 0.35))
                cg.strokePath()

                cg.setFillColor(RGBColor.lerp(RGBColor(25, 29, 42), sg.c, sgLit).cgColor())
                cg.fill(CGRect(x: sx - boxW / 2, y: sy - boxH / 2, width: boxW, height: boxH))

                let signGlow = ThinkingSkyPalette.smoothstep(0.02, 1.0, sgLit)
                if signGlow > 0.005 {
                    cg.saveGState()
                    cg.setBlendMode(.screen)
                    bloom(cg: cg, x: sx, y: sy, r: 18 + 26 * sz, rgb: sg.c, a: 0.42 * signGlow)
                    cg.restoreGState()
                    activeReflections.append(
                        ActiveReflection(
                            x: sx, y: groundY(sz), z: sz, c: sg.c, a: signGlow * 0.34
                        ))
                }
            }
        }

        // 5. 横跨街道的架空电线
        cg.saveGState()
        for wz in scene.wires {
            let pL = proj(-1, wz, 0.32, 0.88)
            let pR = proj(1, wz, 0.32, 0.88)
            let sag = 10.0 + 26.0 * wz
            cg.setStrokeColor(RGBColor(130, 148, 188).cgColor(alpha: 0.09 + 0.16 * tNorm))
            cg.setLineWidth(0.7 + wz * 0.5)
            cg.beginPath()
            cg.move(to: pL)
            cg.addQuadCurve(
                to: pR,
                control: CGPoint(x: Double(pL.x + pR.x) * 0.5, y: Double(pL.y + pR.y) * 0.5 + sag)
            )
            cg.strokePath()
        }
        cg.restoreGState()

        // 6. 湿润路面的镜面灯光倒影（垂直拉伸的柔光晕，绝不用生硬矩形）
        cg.saveGState()
        cg.beginPath()
        cg.move(to: CGPoint(x: vpX - sF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + sF, y: gyF))
        cg.addLine(to: CGPoint(x: vpX + sN, y: gyN))
        cg.addLine(to: CGPoint(x: vpX - sN, y: gyN))
        cg.closePath()
        cg.clip()

        cg.setBlendMode(.screen)
        for ref in activeReflections {
            let len = (28 + 100 * ref.z) * (0.7 + 0.3 * tNorm)
            let rw = 10 + 24 * ref.z
            cg.saveGState()
            cg.translateBy(x: ref.x, y: ref.y + len * 0.42)
            cg.scaleBy(x: 1, y: (len * 0.62) / (rw * 0.75))
            bloom(cg: cg, x: 0, y: 0, r: rw * 0.75, rgb: ref.c, a: ref.a * 0.82)
            cg.restoreGState()
        }

        for lamp in scene.lamps {
            let lit = ThinkingSkyPalette.smoothstep(lamp.onAt - 0.12, lamp.onAt + 0.12, tNorm)
            let refLit = ThinkingSkyPalette.smoothstep(0.01, 1.0, lit)
            if refLit <= 0.005 { continue }
            let baseX = vpX + lamp.side * roadHalf(lamp.z)
            let baseY = groundY(lamp.z)
            let headX = baseX - lamp.side * (8 + 26 * lamp.z)
            let refLen = 40 + 145 * lamp.z
            let refW = 12 + 32 * lamp.z
            cg.saveGState()
            cg.translateBy(x: headX, y: baseY + refLen * 0.44)
            cg.scaleBy(x: 1, y: (refLen * 0.62) / (refW * 0.75))
            bloom(cg: cg, x: 0, y: 0, r: refW * 0.75, rgb: RGBColor(255, 206, 134), a: 0.50 * refLit)
            cg.restoreGState()
        }

        for rp in scene.ripples {
            let ry = groundY(rp.z)
            let rw = roadHalf(rp.z) * rp.w * 2
            let rx = vpX + rp.ox * roadHalf(rp.z) + sin(nowMs / 1900.0 + rp.ph) * 4 * rp.z
            let ra = (0.04 + 0.18 * tNorm) * (0.6 + 0.4 * sin(nowMs / 950.0 + rp.ph))
            cg.setStrokeColor(RGBColor(255, 224, 174).cgColor(alpha: ra))
            cg.setLineWidth(0.7 + rp.z * 1.1)
            cg.beginPath()
            cg.move(to: CGPoint(x: rx - rw / 2, y: ry))
            cg.addLine(to: CGPoint(x: rx + rw / 2, y: ry))
            cg.strokePath()
        }
        cg.restoreGState()

        // 7. 透视路灯依次亮起与体积光锥
        for lamp in scene.lamps {
            let z = lamp.z
            let baseX = vpX + lamp.side * roadHalf(z)
            let baseY = groundY(z)
            let poleH = h * (0.05 + 0.27 * pow(z, 1.12))
            let headX = baseX - lamp.side * (8 + 26 * z)
            let headY = baseY - poleH
            let lit = ThinkingSkyPalette.smoothstep(lamp.onAt - 0.12, lamp.onAt + 0.12, tNorm)

            cg.setStrokeColor(RGBColor(20, 24, 36).cgColor())
            cg.setLineWidth(max(1.2, 3.2 * z))
            cg.beginPath()
            cg.move(to: CGPoint(x: baseX, y: baseY))
            cg.addLine(to: CGPoint(x: baseX, y: headY + poleH * 0.14))
            cg.addQuadCurve(to: CGPoint(x: headX, y: headY), control: CGPoint(x: baseX, y: headY))
            cg.strokePath()

            cg.setFillColor(RGBColor(32, 38, 56).cgColor())
            cg.addArc(
                center: CGPoint(x: headX, y: headY), radius: max(1.2, 2.6 * z), startAngle: 0, endAngle: .pi * 2,
                clockwise: false)
            cg.fillPath()

            if lit > 0.003 {
                cg.saveGState()
                cg.setBlendMode(.screen)
                let coneSpan = 26 + 92 * z

                cg.saveGState()
                cg.beginPath()
                cg.move(to: CGPoint(x: headX - 3 * z, y: headY))
                cg.addLine(to: CGPoint(x: headX + 3 * z, y: headY))
                cg.addLine(to: CGPoint(x: headX + coneSpan, y: baseY + 10))
                cg.addLine(to: CGPoint(x: headX - coneSpan, y: baseY + 10))
                cg.closePath()
                cg.clip()
                if let coneG = makeGradient(colors: [
                    (RGBColor(255, 232, 178).cgColor(alpha: 0.34 * lit), 0),
                    (RGBColor(255, 194, 116).cgColor(alpha: 0.12 * lit), 0.55),
                    (RGBColor(255, 174, 94).cgColor(alpha: 0), 1.0),
                ]) {
                    cg.drawLinearGradient(
                        coneG,
                        start: CGPoint(x: headX, y: headY),
                        end: CGPoint(x: headX, y: baseY + 12),
                        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                    )
                }
                cg.restoreGState()

                bloom(cg: cg, x: headX, y: headY, r: 18 + 52 * z, rgb: RGBColor(255, 206, 134), a: 0.48 * lit * breath)
                cg.setFillColor(RGBColor(255, 250, 234).cgColor(alpha: 0.95 * lit))
                cg.addArc(
                    center: CGPoint(x: headX, y: headY), radius: max(1.5, 3.4 * z), startAngle: 0, endAngle: .pi * 2,
                    clockwise: false)
                cg.fillPath()

                let flare = ThinkingSkyPalette.smoothstep(0.38, 0.94, lit)
                if flare > 0.005 && z > 0.45 {
                    cg.setAlpha(0.42 * flare)
                    let sp = (12 + 16 * z) * scale
                    drawSprite(
                        sprites.spikeSprite, in: CGRect(x: headX - sp, y: headY - sp, width: sp * 2, height: sp * 2),
                        cg: cg)
                }
                cg.restoreGState()
            }
        }

        // 8. 柔焦暖光斑与街灯下浮尘
        cg.saveGState()
        cg.setBlendMode(.plusLighter)
        for bk in scene.bokeh {
            let vis = ThinkingSkyPalette.smoothstep(bk.onAt - 0.10, bk.onAt + 0.15, tNorm)
            if vis <= 0.005 { continue }
            let tw = 0.65 + 0.35 * sin(nowMs / 3200.0 + bk.ph)
            bloom(cg: cg, x: bk.x * w, y: bk.y * h, r: bk.r, rgb: bk.c, a: 0.09 * vis * tw)
        }
        let moteCnt = max(0, min(scene.motes.count, Int(round(42 * scale))))
        cg.setFillColor(RGBColor(255, 226, 180).cgColor())
        for i in 0..<moteCnt {
            let m = scene.motes[i]
            let ph = (nowMs / 15000.0 * m.sp + m.ph / 6.283).truncatingRemainder(dividingBy: 1.0)
            let env = sin(ph * .pi)
            let mx = m.x * w + sin(nowMs / 2800.0 + Double(i)) * 10
            let my = h * 0.88 - ph * h * 0.56
            cg.setAlpha(env * (0.04 + 0.18 * tNorm))
            cg.addArc(
                center: CGPoint(x: mx, y: my), radius: m.r * 0.85, startAngle: 0, endAngle: .pi * 2, clockwise: false)
            cg.fillPath()
        }
        cg.restoreGState()

        // 9. 边缘暗角与底部微压暗
        if let vg = makeGradient(colors: [
            (RGBColor(0, 0, 0).cgColor(alpha: 0), 0),
            (RGBColor(0, 0, 0).cgColor(alpha: 0.38), 1.0),
        ]) {
            cg.drawRadialGradient(
                vg,
                startCenter: CGPoint(x: w / 2, y: h / 2),
                startRadius: h * 0.34,
                endCenter: CGPoint(x: w / 2, y: h / 2),
                endRadius: w * 0.75,
                options: [.drawsAfterEndLocation]
            )
        }

        fillLinearGradient(
            in: cg,
            rect: CGRect(x: 0, y: h * 0.78, width: w, height: h * 0.22),
            start: CGPoint(x: 0, y: h * 0.78),
            end: CGPoint(x: 0, y: h),
            colors: [
                (RGBColor(6, 7, 14).cgColor(alpha: 0), 0),
                (RGBColor(6, 7, 14).cgColor(alpha: 0.64), 1.0),
            ]
        )
    }
}
