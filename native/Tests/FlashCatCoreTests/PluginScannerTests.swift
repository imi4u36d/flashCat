// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCatCore

final class PluginScannerTests: XCTestCase {
    private var directory: URL!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-plugins-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    private func makeRoot(_ name: String) throws -> URL {
        let url = directory.appendingPathComponent(name, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    @discardableResult
    private func writePackage(
        root: URL, folder: String, manifest: String
    ) throws -> URL {
        let url = root.appendingPathComponent(folder, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        try manifest.write(
            to: url.appendingPathComponent("plugin.json"), atomically: true, encoding: .utf8)
        return url
    }

    func testRepositoryPackagesLoadFromDisk() throws {
        let root = PluginFixtures.repositoryRoot.appendingPathComponent("plugins")
        let report = PluginScanner.scan(
            roots: [PluginRoot(url: root, origin: .bundled)])

        XCTAssertEqual(
            Set(report.packages.map(\.id)),
            [PluginIdentity.workspaceOrganizer, PluginIdentity.toolbox])
        XCTAssertFalse(
            report.issues.contains { $0.severity == .error },
            report.issues.map(\.message).joined(separator: "\n"))

        let toolbox = try XCTUnwrap(
            report.packages.first { $0.id == PluginIdentity.toolbox })
        XCTAssertEqual(toolbox.descriptor.detailKind, .toolbox)
        XCTAssertTrue(toolbox.manifest.capabilities.contains(.agentTools))
        XCTAssertEqual(toolbox.manifest.tools.count, 14)
        XCTAssertEqual(
            toolbox.manifest.tools.filter { $0.isMeta }.count, 6)
        XCTAssertEqual(toolbox.origin, .bundled)

        let sidebar = try XCTUnwrap(
            report.packages.first { $0.id == PluginIdentity.workspaceOrganizer })
        XCTAssertEqual(sidebar.descriptor.detailKind, .workspaces)
        XCTAssertEqual(sidebar.manifest.sidebar?.generalGroupTitle, "普通对话")
    }

    func testBrokenPackageDoesNotBlockHealthyOne() throws {
        let root = try makeRoot("bundled")
        try writePackage(
            root: root, folder: "com.example.good",
            manifest: #"{"id":"com.example.good","name":"Good","version":"1.0.0","capabilities":["context"]}"#)
        try writePackage(root: root, folder: "com.example.broken", manifest: "{ not json")

        let report = PluginScanner.scan(roots: [PluginRoot(url: root, origin: .bundled)])

        XCTAssertEqual(report.packages.map(\.id), ["com.example.good"])
        XCTAssertEqual(report.issues.filter { $0.severity == .error }.count, 1)
        XCTAssertTrue(report.issues.contains { $0.directory.lastPathComponent == "com.example.broken" })
    }

    func testMissingManifestIsAnIssueNotACrash() throws {
        let root = try makeRoot("bundled")
        try FileManager.default.createDirectory(
            at: root.appendingPathComponent("not-a-plugin"), withIntermediateDirectories: true)

        let report = PluginScanner.scan(roots: [PluginRoot(url: root, origin: .bundled)])

        XCTAssertTrue(report.packages.isEmpty)
        XCTAssertEqual(report.issues.count, 1)
        XCTAssertEqual(report.issues.first?.severity, .warning)
    }

    func testLaterRootOverridesSameID() throws {
        let bundled = try makeRoot("bundled")
        let user = try makeRoot("user")
        try writePackage(
            root: bundled, folder: "com.example.same",
            manifest: #"{"id":"com.example.same","name":"Bundled","version":"1.0.0","capabilities":["context"]}"#)
        try writePackage(
            root: user, folder: "com.example.same",
            manifest: #"{"id":"com.example.same","name":"User","version":"2.0.0","capabilities":["context"]}"#)

        let report = PluginScanner.scan(roots: [
            PluginRoot(url: bundled, origin: .bundled),
            PluginRoot(url: user, origin: .user),
        ])

        XCTAssertEqual(report.packages.count, 1)
        XCTAssertEqual(report.packages.first?.manifest.name, "User")
        XCTAssertEqual(report.packages.first?.origin, .user)
        XCTAssertTrue(report.issues.contains { $0.severity == .warning })
    }

    func testUnknownCapabilityIsIgnoredWithWarning() throws {
        let root = try makeRoot("bundled")
        try writePackage(
            root: root, folder: "com.example.future",
            manifest: #"{"id":"com.example.future","name":"Future","version":"1.0.0","capabilities":["teleport"]}"#)

        let report = PluginScanner.scan(roots: [PluginRoot(url: root, origin: .bundled)])

        XCTAssertEqual(report.packages.count, 1)
        XCTAssertTrue(report.packages[0].manifest.capabilities.isEmpty)
        XCTAssertTrue(report.issues.contains { $0.message.contains("未知能力") })
    }

    func testHostStartsWithNoPlugins() throws {
        let root = try makeRoot("empty")
        let suite = "flashcat-plugin-host-empty-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        let host = PluginHost(
            settings: PluginSettings(defaults: defaults),
            roots: [PluginRoot(url: root, origin: .user)])

        XCTAssertTrue(host.packages.isEmpty)
        XCTAssertTrue(host.issues.isEmpty)
        XCTAssertFalse(host.hasAgentToolPackages)
        XCTAssertTrue(host.toolSeeds.isEmpty)
    }

    func testHostEnablementPersistsAndToolSeedsSurviveDisable() throws {
        let root = PluginFixtures.repositoryRoot.appendingPathComponent("plugins")
        let suite = "flashcat-plugin-host-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let settings = PluginSettings(defaults: defaults)

        let host = PluginHost(
            settings: settings, roots: [PluginRoot(url: root, origin: .bundled)])
        XCTAssertEqual(host.packages.count, 2)
        XCTAssertTrue(host.isEnabled(PluginIdentity.toolbox))
        XCTAssertEqual(host.toolSeeds.count, 14)
        XCTAssertTrue(host.hasActiveAgentTools)

        host.setEnabled(false, id: PluginIdentity.toolbox)
        XCTAssertFalse(host.isActive(PluginIdentity.toolbox))
        XCTAssertFalse(host.hasActiveAgentTools)
        // 停用不清工具定义，重新打开即可恢复。
        XCTAssertEqual(host.toolSeeds.count, 14)

        let reloaded = PluginHost(
            settings: PluginSettings(defaults: defaults),
            roots: [PluginRoot(url: root, origin: .bundled)])
        XCTAssertFalse(reloaded.isEnabled(PluginIdentity.toolbox))
        XCTAssertTrue(reloaded.isEnabled(PluginIdentity.workspaceOrganizer))
    }

    func testReloadPicksUpNewPluginDirectory() throws {
        let root = try makeRoot("user")
        let suite = "flashcat-plugin-host-reload-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let host = PluginHost(
            settings: PluginSettings(defaults: defaults),
            roots: [PluginRoot(url: root, origin: .user)])
        XCTAssertTrue(host.packages.isEmpty)

        try writePackage(
            root: root, folder: "com.example.late",
            manifest: #"{"id":"com.example.late","name":"Late","version":"1.0.0","capabilities":["context"]}"#)
        host.reload()

        XCTAssertEqual(host.packages.map(\.id), ["com.example.late"])
        XCTAssertTrue(host.isEnabled("com.example.late"))
    }
}
