// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCatCore

final class ToolboxStoreTests: XCTestCase {
    private var directory: URL!
    private var fileURL: URL!
    private var seeds: [ToolboxDefinition] = []
    private var seedVersion = ""

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-toolbox-store-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        fileURL = directory.appendingPathComponent("tools.json")
        let fixture = try PluginFixtures.toolboxSeed()
        seeds = fixture.seeds
        seedVersion = fixture.version
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    private func makeStore(
        settings: PluginSettings = PluginSettings(), isAvailable: Bool = true
    ) -> ToolboxStore {
        ToolboxStore(
            settings: settings, fileURL: fileURL, seeds: seeds,
            seedVersion: seedVersion, isAvailable: isAvailable)
    }

    func testSeedsBuiltInsAndPersistsCustomTools() throws {
        let store = makeStore()
        XCTAssertTrue(store.tools.contains { $0.id == "fs.read" })
        XCTAssertTrue(store.tools.contains { $0.id == "tool.create" })
        XCTAssertTrue(store.isEnabled)

        let saved = try store.create(
            ToolboxDefinition(
                id: "hello", title: "打招呼", summary: "读取问候文件。",
                steps: [
                    ToolboxStep(
                        operation: "fs.read", arguments: ["path": "hello.txt"],
                        output: "content")
                ]))
        XCTAssertEqual(saved.id, "custom.hello")
        XCTAssertFalse(saved.isBuiltIn)
        XCTAssertEqual(saved.revision, 1)

        let reloaded = makeStore()
        XCTAssertEqual(reloaded.tool(id: "custom.hello")?.title, "打招呼")

        var edited = saved
        edited.title = "问候"
        let updated = try reloaded.update(edited)
        XCTAssertEqual(updated.revision, 2)
        XCTAssertEqual(makeStore().tool(id: "custom.hello")?.title, "问候")
    }

    func testDeleteAndRestoreBuiltIns() throws {
        let store = makeStore()
        XCTAssertNotNil(store.tool(id: "fs.search"))
        store.delete(id: "fs.search")
        XCTAssertNil(store.tool(id: "fs.search"))
        // 删除内置工具要跨重启保持，不能每次启动又被种子补回来。
        XCTAssertNil(makeStore().tool(id: "fs.search"))
        store.restoreBuiltIns()
        XCTAssertNotNil(makeStore().tool(id: "fs.search"))
    }

    func testToolboxToggleIsPersistedOutsideToolsFile() throws {
        let suite = "flashcat-toolbox-settings-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let settings = PluginSettings(defaults: defaults)
        let store = makeStore(settings: settings)
        store.setEnabled(false)
        XCTAssertFalse(settings.toolboxEnabled)
        XCTAssertFalse(makeStore(settings: settings).isEnabled)
    }

    func testUninstallingPluginHidesBuiltInsButKeepsCustomTools() throws {
        let store = makeStore()
        let saved = try store.create(
            ToolboxDefinition(
                id: "keep", title: "保留", summary: "自定义工具。",
                steps: [ToolboxStep(operation: "fs.read", arguments: ["path": "a.txt"])]))
        XCTAssertNotNil(store.tool(id: "fs.read"))

        store.applyPluginState(seeds: [], seedVersion: "", isAvailable: false)
        XCTAssertFalse(store.isEnabled)
        XCTAssertNil(store.tool(id: "fs.read"))
        XCTAssertNotNil(store.tool(id: saved.id))

        store.applyPluginState(seeds: seeds, seedVersion: seedVersion, isAvailable: true)
        XCTAssertTrue(store.isEnabled)
        XCTAssertNotNil(store.tool(id: "fs.read"))
        XCTAssertNotNil(store.tool(id: saved.id))
    }

    func testPluginVersionBumpReplaysDefinitionsButKeepsEnabledPreference() throws {
        let store = makeStore()
        var read = try XCTUnwrap(store.tool(id: "fs.read"))
        read.title = "我的读取"
        _ = try store.update(read)
        store.setToolEnabled(false, id: "fs.read")
        XCTAssertEqual(store.tool(id: "fs.read")?.title, "我的读取")
        XCTAssertEqual(store.tool(id: "fs.read")?.enabled, false)

        store.applyPluginState(seeds: seeds, seedVersion: seedVersion + "-next", isAvailable: true)
        XCTAssertEqual(store.tool(id: "fs.read")?.title, "读取文件")
        XCTAssertEqual(store.tool(id: "fs.read")?.enabled, false)
    }
}
