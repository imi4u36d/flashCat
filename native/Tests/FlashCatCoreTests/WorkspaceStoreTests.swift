// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCatCore

final class WorkspaceStoreTests: XCTestCase {
    private var directory: URL!
    private var fileURL: URL!
    private var root: URL!
    private var fileManager: FileManager { .default }

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("flashcat-workspaces-\(UUID().uuidString)", isDirectory: true)
        root = directory.appendingPathComponent("root", isDirectory: true)
        fileURL = directory.appendingPathComponent("workspaces.json")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    func testAddAndRemoveWorkingDirectoryPersists() throws {
        let alpha = directory.appendingPathComponent("alpha", isDirectory: true)
        let beta = directory.appendingPathComponent("beta", isDirectory: true)
        try FileManager.default.createDirectory(at: alpha, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: beta, withIntermediateDirectories: true)

        let store = WorkspaceStore(fileURL: fileURL)
        XCTAssertNotNil(store.addWorkingDirectory(atPath: alpha.path))
        XCTAssertNotNil(store.addWorkingDirectory(atPath: beta.path))
        XCTAssertNotNil(store.addWorkingDirectory(atPath: alpha.path))
        XCTAssertEqual(store.workspaces.map(\.name), ["alpha", "beta"])

        let reloaded = WorkspaceStore(fileURL: fileURL)
        XCTAssertEqual(reloaded.workspaces.map(\.name), ["alpha", "beta"])

        reloaded.removeProject(id: alpha.standardizedFileURL.path)
        XCTAssertEqual(reloaded.workspaces.map(\.name), ["beta"])
        XCTAssertEqual(
            WorkspaceStore(fileURL: fileURL).workspaces.map(\.name), ["beta"])
    }

    func testPinnedProjectPersists() throws {
        let alpha = directory.appendingPathComponent("alpha", isDirectory: true)
        let beta = directory.appendingPathComponent("beta", isDirectory: true)
        try FileManager.default.createDirectory(at: alpha, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: beta, withIntermediateDirectories: true)
        let store = WorkspaceStore(fileURL: fileURL)
        store.addWorkingDirectory(atPath: alpha.path)
        store.addWorkingDirectory(atPath: beta.path)
        store.setPinned(true, id: beta.standardizedFileURL.path)
        XCTAssertTrue(
            WorkspaceStore(fileURL: fileURL).workspaces
                .first { $0.path == beta.standardizedFileURL.path }?.pinned == true)
        store.setPinned(false, id: beta.standardizedFileURL.path)
        XCTAssertFalse(
            WorkspaceStore(fileURL: fileURL).workspaces
                .first { $0.path == beta.standardizedFileURL.path }?.pinned == true)
    }

    func testOpeningAFolderDoesNotScanItsChildren() throws {
        let child = root.appendingPathComponent("native", isDirectory: true)
        try FileManager.default.createDirectory(at: child, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(
            at: child.appendingPathComponent(".git", isDirectory: true),
            withIntermediateDirectories: true)

        let store = WorkspaceStore(fileURL: fileURL)
        XCTAssertTrue(store.workspaces.isEmpty)
        XCTAssertNotNil(store.addWorkingDirectory(atPath: root.path))
        XCTAssertEqual(store.workspaces.map(\.name), ["root"])
    }

    func testLegacyRootBecomesOneWorkingDirectoryAndChildrenAreDropped() throws {
        let native = root.appendingPathComponent("native", isDirectory: true)
        try FileManager.default.createDirectory(at: native, withIntermediateDirectories: true)
        let created = Date(timeIntervalSince1970: 100)
        let legacyWorkspaces = [
            Workspace(path: root.standardizedFileURL.path, name: "root", sortIndex: 0, createdAt: created),
            Workspace(path: native.standardizedFileURL.path, name: "native", sortIndex: 1, createdAt: created),
        ]
        let legacy = LegacySnapshot(rootPath: root.standardizedFileURL.path, workspaces: legacyWorkspaces)
        try JSONEncoder().encode(legacy).write(to: fileURL)

        let store = WorkspaceStore(fileURL: fileURL)
        XCTAssertEqual(store.workspaces.map(\.name), ["root"])
        XCTAssertEqual(store.workspaces.map(\.path), [root.standardizedFileURL.path])

        let reloaded = WorkspaceStore(fileURL: fileURL)
        XCTAssertEqual(reloaded.workspaces.map(\.name), ["root"])

        let object = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(contentsOf: fileURL)) as? [String: Any])
        XCTAssertNil(object["rootPath"])
        XCTAssertEqual(object["version"] as? Int, 2)
    }

    private struct LegacySnapshot: Encodable {
        let rootPath: String?
        let workspaces: [Workspace]
    }
}
