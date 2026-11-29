// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCatCore

/// 项目树的核心投影：工作目录、普通对话、置顶、搜索、筛选与排序。
final class WorkspaceOrganizerTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_765_000_800)

    private func workspace(_ name: String, index: Int = 0) -> Workspace {
        Workspace(path: "/tmp/\(name)", name: name, sortIndex: index)
    }

    private func thread(
        _ id: String, title: String, workspaceID: String? = nil,
        updatedAgo: TimeInterval = 0, pinnedAgo: TimeInterval? = nil,
        body: String = ""
    ) -> ChatThread {
        ChatThread(
            id: id,
            title: title,
            updatedAt: now.addingTimeInterval(-updatedAgo),
            pinnedAt: pinnedAgo.map { now.addingTimeInterval(-$0) },
            workspaceID: workspaceID,
            messages: [
                ChatMessage(
                    role: "user", content: body.isEmpty ? title : body, createdAt: now)
            ])
    }

    private func snapshot(
        _ threads: [ChatThread], workspaces: [Workspace], query: SidebarQuery = SidebarQuery()
    ) -> SidebarSnapshot {
        WorkspaceOrganizer().snapshot(
            threads: threads, workspaces: workspaces, query: query)
    }

    func testGroupsByWorkingDirectoryAndKeepsGeneralLast() {
        let workspaces = [workspace("alpha", index: 0), workspace("beta", index: 1)]
        let threads = [
            thread("a1", title: "A 一", workspaceID: "/tmp/alpha", updatedAgo: 10),
            thread("b1", title: "B 一", workspaceID: "/tmp/beta", updatedAgo: 20),
            thread("u1", title: "没有工作目录", updatedAgo: 30),
        ]

        let result = snapshot(threads, workspaces: workspaces)

        XCTAssertEqual(result.projects.map(\.name), ["alpha", "beta", "普通对话"])
        XCTAssertEqual(result.projects[0].tasks.map(\.id), ["a1"])
        XCTAssertEqual(result.projects[1].tasks.map(\.id), ["b1"])
        XCTAssertEqual(result.projects[2].tasks.map(\.id), ["u1"])
        XCTAssertTrue(result.projects[2].isGeneral)
        XCTAssertNil(result.projects[2].path)
        XCTAssertEqual(result.totalTasks, 3)
        XCTAssertFalse(result.isFiltered)
    }

    func testGeneralStaysLastEvenWhenProjectsAreEmpty() {
        let workspaces = [workspace("alpha")]
        let threads = [thread("u1", title: "旧会话", updatedAgo: 1)]

        let result = snapshot(threads, workspaces: workspaces)

        XCTAssertEqual(result.projects.map(\.name), ["alpha", "普通对话"])
        XCTAssertTrue(result.projects[0].tasks.isEmpty)
        XCTAssertEqual(result.projects[1].tasks.map(\.id), ["u1"])
    }

    func testTaskForUnknownDirectoryFallsBackToGeneral() {
        let threads = [thread("lost", title: "旧目录任务", workspaceID: "/tmp/gone")]

        let result = snapshot(threads, workspaces: [])

        XCTAssertEqual(result.projects.map(\.name), ["普通对话"])
        XCTAssertEqual(result.projects[0].tasks.map(\.id), ["lost"])
    }

    func testPinnedProjectsComeFirst() {
        let pinnedAt = now.addingTimeInterval(-5)
        let workspaces = [
            workspace("alpha", index: 0),
            Workspace(
                path: "/tmp/beta", name: "beta", sortIndex: 1, pinnedAt: pinnedAt),
        ]
        let threads = [
            thread("a1", title: "A", workspaceID: "/tmp/alpha", updatedAgo: 1),
            thread("b1", title: "B", workspaceID: "/tmp/beta", updatedAgo: 100),
        ]

        let result = snapshot(threads, workspaces: workspaces)

        XCTAssertEqual(result.projects.map(\.name), ["beta", "alpha"])
        XCTAssertTrue(result.projects[0].isPinned)
        XCTAssertFalse(result.projects[1].isPinned)
    }

    func testPinnedTasksComeFirstAndNewestPinWins() {
        let workspaces = [workspace("alpha")]
        let threads = [
            thread("plain", title: "普通", workspaceID: "/tmp/alpha", updatedAgo: 1),
            thread(
                "pinOld", title: "旧置顶", workspaceID: "/tmp/alpha",
                updatedAgo: 100, pinnedAgo: 50),
            thread(
                "pinNew", title: "新置顶", workspaceID: "/tmp/alpha",
                updatedAgo: 200, pinnedAgo: 5),
        ]

        let result = snapshot(threads, workspaces: workspaces)

        XCTAssertEqual(result.projects[0].tasks.map(\.id), ["pinNew", "pinOld", "plain"])
        XCTAssertTrue(result.projects[0].tasks[0].isPinned)
        XCTAssertFalse(result.projects[0].tasks[2].isPinned)
    }

    func testSearchMatchesTitleBodyProjectAndGeneralName() {
        let workspaces = [workspace("flashCat"), workspace("other", index: 1)]
        let threads = [
            thread(
                "a1", title: "侧栏改版", workspaceID: "/tmp/flashCat",
                body: "把工作区改成项目树"),
            thread("b1", title: "别的任务", workspaceID: "/tmp/other", body: "无关内容"),
            thread("u1", title: "普通问题", body: "没有项目"),
        ]

        let byTitle = snapshot(threads, workspaces: workspaces, query: SidebarQuery(search: "侧栏"))
        XCTAssertEqual(byTitle.projects.flatMap(\.tasks).map(\.id), ["a1"])

        let byBody = snapshot(threads, workspaces: workspaces, query: SidebarQuery(search: "项目树"))
        XCTAssertEqual(byBody.projects.flatMap(\.tasks).map(\.id), ["a1"])

        let byProject = snapshot(
            threads, workspaces: workspaces, query: SidebarQuery(search: "flash"))
        XCTAssertEqual(byProject.projects.map(\.name), ["flashCat"])
        XCTAssertEqual(byProject.projects[0].tasks.map(\.id), ["a1"])
        XCTAssertTrue(byProject.isFiltered)

        let byGeneral = snapshot(
            threads, workspaces: workspaces, query: SidebarQuery(search: "普通对话"))
        XCTAssertEqual(byGeneral.projects.map(\.name), ["普通对话"])
        XCTAssertEqual(byGeneral.projects[0].tasks.map(\.id), ["u1"])

        let byEnglishGeneral = snapshot(
            threads, workspaces: workspaces, query: SidebarQuery(search: "General"))
        XCTAssertEqual(byEnglishGeneral.projects.map(\.name), ["普通对话"])
    }

    func testPinnedCurrentAndGeneralFilters() {
        let workspaces = [workspace("alpha"), workspace("beta", index: 1)]
        let threads = [
            thread("a1", title: "A", workspaceID: "/tmp/alpha", pinnedAgo: 1),
            thread("a2", title: "A2", workspaceID: "/tmp/alpha"),
            thread("b1", title: "B", workspaceID: "/tmp/beta", pinnedAgo: 2),
            thread("u1", title: "U", pinnedAgo: 3),
        ]

        let pinned = snapshot(
            threads, workspaces: workspaces, query: SidebarQuery(filter: .pinned))
        XCTAssertEqual(Set(pinned.projects.flatMap(\.tasks).map(\.id)), ["a1", "b1", "u1"])
        let pinnedAlpha = pinned.projects.first { $0.name == "alpha" }
        XCTAssertEqual(pinnedAlpha?.tasks.map(\.id), ["a1"])

        let current = snapshot(
            threads, workspaces: workspaces,
            query: SidebarQuery(filter: .current, currentWorkspaceID: "/tmp/alpha"))
        XCTAssertEqual(current.projects.map(\.name), ["alpha"])
        XCTAssertEqual(current.projects[0].tasks.map(\.id), ["a1", "a2"])

        let general = snapshot(
            threads, workspaces: workspaces, query: SidebarQuery(filter: .general))
        XCTAssertEqual(general.projects.map(\.name), ["普通对话"])
        XCTAssertEqual(general.projects[0].tasks.map(\.id), ["u1"])
    }

    func testSortByNameAndRecentActivity() {
        let workspaces = [workspace("zeta", index: 0), workspace("alpha", index: 1)]
        let threads = [
            thread("z1", title: "Z", workspaceID: "/tmp/zeta", updatedAgo: 1),
            thread("a1", title: "A", workspaceID: "/tmp/alpha", updatedAgo: 10),
        ]

        let byName = snapshot(
            threads, workspaces: workspaces,
            query: SidebarQuery(sortByName: true))
        XCTAssertEqual(byName.projects.map(\.name), ["alpha", "zeta"])

        let byRecent = snapshot(threads, workspaces: workspaces)
        XCTAssertEqual(byRecent.projects.map(\.name), ["zeta", "alpha"])
    }

    func testFilteringHidesEmptyProjects() {
        let workspaces = [workspace("alpha"), workspace("empty", index: 1)]
        let threads = [thread("a1", title: "命中", workspaceID: "/tmp/alpha")]

        let result = snapshot(
            threads, workspaces: workspaces, query: SidebarQuery(search: "命中"))
        XCTAssertEqual(result.projects.map(\.name), ["alpha"])
        XCTAssertFalse(result.projects.contains { $0.name == "empty" })
    }

    func testPresentationComesFromPluginManifest() throws {
        let manifest = try PluginFixtures.manifest(PluginIdentity.workspaceOrganizer)
        let sidebar = try XCTUnwrap(manifest.sidebar)
        let organizer = WorkspaceOrganizer(presentation: sidebar)

        let result = organizer.snapshot(
            threads: [thread("u1", title: "未归属")], workspaces: [],
            query: SidebarQuery())

        XCTAssertEqual(result.title, sidebar.title)
        XCTAssertEqual(result.projects.map(\.name), [sidebar.generalGroupTitle])
        XCTAssertEqual(result.projects.first?.id, sidebar.generalGroupID)
    }
}
