// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import QuartzCore
import SwiftUI

enum ThinkingSkySpace {
    static let name = "ThinkingSkyWindowSpace"
}

struct ThinkingChipOriginKey: PreferenceKey {
    static let defaultValue: CGPoint? = nil

    static func reduce(value: inout CGPoint?, nextValue: () -> CGPoint?) {
        if let next = nextValue() {
            value = next
        }
    }
}

private struct ThinkingSkyControllerKey: EnvironmentKey {
    static let defaultValue: ThinkingSkyController? = nil
}

extension EnvironmentValues {
    var thinkingSkyController: ThinkingSkyController? {
        get { self[ThinkingSkyControllerKey.self] }
        set { self[ThinkingSkyControllerKey.self] = newValue }
    }
}

@MainActor
final class ThinkingSkyController: ObservableObject {
    enum Phase: Equatable {
        case closed
        case opening
        case idle
        case closing
    }

    @Published private(set) var phase: Phase = .closed
    @Published private(set) var isUIVisible: Bool = false
    @Published var pos: Double = 0
    @Published var isDragging: Bool = false
    @Published var dragPointer: CGPoint? = nil
    @Published var chipOrigin: CGPoint? = nil
    @Published private(set) var commitPulseTick: Int = 0

    private(set) var phaseStartedAt: TimeInterval = 0
    private(set) var openChoice: ChatThinkingChoice = .medium

    private weak var activeSettings: AppSettings?
    private var lastDetentIndex: Int = 0
    private var pendingCommitOnClose: Bool = false
    private var uiRevealTask: Task<Void, Never>?

    private var glideFrom: Double = 0
    private var glideStartAt: TimeInterval = 0
    private var glideDuration: TimeInterval = 0
    private var glideUsesSymmetricEase: Bool = false
    private var closingVisualPos: Double? = nil

    var isVisible: Bool { phase != .closed }
    var isImmersed: Bool { phase == .opening || phase == .idle }

    var selectedChoice: ChatThinkingChoice {
        ChatThinkingChoice.from(levelIndex: Int(pos.rounded()))
    }

    func displayPos(at now: TimeInterval, reduceMotion: Bool) -> Double {
        if phase == .closing {
            return closingVisualPos ?? pos
        }
        if reduceMotion || isDragging || glideDuration <= 0 {
            return pos
        }
        let progress = ThinkingSkyPalette.clamp((now - glideStartAt) / glideDuration, 0, 1)
        let eased =
            glideUsesSymmetricEase
            ? ThinkingSkyPalette.easeInOutCubic(progress)
            : ThinkingSkyPalette.easeOutQuart(progress)
        return ThinkingSkyPalette.lerp(glideFrom, pos, eased)
    }

    func open(settings: AppSettings, reduceMotion: Bool) {
        guard phase == .closed else { return }

        let choice = ChatThinkingChoice.current(
            mode: settings.thinkingMode,
            effort: settings.reasoningEffort
        )
        openChoice = choice
        pos = Double(choice.levelIndex)
        lastDetentIndex = choice.levelIndex
        activeSettings = settings
        dragPointer = nil
        isDragging = false
        pendingCommitOnClose = false
        closingVisualPos = nil
        glideDuration = 0

        uiRevealTask?.cancel()
        uiRevealTask = nil

        // 打开全景时交出输入框焦点，让键盘控制直接交给浮层。
        NSApp?.keyWindow?.makeFirstResponder(nil)

        phaseStartedAt = CACurrentMediaTime()
        if reduceMotion {
            phase = .idle
            isUIVisible = true
        } else {
            phase = .opening
            isUIVisible = false
            uiRevealTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 580_000_000)
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    guard let self, self.isImmersed else { return }
                    self.isUIVisible = true
                }
            }
        }
    }

    func markOpeningComplete() {
        guard phase == .opening else { return }
        phase = .idle
        isUIVisible = true
    }

    func beginDrag(pos newPos: Double, pointer: CGPoint) {
        guard phase == .idle else { return }
        glideDuration = 0
        isDragging = true
        updateDrag(pos: newPos, pointer: pointer)
    }

    func updateDrag(pos newPos: Double, pointer: CGPoint) {
        let clamped = ThinkingSkyPalette.clamp(newPos, 0, Double(ChatThinkingChoice.maxLevelIndex))
        glideDuration = 0
        pos = clamped
        dragPointer = pointer

        let rounded = Int(clamped.rounded())
        if rounded != lastDetentIndex {
            lastDetentIndex = rounded
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        }
    }

    func endDrag(reduceMotion: Bool) {
        guard isDragging else { return }
        isDragging = false
        dragPointer = nil
        glide(to: Double(pos.rounded()), reduceMotion: reduceMotion)
    }

    func glide(to target: Double, reduceMotion: Bool) {
        let clamped = ThinkingSkyPalette.clamp(target, 0, Double(ChatThinkingChoice.maxLevelIndex))
        let now = CACurrentMediaTime()
        let currentVisual = displayPos(at: now, reduceMotion: reduceMotion)

        let rounded = Int(clamped.rounded())
        if rounded != lastDetentIndex {
            lastDetentIndex = rounded
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        }

        pos = clamped
        let dist = abs(clamped - currentVisual)
        if reduceMotion || dist < 0.0005 {
            glideDuration = 0
            return
        }

        glideFrom = currentVisual
        glideStartAt = now
        glideDuration = 0.26 + 0.075 * min(4.0, dist)
        glideUsesSymmetricEase = dist > 1.15
    }

    func commit(reduceMotion: Bool) {
        guard phase == .opening || phase == .idle else { return }
        let now = CACurrentMediaTime()
        closingVisualPos = displayPos(at: now, reduceMotion: reduceMotion)

        let chosen = selectedChoice
        persist(choice: chosen)

        uiRevealTask?.cancel()
        uiRevealTask = nil
        glideDuration = 0
        isUIVisible = false
        isDragging = false
        dragPointer = nil
        pendingCommitOnClose = true

        if reduceMotion {
            phase = .closed
            closingVisualPos = nil
            pendingCommitOnClose = false
            commitPulseTick += 1
        } else {
            phase = .closing
            phaseStartedAt = now
        }
    }

    func cancel(reduceMotion: Bool) {
        guard phase == .opening || phase == .idle else { return }
        let now = CACurrentMediaTime()
        closingVisualPos = displayPos(at: now, reduceMotion: reduceMotion)

        pos = Double(openChoice.levelIndex)
        lastDetentIndex = openChoice.levelIndex

        uiRevealTask?.cancel()
        uiRevealTask = nil
        glideDuration = 0
        isUIVisible = false
        isDragging = false
        dragPointer = nil
        pendingCommitOnClose = false

        if reduceMotion {
            phase = .closed
            closingVisualPos = nil
        } else {
            phase = .closing
            phaseStartedAt = now
        }
    }

    func markClosingComplete() {
        guard phase == .closing else { return }
        phase = .closed
        closingVisualPos = nil
        glideDuration = 0
        isUIVisible = false
        isDragging = false
        dragPointer = nil
        if pendingCommitOnClose {
            pendingCommitOnClose = false
            commitPulseTick += 1
        }
    }

    private func persist(choice: ChatThinkingChoice) {
        guard let settings = activeSettings else { return }
        switch choice {
        case .off:
            settings.setThinkingMode(.off)
        case .low, .medium, .high, .xhigh:
            settings.setThinkingMode(.on)
            settings.setReasoningEffort(choice.effort ?? .medium)
        }
    }
}
