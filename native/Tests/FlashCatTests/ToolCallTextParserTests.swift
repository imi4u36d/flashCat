// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import XCTest

@testable import FlashCat
@testable import FlashCatCore

final class ToolCallTextParserTests: XCTestCase {
    func testParsesFencedToolBlockAndStripsItFromVisibleText() throws {
        let text = """
            我先读一下。
            ```tool
            {"name":"fs.read","arguments":{"path":"README.md"}}
            ```
            """
        let calls = ToolCallTextParser.calls(in: text)
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls[0].name, "fs.read")
        XCTAssertEqual(calls[0].object?["path"] as? String, "README.md")
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "我先读一下。")
    }

    func testParsesXMLToolCallAndOpenAIFunctionShape() {
        let xml = """
            <tool_call>{"tool":"fs.list","arguments":{"path":"."}}</tool_call>
            """
        XCTAssertEqual(ToolCallTextParser.calls(in: xml).map(\.name), ["fs.list"])
        XCTAssertEqual(ToolCallTextParser.visibleText(xml), "")

        let openAI = """
            ```tool
            {"function":{"name":"fs.search","arguments":"{\\"query\\":\\"cat\\"}"}}
            ```
            """
        let calls = ToolCallTextParser.calls(in: openAI)
        XCTAssertEqual(calls.map(\.name), ["fs.search"])
        XCTAssertEqual(calls.first?.object?["query"] as? String, "cat")
    }

    func testParsesNativeControlTokenCallAndStripsFrame() {
        // Inkling 2 在引擎没开原生工具时会把模板的调用帧直接写进正文。
        let text = """
            <|message_model|>fs.list<|content_invoke_tool_json|>{"name":"fs.list","arguments":{"path":"."}}
            """
        let calls = ToolCallTextParser.calls(in: text)
        XCTAssertEqual(calls.map(\.name), ["fs.list"])
        XCTAssertEqual(calls.first?.object?["path"] as? String, ".")
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "")
    }

    func testParsesTemplateArgsAfterTextAndBraceInsideValue() {
        let text = """
            我先看一眼。
            <|message_model|>fs.read<|content_invoke_tool_json|>{"name":"fs.read","args":{"path":"a{b}.md"}}<|end_message|>
            """
        let calls = ToolCallTextParser.calls(in: text)
        XCTAssertEqual(calls.map(\.name), ["fs.read"])
        XCTAssertEqual(calls.first?.object?["path"] as? String, "a{b}.md")
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "我先看一眼。")
    }

    func testParsesSeveralControlTokenCallsInOneTurn() {
        let text = """
            <|message_model|>fs.list<|content_invoke_tool_json|>{"name":"fs.list","arguments":{"path":"."}}<|end_message|>
            <|message_model|>fs.search<|content_invoke_tool_json|>{"name":"fs.search","arguments":{"query":"TODO"}}<|end_message|>
            """
        XCTAssertEqual(ToolCallTextParser.calls(in: text).map(\.name), ["fs.list", "fs.search"])
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "")
    }

    func testLeavesMalformedControlTokenFrameVisible() {
        let text = """
            <|message_model|>fs.read<|content_invoke_tool_json|>{"name": }
            """
        XCTAssertTrue(ToolCallTextParser.calls(in: text).isEmpty)
        XCTAssertEqual(ToolCallTextParser.visibleText(text), text)
    }

    func testParsesQwenXMLCallAndRestoresParameterTypes() {
        // Qwen3 / MiMo 的模板：函数名和每个参数各占一个标签，非字符串按 JSON 写。
        let text = """
            看下这个文件。
            <tool_call>
            <function=fs.read>
            <parameter=path>
            README.md
            </parameter>
            <parameter=limit>
            20
            </parameter>
            <parameter=filters>
            {"hidden":false}
            </parameter>
            </function>
            </tool_call>
            """
        let calls = ToolCallTextParser.calls(in: text)
        XCTAssertEqual(calls.map(\.name), ["fs.read"])
        XCTAssertEqual(calls.first?.object?["path"] as? String, "README.md")
        XCTAssertEqual(calls.first?.object?["limit"] as? Int, 20)
        let filters = calls.first?.object?["filters"] as? [String: Any]
        XCTAssertEqual(filters?["hidden"] as? Bool, false)
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "看下这个文件。")
    }

    func testParsesMistralToolCallsArray() {
        let text = """
            先看下
            [TOOL_CALLS] [{"name":"fs.list","arguments":{"path":"."}},{"name":"fs.search","arguments":{"query":"TODO"}}]
            再继续
            """
        let calls = ToolCallTextParser.calls(in: text)
        XCTAssertEqual(calls.map(\.name), ["fs.list", "fs.search"])
        XCTAssertEqual(calls.last?.object?["query"] as? String, "TODO")
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "先看下\n\n再继续")
    }

    func testParsesLlamaPythonTagCall() {
        let text = """
            <|python_tag|>{"name":"fs.read","parameters":{"path":"README.md"}}
            """
        let calls = ToolCallTextParser.calls(in: text)
        XCTAssertEqual(calls.map(\.name), ["fs.read"])
        XCTAssertEqual(calls.first?.object?["path"] as? String, "README.md")
        XCTAssertEqual(ToolCallTextParser.visibleText(text), "")
    }

    func testIgnoresPlainJSONAndMalformedBlocks() {
        let text = "这里只是一个例子：{\"name\":\"fs.read\"}，没有工具标记。"
        XCTAssertTrue(ToolCallTextParser.calls(in: text).isEmpty)
        XCTAssertEqual(ToolCallTextParser.visibleText(text), text)

        let malformed = """
            ```tool
            {"name": }
            ```
            """
        XCTAssertTrue(ToolCallTextParser.calls(in: malformed).isEmpty)
        XCTAssertEqual(ToolCallTextParser.visibleText(malformed), "")
    }
}
