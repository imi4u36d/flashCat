// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCatKit

final class EngineCoreTests: XCTestCase {

    // MARK: engine identity

    func testDefaultPortsAndRangesDoNotCollide() {
        XCTAssertEqual(EngineID.splash.defaultPort, 8000)
        XCTAssertEqual(EngineID.omlx.defaultPort, 8100)
        XCTAssertEqual(EngineID.mtplx.defaultPort, 8200)
        XCTAssertEqual(EngineID.mlxServe.defaultPort, 8300)
        for id in EngineCatalog.allIDs {
            XCTAssertEqual(id.portRange.count, 20)
            XCTAssertEqual(id.portRange.first, id.defaultPort)
        }
    }

    func testEachEngineKeepsOnlyTheSwitchesItSupports() {
        XCTAssertEqual(EngineID.omlx.switchMode, .hot)
        XCTAssertEqual(EngineID.mtplx.switchMode, .restart)
        XCTAssertEqual(EngineID.splash.switchMode, .restart)
        XCTAssertEqual(EngineID.mlxServe.switchMode, .hot)
        XCTAssertEqual(EngineID.splash.descriptor.modelLayout, .nested)
        XCTAssertTrue(EngineID.omlx.capabilities.contains(.hotLoad))
        XCTAssertTrue(EngineID.mtplx.capabilities.contains(.mtp))
        XCTAssertTrue(EngineID.mlxServe.capabilities.contains(.hotLoad))
    }

    func testFirstPartyEngineCatalogIsCompleteAndPortBandsDoNotCollide() {
        let ids = EngineCatalog.allIDs
        XCTAssertEqual(ids, [.splash, .omlx, .mtplx, .mlxServe])
        var seen = Set<Int>()
        for id in ids {
            let descriptor = EngineCatalog.descriptor(for: id)
            XCTAssertEqual(descriptor.id, id)
            XCTAssertFalse(descriptor.displayName.isEmpty)
            XCTAssertTrue(
                seen.insert(descriptor.defaultPort).inserted,
                "duplicate default port for \(id.rawValue)")
        }
    }

    func testManifestCanDescribeModelControlWithoutEngineSpecificBranches() throws {
        let json = """
            {
              "schemaVersion": 1,
              "id": "mlx-serve",
              "name": "MLX-Serve",
              "version": "26.11.1",
              "kind": "download",
              "arch": "arm64",
              "minMacOS": "26.4",
              "entrypoint": "mlx-serve",
              "launchProfiles": {"default": {"args": ["--serve", "--port", "{port}"]}},
              "health": {"path": "/health", "readyStatus": 200},
              "defaultPort": 8300,
              "modelSwitch": "hot",
              "capabilities": ["chat", "hot-load"],
              "adapter": "mlx-serve",
              "modelControl": {
                "load": {
                  "method": "POST",
                  "path": "/v1/load-model",
                  "body": {"model": "{model}", "default": true}
                },
                "unload": {
                  "method": "POST",
                  "path": "/v1/unload-model",
                  "body": {"model": "{model}"}
                }
              }
            }
            """
        let manifest = try JSONDecoder().decode(EngineManifest.self, from: Data(json.utf8))
        let descriptor = EngineDescriptor.resolve(manifest: manifest)
        XCTAssertEqual(descriptor.adapter, .mlxServe)
        XCTAssertEqual(descriptor.modelControl?.load?.path, "/v1/load-model")
        XCTAssertEqual(descriptor.modelControl?.load?.body?["model"], .string("{model}"))
        XCTAssertEqual(descriptor.modelControl?.load?.body?["default"], .bool(true))
    }

    /// Splash 1.6 起服务端会在带 tools 的请求里把调用解析成 tool_calls，但旧 pack
    /// 的 manifest 没声明这一位；按版本补上，1.4/1.5 不能补。
    func testSplashPacksAdvertiseToolUseFrom16On() {
        func descriptor(_ version: String) -> EngineDescriptor {
            EngineDescriptor.resolve(
                manifest: EngineManifest(
                    id: .splash, name: "Splash", version: version, kind: .download,
                    entrypoint: "python/bin/python3",
                    launchProfiles: ["local": EngineLaunchProfile(args: ["serve"])],
                    health: EngineHealthSpec(path: "/ready"),
                    defaultPort: 8000, modelSwitch: .restart,
                    capabilities: [.chat, .streaming], adapter: .splash))
        }

        XCTAssertFalse(descriptor("1.4.1").capabilitySet.contains(.toolUse))
        XCTAssertFalse(descriptor("1.5.0").capabilitySet.contains(.toolUse))
        XCTAssertTrue(descriptor("1.6.0").capabilitySet.contains(.toolUse))
        XCTAssertTrue(descriptor("1.7.3").capabilitySet.contains(.toolUse))
    }

    func testUnknownCapabilityIsPreservedInsteadOfThrowing() throws {
        let decoded = try JSONDecoder().decode(
            EngineCapability.self,
            from: Data("\"teleportation\"".utf8))
        XCTAssertEqual(decoded.rawValue, "teleportation")
        XCTAssertEqual(decoded.displayName, "teleportation")
    }

    // MARK: version ordering

    func testVersionOrderPrefersLatest() {
        XCTAssertTrue(EngineVersionOrder.isNewer("0.7.2", than: "0.7.0"))
        XCTAssertTrue(EngineVersionOrder.isNewer("0.10.0", than: "0.9.9"))
        XCTAssertFalse(EngineVersionOrder.isNewer("0.7.2", than: "0.7.2"))
        // A prerelease sorts before its release, so an RC never shadows it.
        XCTAssertFalse(EngineVersionOrder.isNewer("1.0.0-rc1", than: "1.0.0"))
        // oMLX does not use a dash: `0.8.0rc1` must still sort below `0.8.0`.
        XCTAssertFalse(EngineVersionOrder.isNewer("0.8.0rc1", than: "0.8.0"))
        XCTAssertTrue(EngineVersionOrder.isNewer("0.8.0", than: "0.8.0rc1"))
        XCTAssertTrue(EngineVersionOrder.isNewer("0.8.1", than: "0.8.0rc1"))
        // Inline development suffixes follow the same rule.
        XCTAssertFalse(EngineVersionOrder.isNewer("0.7.4.dev1", than: "0.7.4"))
        XCTAssertTrue(EngineVersionOrder.isNewer("0.7.4.dev2", than: "0.7.4.dev1"))
        // Numeric segments still win over the suffix.
        XCTAssertTrue(EngineVersionOrder.isNewer("0.7.4.dev1", than: "0.7.3"))
    }

    // MARK: manifest

    func testManifestRoundTripsAndExpandsTemplates() throws {
        let manifest = EngineManifest(
            id: .mtplx,
            name: "MTPLX",
            version: "2.12.2",
            kind: .bundled,
            entrypoint: "python/bin/python3",
            launchProfiles: [
                "default": EngineLaunchProfile(
                    args: [
                        "-m", "mtplx.cli", "serve", "--model", "{model}",
                        "--port", "{port}", "--model-search-dir", "{models}",
                    ])
            ],
            health: EngineHealthSpec(path: "/health"),
            status: ["/v1/mtplx/snapshot"],
            defaultPort: 8200,
            modelSwitch: .restart,
            capabilities: [.chat, .streaming])

        let data = try JSONEncoder().encode(manifest)
        let restored = try JSONDecoder().decode(EngineManifest.self, from: data)
        XCTAssertEqual(restored.id, .mtplx)
        XCTAssertEqual(restored.launchProfiles["default"]?.args.count, 9)

        let values = ["model": "/m/a", "port": "8200", "models": "/m"]
        let expanded = EngineTemplate.expand(restored.launchProfiles["default"]!.args, context: values)
        XCTAssertEqual(expanded[4], "/m/a")
        XCTAssertEqual(expanded[6], "8200")
        XCTAssertEqual(expanded[8], "/m")
        XCTAssertEqual(EngineTemplate.unresolvedPlaceholders(expanded), [])
    }

    func testUnresolvedPlaceholdersAreReportedNotSwallowed() {
        let expanded = EngineTemplate.expand(["--model", "{model}"], context: [:])
        XCTAssertEqual(EngineTemplate.unresolvedPlaceholders(expanded), ["{model}"])
    }

    /// mlx-serve 的包模板把同时常驻数钉在 1；画图要对话 + 图像两份权重同时
    /// 在，装配参数时得就地把这个值抬上去，而不是再补一个重复的开关。
    func testResidentModelLimitIsRaisedInPlace() {
        let pinned = ["--serve", "--max-resident-models", "1", "--metrics"]
        XCTAssertEqual(
            EngineTemplate.raisingIntegerFlag("--max-resident-models", toAtLeast: 2, in: pinned),
            ["--serve", "--max-resident-models", "2", "--metrics"])

        let roomy = ["--max-resident-models", "3"]
        XCTAssertEqual(
            EngineTemplate.raisingIntegerFlag("--max-resident-models", toAtLeast: 2, in: roomy),
            roomy)

        XCTAssertEqual(
            EngineTemplate.raisingIntegerFlag("--max-resident-models", toAtLeast: 2, in: ["--serve"]),
            ["--serve", "--max-resident-models", "2"])
    }

    // MARK: ports

    func testPortAllocatorSkipsBusyPortsInsideTheRange() {
        let busy: Set<Int> = [8100, 8101, 8102]
        let chosen = EnginePortAllocator.allocate(
            for: .omlx,
            preferred: 8100,
            taken: busy,
            isOpen: { busy.contains($0) })
        XCTAssertEqual(chosen, 8103)
    }

    func testPortAllocatorFallsBackOutsideAFullRange() {
        // 引擎端口是内部细节：整段被占时继续找，不把「换个端口」推给读者。
        let busy = Set(EngineID.omlx.portRange)
        let chosen = EnginePortAllocator.allocate(
            for: .omlx,
            preferred: 8100,
            taken: busy,
            isOpen: { busy.contains($0) })
        XCTAssertEqual(chosen, 1024)
    }

    func testPortAllocatorHonoursReservedPortsOutsideTheRange() {
        // 网关口与控制端口即使在段外、即使监听还没起来，也不能被引擎抢走。
        let busy = Set(EngineID.omlx.portRange).union([1024, 1025])
        let chosen = EnginePortAllocator.allocate(
            for: .omlx,
            preferred: 8100,
            taken: busy,
            isOpen: { busy.contains($0) })
        XCTAssertEqual(chosen, 1026)
    }

    func testPortAllocatorPrefersTheRequestedPortWhenFree() {
        let chosen = EnginePortAllocator.allocate(
            for: .splash,
            preferred: 8123,
            taken: [],
            isOpen: { _ in false })
        XCTAssertEqual(chosen, 8123)
    }

    // MARK: real packs

    /// The repo's built packs are the only place a real manifest exists; skip
    /// when the suite runs somewhere without them.
    func testVendoredManifestsDecode() throws {
        let repo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // FlashCatKitTests
            .deletingLastPathComponent()  // Tests
            .deletingLastPathComponent()  // native
            .deletingLastPathComponent()  // repo root
            .appendingPathComponent("vendor/engines")
        guard FileManager.default.fileExists(atPath: repo.path) else {
            throw XCTSkip("vendor/engines is not present")
        }

        let engines = (try? FileManager.default.contentsOfDirectory(atPath: repo.path)) ?? []
        XCTAssertFalse(engines.isEmpty)
        for engine in engines {
            let engineDir = repo.appendingPathComponent(engine)
            let versions = (try? FileManager.default.contentsOfDirectory(atPath: engineDir.path)) ?? []
            for version in versions {
                let root = engineDir.appendingPathComponent(version)
                guard FileManager.default.fileExists(atPath: root.appendingPathComponent("manifest.json").path) else {
                    continue
                }
                let installation = try XCTUnwrap(
                    EngineInstallation.load(root: root),
                    "manifest failed to decode: \(root.path)")
                XCTAssertEqual(installation.id.rawValue, engine)
                XCTAssertEqual(installation.version, version)
                // Every profile a pack ships must bind the port the app claims;
                // splash ships "hub" and "local" instead of one "default".
                XCTAssertFalse(installation.manifest.launchProfiles.isEmpty)
                for (name, profile) in installation.manifest.launchProfiles {
                    XCTAssertTrue(
                        profile.args.contains("{port}"),
                        "\(engine)/\(version) profile \(name) dropped the port placeholder")
                }
            }
        }
    }
}
