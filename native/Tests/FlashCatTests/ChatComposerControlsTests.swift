// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatKit
import SwiftUI
import XCTest

@testable import FlashCat
@testable import FlashCatCore

/// 输入卡右下角的模型 / 思考切换。
///
/// 这里守的是可见性：模型切换对所有模型都在，思考等级只跟纯对话模型走。
/// 图像 / 视频模型要是把整枚控件一起带走，对话页就再也切不回文本模型了。
final class ChatComposerControlsTests: XCTestCase {
    private func model(_ capabilities: [String]) -> EngineModel {
        EngineModel(id: "test/model", capabilities: capabilities, engine: .splash)
    }

    func testThinkingLevelShowsForChatAndVisionModels() {
        XCTAssertTrue(ChatComposerControls.showsThinkingLevel(for: model(["chat"])))
        // 视觉是「图进文出」的对话模型，推理等级照样有效。
        XCTAssertTrue(ChatComposerControls.showsThinkingLevel(for: model(["chat", "vision"])))
        // 引擎没报能力时按对话模型处理。
        XCTAssertTrue(ChatComposerControls.showsThinkingLevel(for: model([])))
    }

    func testThinkingLevelHidesForImageAndVideoModels() {
        XCTAssertFalse(ChatComposerControls.showsThinkingLevel(for: model(["image"])))
        XCTAssertFalse(ChatComposerControls.showsThinkingLevel(for: model(["video"])))
        XCTAssertFalse(ChatComposerControls.showsThinkingLevel(for: model(["image", "video"])))
    }

    func testThinkingLevelShowsBeforeAModelIsPicked() {
        // 还没选模型 / 选中的模型不在引擎列表里时按文本模型处理，别把控件藏起来。
        XCTAssertTrue(ChatComposerControls.showsThinkingLevel(for: nil))
    }

    func testThinkingLevelBadgeTextMatchesModeAndEffort() {
        XCTAssertEqual(ChatThinkingLevel.text(mode: .automatic, effort: .high), "自动")
        XCTAssertEqual(ChatThinkingLevel.text(mode: .off, effort: .low), "关闭")
        XCTAssertEqual(ChatThinkingLevel.text(mode: .on, effort: .low), "Low")
        XCTAssertEqual(ChatThinkingLevel.text(mode: .on, effort: .medium), "Medium")
        XCTAssertEqual(ChatThinkingLevel.text(mode: .on, effort: .high), "High")
        XCTAssertEqual(ChatThinkingLevel.text(mode: .on, effort: .xhigh), "XHigh")
    }

    func testComposerThinkingChoiceRoundTripsEffort() {
        for effort in ReasoningEffort.allCases {
            let choice = ChatThinkingChoice(effort: effort)
            XCTAssertEqual(choice.effort, effort)
        }
        XCTAssertNil(ChatThinkingChoice.off.effort)
    }

    func testQueuedMessagesKeepDraftNonEmpty() {
        var draft = ChatDraft()
        XCTAssertTrue(draft.isEmpty)
        draft.queuedTexts = ["接着说下一段"]
        XCTAssertFalse(draft.isEmpty)
    }

    @MainActor
    func testModelPickerCapsItsHeightInsteadOfGrowingWithTheList() {
        let models = (0..<12).map {
            EngineModel(id: "test/model-\($0)", engine: .splash)
        }
        let dense = [ModelPickerGroup(engine: .splash, models: models)]
        XCTAssertEqual(ModelPickerMetrics.width, 480)
        XCTAssertEqual(
            ModelPickerCatalog.panelHeight(groups: dense),
            ModelPickerMetrics.maxHeight)
        XCTAssertEqual(
            ModelPickerCatalog.panelHeight(groups: []),
            ModelPickerMetrics.emptyHeight)

        // 少量模型时贴合内容：上下内边距 + 组头 + 两行。
        let short = [ModelPickerGroup(engine: .splash, models: Array(models.prefix(2)))]
        XCTAssertEqual(
            ModelPickerCatalog.panelHeight(groups: short),
            ModelPickerMetrics.topPadding + ModelPickerMetrics.groupHeaderHeight
                + 2 * ModelPickerMetrics.rowHeight + ModelPickerMetrics.bottomPadding,
            accuracy: 0.5)

        XCTAssertTrue(
            ModelPickerScrollMetrics(offset: 0, contentHeight: 400, viewportHeight: 320)
                .isScrollable)
        XCTAssertFalse(
            ModelPickerScrollMetrics(offset: 0, contentHeight: 300, viewportHeight: 320)
                .isScrollable)
    }

    func testThinkingChoiceLevelIndexRoundTrip() {
        let expected: [ChatThinkingChoice] = [.off, .low, .medium, .high, .xhigh]
        for (idx, choice) in expected.enumerated() {
            XCTAssertEqual(choice.levelIndex, idx)
            XCTAssertEqual(ChatThinkingChoice.from(levelIndex: idx), choice)
        }
        XCTAssertEqual(ChatThinkingChoice.from(levelIndex: -3), .off)
        XCTAssertEqual(ChatThinkingChoice.from(levelIndex: 99), .xhigh)
        XCTAssertEqual(ChatThinkingChoice.current(mode: .automatic, effort: .medium), .medium)
    }

    func testThinkingSkyPaletteAndDayStages() {
        for pos in [0.0, 0.5, 1.0, 2.0, 3.2, 4.0] {
            for isDark in [false, true] {
                let stops = ThinkingSkyPalette.rampRGB(at: pos, isDark: isDark)
                XCTAssertEqual(stops.count, 5)
                for c in stops {
                    XCTAssertTrue((0...255).contains(c.r))
                    XCTAssertTrue((0...255).contains(c.g))
                    XCTAssertTrue((0...255).contains(c.b))
                }
            }
            let day = ThinkingSkyPalette.sampleDayStage(pos: pos)
            XCTAssertGreaterThanOrEqual(day.mistA, 0)
            XCTAssertLessThanOrEqual(day.mistA, 1)
            XCTAssertGreaterThanOrEqual(day.starA, 0)
            XCTAssertLessThanOrEqual(day.starA, 1)
        }

        XCTAssertNil(ThinkingSkyPalette.composerNSColor(for: .off))
        XCTAssertNotNil(ThinkingSkyPalette.composerNSColor(for: .low))
        XCTAssertNotNil(ThinkingSkyPalette.composerNSColor(for: .xhigh))
    }

    @MainActor
    func testThinkingSkyControllerOpenCancelAndCommit() {
        let suite = "flashcat.test.thinkingsky.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        let settings = AppSettings(defaults: defaults)
        settings.setThinkingMode(.on)
        settings.setReasoningEffort(.high)

        let controller = ThinkingSkyController()
        controller.open(settings: settings, reduceMotion: true)
        XCTAssertTrue(controller.isVisible)
        XCTAssertEqual(controller.phase, .idle)
        XCTAssertEqual(controller.pos, 3, accuracy: 0.001)

        // 取消时恢复原值，不改动 AppSettings
        controller.glide(to: 0, reduceMotion: true)
        XCTAssertEqual(controller.selectedChoice, .off)
        controller.cancel(reduceMotion: true)
        XCTAssertFalse(controller.isVisible)
        XCTAssertEqual(settings.thinkingMode, .on)
        XCTAssertEqual(settings.reasoningEffort, .high)
        XCTAssertEqual(controller.commitPulseTick, 0)

        // 提交 .off
        controller.open(settings: settings, reduceMotion: true)
        controller.glide(to: 0, reduceMotion: true)
        controller.commit(reduceMotion: true)
        XCTAssertFalse(controller.isVisible)
        XCTAssertEqual(settings.thinkingMode, .off)
        XCTAssertEqual(controller.commitPulseTick, 1)

        // 提交 .xhigh
        controller.open(settings: settings, reduceMotion: true)
        controller.glide(to: 4, reduceMotion: true)
        controller.commit(reduceMotion: true)
        XCTAssertEqual(settings.thinkingMode, .on)
        XCTAssertEqual(settings.reasoningEffort, .xhigh)
        XCTAssertEqual(controller.commitPulseTick, 2)

        // 兼容旧版 .automatic 默认映射到当前 effort（中，索引 2）并写回 .on + 所选等级
        settings.setThinkingMode(.automatic)
        settings.setReasoningEffort(.medium)
        controller.open(settings: settings, reduceMotion: true)
        XCTAssertEqual(controller.pos, 2, accuracy: 0.001)
        controller.glide(to: 1, reduceMotion: true)
        controller.commit(reduceMotion: true)
        XCTAssertEqual(settings.thinkingMode, .on)
        XCTAssertEqual(settings.reasoningEffort, .low)
        XCTAssertEqual(controller.commitPulseTick, 3)
    }

    @MainActor
    func testTitlebarImmersionBridgeHidesAndRestoresWindowChrome() {
        final class TestToolbarDelegate: NSObject, NSToolbarDelegate {
            let itemID = NSToolbarItem.Identifier("test.custom")
            func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
                [itemID]
            }
            func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
                [itemID]
            }
            func toolbar(
                _ toolbar: NSToolbar,
                itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
                willBeInsertedIntoToolbar flag: Bool
            ) -> NSToolbarItem? {
                let item = NSToolbarItem(itemIdentifier: itemIdentifier)
                item.view = NSView(frame: NSRect(x: 0, y: 0, width: 60, height: 24))
                return item
            }
        }

        _ = NSApplication.shared
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 800, height: 600),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.isReleasedWhenClosed = false
        let toolbarDelegate = TestToolbarDelegate()
        let toolbar = NSToolbar(identifier: "test.titlebar.immersion")
        toolbar.delegate = toolbarDelegate
        window.toolbar = toolbar
        window.titlebarAppearsTransparent = true
        window.layoutIfNeeded()

        let containers = TitlebarImmersionBridge.Coordinator.chromeContainers(in: window)
        XCTAssertFalse(containers.isEmpty)

        let coordinator = TitlebarImmersionBridge.Coordinator()
        coordinator.reduceMotion = true
        coordinator.setImmersed(true, window: window)

        for container in containers {
            XCTAssertTrue(container.isHidden)
            XCTAssertEqual(container.alphaValue, 0, accuracy: 0.001)
        }

        coordinator.setImmersed(false, window: window)
        for container in containers {
            XCTAssertFalse(container.isHidden)
            XCTAssertEqual(container.alphaValue, 1, accuracy: 0.001)
        }
        window.close()
    }

    @MainActor
    func testThinkingSkyControllerVSyncGlideAndCancelFreeze() {
        let suite = "flashcat.test.thinkingsky.glide.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        let settings = AppSettings(defaults: defaults)
        settings.setThinkingMode(.off)
        settings.setReasoningEffort(.medium)

        let controller = ThinkingSkyController()
        controller.open(settings: settings, reduceMotion: false)
        controller.markOpeningComplete()
        XCTAssertEqual(controller.phase, .idle)
        XCTAssertEqual(controller.pos, 0, accuracy: 0.001)

        // 从 0 滑到 4（持续约 0.56s）：采样中间帧应严格单调递增，并在结束后抵达目标 4
        let tStart = CACurrentMediaTime()
        controller.glide(to: 4, reduceMotion: false)
        XCTAssertEqual(controller.pos, 4, accuracy: 0.001)

        let p0 = controller.displayPos(at: tStart + 0.01, reduceMotion: false)
        let pMid = controller.displayPos(at: tStart + 0.28, reduceMotion: false)
        let pLate = controller.displayPos(at: tStart + 0.45, reduceMotion: false)
        let pEnd = controller.displayPos(at: tStart + 1.0, reduceMotion: false)
        XCTAssertGreaterThanOrEqual(p0, 0)
        XCTAssertLessThan(p0, pMid)
        XCTAssertLessThan(pMid, pLate)
        XCTAssertLessThan(pLate, pEnd)
        XCTAssertEqual(pEnd, 4, accuracy: 0.001)

        // 拖动到 3.5 后直接按 Esc 取消：逻辑值回滚到初始 0，但收起动画期间 displayPos 冻结在 3.5 不突跳
        controller.beginDrag(pos: 3.5, pointer: CGPoint(x: 400, y: 300))
        XCTAssertEqual(controller.displayPos(at: CACurrentMediaTime(), reduceMotion: false), 3.5, accuracy: 0.001)
        controller.cancel(reduceMotion: false)
        XCTAssertEqual(controller.phase, .closing)
        XCTAssertEqual(controller.pos, 0, accuracy: 0.001)
        let frozenDisplay = controller.displayPos(at: CACurrentMediaTime(), reduceMotion: false)
        XCTAssertEqual(frozenDisplay, 3.5, accuracy: 0.001)

        controller.markClosingComplete()
        XCTAssertEqual(controller.phase, .closed)
        XCTAssertEqual(settings.thinkingMode, .off)
    }

    @MainActor
    private func renderNightSkyRGBA(
        engine: ThinkingSkyEngine,
        width: Int,
        height: Int,
        now: TimeInterval,
        revealK: Double,
        origin: CGPoint,
        reduceMotion: Bool
    ) throws -> [UInt8] {
        let bytesPerRow = width * 4
        var pixels = [UInt8](repeating: 0, count: bytesPerRow * height)
        let colorSpace = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let ctx = try XCTUnwrap(
            CGContext(
                data: &pixels,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: bytesPerRow,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
        )
        ctx.clear(CGRect(x: 0, y: 0, width: width, height: height))
        ctx.translateBy(x: 0, y: CGFloat(height))
        ctx.scaleBy(x: 1, y: -1)
        engine.draw(
            in: ctx,
            size: CGSize(width: width, height: height),
            now: now,
            revealK: revealK,
            origin: origin,
            isDark: true,
            reduceMotion: reduceMotion
        )
        return pixels
    }

    @MainActor
    func testThinkingSkyNightSceneIsFullyOpaqueAcrossCanvas() throws {
        let engine = ThinkingSkyEngine()
        for (width, height) in [(1120, 720), (800, 900)] {
            let size = CGSize(width: width, height: height)
            let origin = CGPoint(x: Double(width) * 0.72, y: Double(height) - 48)
            for pos in [0.0, 2.0, 4.0] {
                engine.resetForOpen(pos: pos)
                engine.stepPhysics(
                    now: 100.0,
                    size: size,
                    targetPos: pos,
                    isDragging: false,
                    pointer: nil,
                    isDark: true,
                    reduceMotion: true
                )
                let bytes = try renderNightSkyRGBA(
                    engine: engine,
                    width: width,
                    height: height,
                    now: 100.0,
                    revealK: 1.0,
                    origin: origin,
                    reduceMotion: true
                )
                for pixelIndex in 0..<(width * height) {
                    let alpha = bytes[pixelIndex * 4 + 3]
                    if alpha != 255 {
                        let x = pixelIndex % width
                        let y = pixelIndex / width
                        XCTFail(
                            "Night scene leaked transparent pixel at (\(x), \(y)) for \(width)x\(height), pos=\(pos): alpha=\(alpha)"
                        )
                        return
                    }
                }
            }
        }

        // 收拢/展开遮罩期间即使画面做 zoom 缩放，圆斑覆盖区域内（含右边缘）也不得出现透明缝隙
        let revealOrigin = CGPoint(x: 800, y: 670)
        engine.resetForOpen(pos: 2.0)
        engine.stepPhysics(
            now: 100.0,
            size: CGSize(width: 1120, height: 720),
            targetPos: 2.0,
            isDragging: false,
            pointer: nil,
            isDark: true,
            reduceMotion: true
        )
        let revealBytes = try renderNightSkyRGBA(
            engine: engine,
            width: 1120,
            height: 720,
            now: 100.0,
            revealK: 0.5,
            origin: revealOrigin,
            reduceMotion: true
        )
        let originAlpha = revealBytes[(670 * 1120 + 800) * 4 + 3]
        let rightEdgeAlpha = revealBytes[(670 * 1120 + 1119) * 4 + 3]
        XCTAssertEqual(originAlpha, 255)
        XCTAssertEqual(rightEdgeAlpha, 255)
    }

    @MainActor
    func testThinkingSkyNightSceneDoesNotShiftHorizontallyWhenDragging() throws {
        let width = 1120
        let height = 720
        let size = CGSize(width: width, height: height)
        let origin = CGPoint(x: 800, y: 670)
        let finalNow: TimeInterval = 100.0
        let stepCount = 20
        let dt: TimeInterval = 0.016

        func renderScenario(isDragging: Bool, pointer: CGPoint?) throws -> [UInt8] {
            let engine = ThinkingSkyEngine()
            engine.resetForOpen(pos: 2.0)
            let startNow = finalNow - Double(stepCount - 1) * dt
            for i in 0..<stepCount {
                let t = i == stepCount - 1 ? finalNow : startNow + Double(i) * dt
                engine.stepPhysics(
                    now: t,
                    size: size,
                    targetPos: 2.0,
                    isDragging: isDragging,
                    pointer: pointer,
                    isDark: true,
                    reduceMotion: false
                )
            }
            return try renderNightSkyRGBA(
                engine: engine,
                width: width,
                height: height,
                now: finalNow,
                revealK: 1.0,
                origin: origin,
                reduceMotion: false
            )
        }

        let baseline = try renderScenario(isDragging: false, pointer: nil)
        let draggedLeft = try renderScenario(isDragging: true, pointer: CGPoint(x: 120, y: 600))
        let draggedRight = try renderScenario(isDragging: true, pointer: CGPoint(x: 1000, y: 600))

        XCTAssertEqual(baseline, draggedLeft)
        XCTAssertEqual(baseline, draggedRight)
    }
}
