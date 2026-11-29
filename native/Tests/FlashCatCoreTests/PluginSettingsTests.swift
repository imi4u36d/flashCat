// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCatCore

final class PluginSettingsTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUpWithError() throws {
        suiteName = "flashcat-plugin-settings-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
        defaults.removePersistentDomain(forName: suiteName)
    }

    override func tearDownWithError() throws {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        suiteName = nil
    }

    func testDefaultsAndRoundTrip() {
        let settings = PluginSettings(defaults: defaults)
        XCTAssertTrue(settings.workspaceOrganizerEnabled)
        XCTAssertTrue(settings.toolboxEnabled)
        XCTAssertTrue(settings.isEnabled(PluginIdentity.toolbox))
        XCTAssertTrue(settings.isEnabled("com.example.third-party"))
        XCTAssertFalse(settings.sortByName)

        settings.workspaceOrganizerEnabled = false
        settings.toolboxEnabled = false
        settings.sortByName = true

        let reloaded = PluginSettings(defaults: defaults)
        XCTAssertFalse(reloaded.workspaceOrganizerEnabled)
        XCTAssertFalse(reloaded.toolboxEnabled)
        XCTAssertTrue(reloaded.sortByName)
    }

    func testGenericEnablementUsesStableKeysAndKnownIDsShareLegacyKeys() {
        let settings = PluginSettings(defaults: defaults)
        settings.setEnabled(false, id: "com.example.third-party")
        XCTAssertFalse(settings.isEnabled("com.example.third-party"))
        XCTAssertFalse(PluginSettings(defaults: defaults).isEnabled("com.example.third-party"))

        settings.setEnabled(false, id: PluginIdentity.toolbox)
        XCTAssertFalse(settings.toolboxEnabled)
        XCTAssertFalse(settings.isEnabled(PluginIdentity.toolbox))
    }

    func testLegacyRootIsConsumedOnceAndRemoved() {
        defaults.set("/tmp/zhuo", forKey: "plugins.workspaceOrganizer.root")
        let settings = PluginSettings(defaults: defaults)
        XCTAssertEqual(settings.consumeLegacyRootPath(), "/tmp/zhuo")
        XCTAssertNil(
            defaults.string(forKey: "plugins.workspaceOrganizer.root"),
            "迁移后旧键必须删掉，v2 不再有根目录设置")
        XCTAssertNil(settings.consumeLegacyRootPath())
    }
}
