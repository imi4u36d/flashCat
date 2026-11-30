// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import QuartzCore
import SwiftUI

// MARK: - Window Titlebar Immersion Bridge

struct TitlebarImmersionBridge: NSViewRepresentable {
    let isImmersed: Bool
    let reduceMotion: Bool

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeNSView(context: Context) -> NSView {
        let view = WindowObserverView(frame: .zero)
        view.isHidden = true
        view.onWindowChanged = { [weak coordinator = context.coordinator] window in
            coordinator?.attach(window: window)
        }
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        context.coordinator.reduceMotion = reduceMotion
        context.coordinator.setImmersed(isImmersed, window: nsView.window)
    }

    static func dismantleNSView(_ nsView: NSView, coordinator: Coordinator) {
        coordinator.restoreImmediate()
    }

    private final class WindowObserverView: NSView {
        var onWindowChanged: ((NSWindow?) -> Void)?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            onWindowChanged?(window)
        }
    }

    @MainActor
    final class Coordinator {
        var reduceMotion = false
        private weak var observedWindow: NSWindow?
        private var targetImmersed = false
        private var isCurrentlyApplied = false
        private var hiddenViews: [WeakViewBox] = []

        private struct WeakViewBox {
            weak var view: NSView?
        }

        deinit {
            let views = hiddenViews.compactMap(\.view)
            Task { @MainActor in
                for view in views {
                    view.isHidden = false
                    view.alphaValue = 1
                }
            }
        }

        func attach(window: NSWindow?) {
            observedWindow = window
            if targetImmersed, let window {
                applyImmersion(true, in: window)
            }
        }

        func setImmersed(_ immersed: Bool, window: NSWindow?) {
            if let window { observedWindow = window }
            targetImmersed = immersed

            guard let activeWindow = window ?? observedWindow else { return }
            if immersed {
                applyImmersion(true, in: activeWindow)
            } else if isCurrentlyApplied {
                applyImmersion(false, in: activeWindow)
            }
        }

        func restoreImmediate() {
            targetImmersed = false
            isCurrentlyApplied = false
            for box in hiddenViews {
                box.view?.isHidden = false
                box.view?.alphaValue = 1
            }
            hiddenViews.removeAll()
        }

        private func applyImmersion(_ immersed: Bool, in window: NSWindow) {
            if immersed {
                let containers = Self.chromeContainers(in: window)
                guard !containers.isEmpty else { return }
                let alreadyHidden =
                    isCurrentlyApplied
                    && containers.allSatisfy { candidate in
                        hiddenViews.contains { $0.view === candidate }
                    }
                if alreadyHidden { return }

                isCurrentlyApplied = true
                for container in containers where !hiddenViews.contains(where: { $0.view === container }) {
                    hiddenViews.append(WeakViewBox(view: container))
                }

                if reduceMotion {
                    for container in containers {
                        container.alphaValue = 0
                        container.isHidden = true
                    }
                } else {
                    NSAnimationContext.runAnimationGroup { ctx in
                        ctx.duration = 0.18
                        for container in containers {
                            container.animator().alphaValue = 0
                        }
                    } completionHandler: { [weak self] in
                        Task { @MainActor in
                            guard let self, self.targetImmersed else { return }
                            for box in self.hiddenViews {
                                box.view?.isHidden = true
                            }
                        }
                    }
                }
            } else {
                isCurrentlyApplied = false
                let targets = hiddenViews.compactMap(\.view)
                hiddenViews.removeAll()
                guard !targets.isEmpty else { return }

                for container in targets {
                    container.isHidden = false
                }
                if reduceMotion {
                    for container in targets {
                        container.alphaValue = 1
                    }
                } else {
                    NSAnimationContext.runAnimationGroup { ctx in
                        ctx.duration = 0.24
                        for container in targets {
                            container.animator().alphaValue = 1
                        }
                    }
                }
            }
        }

        static func chromeContainers(in window: NSWindow) -> [NSView] {
            guard let contentView = window.contentView,
                let themeFrame = contentView.superview
            else { return [] }

            var found: [NSView] = []
            func addTopLevelChild(containing descendant: NSView?) {
                var current = descendant
                while let view = current {
                    if view.superview === themeFrame {
                        if view !== contentView, !found.contains(where: { $0 === view }) {
                            found.append(view)
                        }
                        return
                    }
                    current = view.superview
                }
            }

            // 1. 交通灯按钮所在容器（NSTitlebarContainerView）
            addTopLevelChild(containing: window.standardWindowButton(.closeButton))
            addTopLevelChild(containing: window.standardWindowButton(.miniaturizeButton))
            addTopLevelChild(containing: window.standardWindowButton(.zoomButton))

            // 2. 工具栏所有 item 所在容器（覆盖 macOS 26 独立工具栏 / 玻璃层）
            if let items = window.toolbar?.items {
                for item in items {
                    addTopLevelChild(containing: item.view)
                    if let group = item as? NSToolbarItemGroup {
                        for sub in group.subitems {
                            addTopLevelChild(containing: sub.view)
                        }
                    }
                }
            }

            // 3. 标题栏附属视图容器
            for accessory in window.titlebarAccessoryViewControllers {
                addTopLevelChild(containing: accessory.view)
            }

            // 4. 兜底匹配 themeFrame 下任何 Titlebar / Toolbar 容器
            for subview in themeFrame.subviews where subview !== contentView {
                let name = NSStringFromClass(type(of: subview))
                if name.localizedCaseInsensitiveContains("titlebar")
                    || name.localizedCaseInsensitiveContains("toolbar")
                {
                    if !found.contains(where: { $0 === subview }) {
                        found.append(subview)
                    }
                }
            }
            return found
        }
    }
}

// MARK: - Full-Window Overlay

struct ThinkingSkyOverlay: View {
    @ObservedObject var controller: ThinkingSkyController

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var overlayFocused: Bool

    @State private var engine = ThinkingSkyEngine()
    @State private var trackFrame: CGRect = .zero
    @State private var windowSize: CGSize = CGSize(width: 1120, height: 720)
    @State private var hoveringTrack = false

    private var isDark: Bool { colorScheme == .dark }
    private var maxPos: Double { Double(ChatThinkingChoice.maxLevelIndex) }

    var body: some View {
        TimelineView(.animation(paused: reduceMotion && controller.phase == .idle)) { timeline in
            let _ = timeline.date
            let now = CACurrentMediaTime()
            let displayPos = controller.displayPos(at: now, reduceMotion: reduceMotion)

            ZStack(alignment: .bottom) {
                // 1. 全窗天空 / 夜街画布
                Canvas { context, size in
                    let revealK = computeRevealK(now: now)
                    let origin =
                        controller.chipOrigin
                        ?? CGPoint(x: size.width * 0.72, y: size.height - 48)
                    engine.stepPhysics(
                        now: now,
                        size: size,
                        targetPos: displayPos,
                        isDragging: controller.isDragging,
                        pointer: controller.dragPointer,
                        isDark: isDark,
                        reduceMotion: reduceMotion
                    )
                    context.withCGContext { cg in
                        engine.draw(
                            in: cg,
                            size: size,
                            now: now,
                            revealK: revealK,
                            origin: origin,
                            isDark: isDark,
                            reduceMotion: reduceMotion
                        )
                    }
                }
                .allowsHitTesting(false)

                // 2. 全窗可拖动画布热区（与底部滑轨 1:1 水平映射）
                Color.clear
                    .contentShape(Rectangle())
                    .gesture(skyDragGesture)
                    .allowsHitTesting(controller.phase == .idle)

                // 3. 融入背景的底部无框滑块与完成按钮（与画布同帧驱动）
                bottomControls(displayPos: displayPos)
                    .padding(.horizontal, 36)
                    .padding(.bottom, 18)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background {
            GeometryReader { geo in
                Color.clear
                    .onAppear { windowSize = geo.size }
                    .onChange(of: geo.size) { _, newSize in
                        if abs(windowSize.width - newSize.width) > 0.5
                            || abs(windowSize.height - newSize.height) > 0.5
                        {
                            windowSize = newSize
                        }
                    }
            }
        }
        .ignoresSafeArea()
        .focusable()
        .focusEffectDisabled()
        .focused($overlayFocused)
        .onKeyPress { press in
            handleKeyPress(press)
        }
        .onAppear {
            engine.resetForOpen(pos: controller.pos)
            overlayFocused = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 50_000_000)
                if controller.isImmersed {
                    overlayFocused = true
                }
            }
        }
        .onChange(of: reduceMotion) { _, reduced in
            if !reduced {
                engine.resetFrameClock()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(L10n.t("思考等级"))
    }

    // MARK: - Bottom Integrated Slider Bar

    private func bottomControls(displayPos: Double) -> some View {
        let stops = ThinkingSkyPalette.rampRGB(at: displayPos, isDark: isDark)
        let rampColors = stops.map { $0.swiftUIColor() }
        let thumbGlowColor = stops[4].swiftUIColor()
        let t = ThinkingSkyPalette.clamp(displayPos / maxPos, 0, 1)
        let duskBlend = isDark ? 1.0 : ThinkingSkyPalette.smoothstep(0.42, 0.78, t)

        return HStack(alignment: .bottom, spacing: 22) {
            VStack(spacing: 2) {
                dragTrack(
                    displayPos: displayPos,
                    t: t,
                    duskBlend: duskBlend,
                    rampColors: rampColors,
                    thumbGlowColor: thumbGlowColor
                )

                levelLabels(
                    displayPos: displayPos,
                    duskBlend: duskBlend,
                    thumbGlowColor: thumbGlowColor
                )
            }
            .frame(maxWidth: .infinity)

            doneButton(duskBlend: duskBlend)
                .padding(.bottom, 18)
        }
        .frame(maxWidth: 820)
        .opacity(controller.isUIVisible ? 1 : 0)
        .offset(y: controller.isUIVisible ? 0 : 10)
        .animation(
            reduceMotion ? nil : .timingCurve(0.2, 0, 0, 1, duration: 0.30),
            value: controller.isUIVisible
        )
        .allowsHitTesting(controller.isUIVisible)
    }

    private func dragTrack(
        displayPos: Double,
        t: Double,
        duskBlend: Double,
        rampColors: [Color],
        thumbGlowColor: Color
    ) -> some View {
        GeometryReader { geo in
            let w = max(1.0, geo.size.width)
            let thumbCenterX = w * CGFloat(t)
            let grooveCenterY = geo.size.height - 15.5
            let isThumbActive = hoveringTrack || controller.isDragging
            let thumbScale: CGFloat = isThumbActive ? 1.22 : 1.0

            let grooveColor = RGBColor.lerp(
                RGBColor(34, 28, 22),
                RGBColor(255, 255, 255),
                duskBlend
            ).swiftUIColor(alpha: ThinkingSkyPalette.lerp(0.16, 0.18, duskBlend))

            let thumbMid = RGBColor.lerp(
                RGBColor(255, 253, 249),
                RGBColor(251, 243, 230),
                duskBlend
            ).swiftUIColor()
            let thumbEdge = RGBColor.lerp(
                RGBColor(241, 230, 214),
                RGBColor(233, 217, 196),
                duskBlend
            ).swiftUIColor()
            let thumbDrop = RGBColor.lerp(
                RGBColor(48, 34, 16),
                RGBColor(0, 0, 0),
                duskBlend
            ).swiftUIColor(alpha: ThinkingSkyPalette.lerp(0.24, 0.48, duskBlend))

            ZStack(alignment: .topLeading) {
                // 3pt 细滑槽
                Capsule()
                    .fill(grooveColor)
                    .frame(width: w, height: 3)
                    .overlay(alignment: .leading) {
                        Capsule()
                            .fill(
                                LinearGradient(
                                    colors: rampColors,
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                            )
                            .frame(width: max(0, thumbCenterX), height: 3)
                            .shadow(
                                color: thumbGlowColor.opacity(ThinkingSkyPalette.lerp(0.34, 0.55, duskBlend)),
                                radius: 6,
                                x: 0,
                                y: 0
                            )
                    }
                    .position(x: w / 2, y: grooveCenterY)

                // 5 档刻度节点（随滑块距离平滑显现）
                ForEach(0...ChatThinkingChoice.maxLevelIndex, id: \.self) { i in
                    let nodeVis = ThinkingSkyPalette.smoothstep(0.05, 0.24, abs(displayPos - Double(i)))
                    let onWeight = ThinkingSkyPalette.smoothstep(Double(i) - 0.35, Double(i) + 0.15, displayPos)
                    let nodeRGB = RGBColor.lerp(
                        RGBColor(34, 28, 22),
                        RGBColor(255, 255, 255),
                        duskBlend
                    )
                    let nodeAlpha = ThinkingSkyPalette.lerp(
                        ThinkingSkyPalette.lerp(0.24, 0.72, onWeight),
                        ThinkingSkyPalette.lerp(0.30, 0.90, onWeight),
                        duskBlend
                    )

                    Circle()
                        .fill(nodeRGB.swiftUIColor(alpha: nodeAlpha))
                        .frame(width: 5, height: 5)
                        .scaleEffect(0.6 + 0.4 * nodeVis)
                        .opacity(nodeVis)
                        .position(
                            x: w * CGFloat(Double(i) / maxPos),
                            y: grooveCenterY
                        )
                }

                // 16pt 珍珠流光拇指
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [Color.white, thumbMid, thumbEdge],
                            center: UnitPoint(x: 0.38, y: 0.35),
                            startRadius: 0,
                            endRadius: 9
                        )
                    )
                    .frame(width: 16, height: 16)
                    .overlay {
                        let ringAlpha = (1.0 - duskBlend) * (isThumbActive ? 0.48 : 0.38)
                        if ringAlpha > 0.004 {
                            Circle()
                                .strokeBorder(
                                    Color(red: 140 / 255, green: 98 / 255, blue: 46 / 255)
                                        .opacity(ringAlpha),
                                    lineWidth: 1
                                )
                        }
                    }
                    .shadow(
                        color: thumbGlowColor.opacity(
                            ThinkingSkyPalette.lerp(
                                isThumbActive ? 0.24 : 0.18,
                                isThumbActive ? 0.75 : 0.58,
                                duskBlend
                            )
                        ),
                        radius: isThumbActive ? 12 : 9,
                        x: 0,
                        y: 0
                    )
                    .shadow(
                        color: thumbDrop,
                        radius: 5,
                        x: 0,
                        y: 3
                    )
                    .scaleEffect(thumbScale)
                    .position(x: thumbCenterX, y: grooveCenterY)
                    .animation(
                        reduceMotion ? nil : .timingCurve(0.2, 0, 0, 1, duration: 0.16),
                        value: isThumbActive
                    )
                    .allowsHitTesting(false)
            }
            .background {
                let frame = geo.frame(in: .named(ThinkingSkySpace.name))
                Color.clear
                    .onAppear { trackFrame = frame }
                    .onChange(of: frame) { _, newFrame in
                        if abs(trackFrame.minX - newFrame.minX) > 0.5
                            || abs(trackFrame.width - newFrame.width) > 0.5
                        {
                            trackFrame = newFrame
                        }
                    }
            }
        }
        .frame(height: 96)
        .contentShape(Rectangle())
        .onHover { hoveringTrack = $0 }
        .gesture(skyDragGesture)
        .allowsHitTesting(controller.phase == .idle)
    }

    private func levelLabels(
        displayPos: Double,
        duskBlend: Double,
        thumbGlowColor: Color
    ) -> some View {
        GeometryReader { geo in
            let w = max(1.0, geo.size.width)
            let shadowColor = RGBColor.lerp(
                RGBColor(255, 250, 240),
                RGBColor(0, 0, 0),
                duskBlend
            ).swiftUIColor(alpha: ThinkingSkyPalette.lerp(0.55, 0.45, duskBlend))

            ZStack(alignment: .topLeading) {
                ForEach(ChatThinkingChoice.allCases) { choice in
                    let idx = choice.levelIndex
                    let proximity = 1.0 - ThinkingSkyPalette.smoothstep(0.0, 0.70, abs(displayPos - Double(idx)))
                    let dimRGB = RGBColor.lerp(RGBColor(36, 30, 24), RGBColor(246, 238, 228), duskBlend)
                    let activeRGB = RGBColor.lerp(RGBColor(24, 20, 16), RGBColor(255, 248, 236), duskBlend)
                    let textColor = RGBColor.lerp(dimRGB, activeRGB, proximity)
                        .swiftUIColor(alpha: ThinkingSkyPalette.lerp(0.58, 1.0, proximity))

                    Button {
                        guard controller.phase == .idle else { return }
                        controller.glide(to: Double(idx), reduceMotion: reduceMotion)
                    } label: {
                        Text(choice.title)
                            .font(.system(size: 12, weight: proximity > 0.55 ? .semibold : .regular))
                            .foregroundStyle(textColor)
                            .shadow(color: shadowColor, radius: 3, x: 0, y: 1)
                            .scaleEffect(1.0 + 0.04 * proximity)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .position(
                        x: w * CGFloat(Double(idx) / maxPos),
                        y: geo.size.height / 2
                    )
                    .accessibilityLabel(choice.title)
                }
            }
        }
        .frame(height: 22)
        .tint(thumbGlowColor)
    }

    private func doneButton(duskBlend: Double) -> some View {
        let fg = RGBColor.lerp(
            RGBColor(28, 24, 20),
            RGBColor(250, 243, 234),
            duskBlend
        ).swiftUIColor()
        let bg = RGBColor.lerp(
            RGBColor(255, 252, 246),
            RGBColor(255, 255, 255),
            duskBlend
        ).swiftUIColor(alpha: ThinkingSkyPalette.lerp(0.52, 0.10, duskBlend))
        let stroke = RGBColor.lerp(
            RGBColor(28, 24, 20),
            RGBColor(255, 255, 255),
            duskBlend
        ).swiftUIColor(alpha: ThinkingSkyPalette.lerp(0.20, 0.22, duskBlend))

        return Button {
            controller.commit(reduceMotion: reduceMotion)
        } label: {
            Text(L10n.t("完成"))
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(fg)
                .padding(.horizontal, 18)
                .frame(height: 34)
                .background {
                    Capsule()
                        .fill(bg)
                        .background(.ultraThinMaterial, in: Capsule())
                }
                .overlay {
                    Capsule()
                        .strokeBorder(stroke, lineWidth: 1)
                }
        }
        .buttonStyle(.plain)
    }

    // MARK: - Gestures, Reveal & Keyboard

    private var skyDragGesture: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named(ThinkingSkySpace.name))
            .onChanged { value in
                guard controller.phase == .idle else { return }
                let (mappedPos, clampedPointer) = mapDragLocation(value.location)
                if !controller.isDragging {
                    controller.beginDrag(pos: mappedPos, pointer: clampedPointer)
                } else {
                    controller.updateDrag(pos: mappedPos, pointer: clampedPointer)
                }
            }
            .onEnded { _ in
                controller.endDrag(reduceMotion: reduceMotion)
            }
    }

    private func mapDragLocation(_ point: CGPoint) -> (Double, CGPoint) {
        let w = max(1.0, Double(windowSize.width))
        let h = max(1.0, Double(windowSize.height))
        let t: Double
        if trackFrame.width > 1 {
            t = ThinkingSkyPalette.clamp(
                (Double(point.x) - Double(trackFrame.minX)) / Double(trackFrame.width),
                0,
                1
            )
        } else {
            let pad = ThinkingSkyEngine.trackPadding(forWidth: w)
            t = ThinkingSkyPalette.clamp((Double(point.x) - pad) / max(1.0, w - 2 * pad), 0, 1)
        }
        let clampedPtr = CGPoint(
            x: ThinkingSkyPalette.clamp(Double(point.x), 24, max(24, w - 24)),
            y: ThinkingSkyPalette.clamp(Double(point.y), 80, max(80, h - 130))
        )
        return (t * maxPos, clampedPtr)
    }

    private func computeRevealK(now: TimeInterval) -> Double {
        switch controller.phase {
        case .opening:
            let p = ThinkingSkyPalette.clamp((now - controller.phaseStartedAt) / 0.64, 0, 1)
            if p >= 1 {
                DispatchQueue.main.async {
                    controller.markOpeningComplete()
                }
            }
            return ThinkingSkyPalette.easeOutQuint(p)
        case .closing:
            let p = ThinkingSkyPalette.clamp((now - controller.phaseStartedAt) / 0.72, 0, 1)
            if p >= 1 {
                DispatchQueue.main.async {
                    controller.markClosingComplete()
                }
            }
            return 1.0 - ThinkingSkyPalette.easeInCubic(p)
        case .idle:
            return 1.0
        case .closed:
            return 0.0
        }
    }

    private func handleKeyPress(_ press: KeyPress) -> KeyPress.Result {
        switch press.key {
        case .escape:
            controller.cancel(reduceMotion: reduceMotion)
            return .handled
        case .return:
            controller.commit(reduceMotion: reduceMotion)
            return .handled
        case .rightArrow, .upArrow, .pageUp:
            stepLevel(by: 1)
            return .handled
        case .leftArrow, .downArrow, .pageDown:
            stepLevel(by: -1)
            return .handled
        case .home:
            guard controller.phase == .idle else { return .ignored }
            controller.glide(to: 0, reduceMotion: reduceMotion)
            return .handled
        case .end:
            guard controller.phase == .idle else { return .ignored }
            controller.glide(to: maxPos, reduceMotion: reduceMotion)
            return .handled
        default:
            if let ch = press.characters.first,
                ("1"..."5").contains(ch),
                let digit = Int(String(ch))
            {
                guard controller.phase == .idle else { return .ignored }
                controller.glide(to: Double(digit - 1), reduceMotion: reduceMotion)
                return .handled
            }
            return .ignored
        }
    }

    private func stepLevel(by delta: Int) {
        guard controller.phase == .idle else { return }
        let next = ThinkingSkyPalette.clamp(controller.pos.rounded() + Double(delta), 0, maxPos)
        controller.glide(to: next, reduceMotion: reduceMotion)
    }
}
