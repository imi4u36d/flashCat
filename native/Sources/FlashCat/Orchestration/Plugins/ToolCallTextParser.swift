// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

/// 解析模型写进正文里的工具调用。
///
/// token 层没有统一标准：OpenAI 只规范了 API 上的 `tool_calls` 结构，每个模型
/// 家族的聊天模板各写各的标签。这里按标记认方言，不按模型名分派——同一个
/// `<tool_call>` 里既可能是 Hermes 的 JSON，也可能是 Qwen3 的 XML：
///
/// - ` ```tool {…} ` / `<tool_call>{…}</tool_call>`：本应用约定与 Hermes 系
/// - `<tool_call><function=NAME><parameter=k>v</parameter></function></tool_call>`：Qwen3 / MiMo
/// - `<|message_model|>NAME<|content_invoke_tool_json|>{…}<|end_message|>`：Inkling 2
/// - `[TOOL_CALLS] [{…}]`：Mistral / Devstral
/// - `<|python_tag|>{…}`：Llama 3.x
///
/// 只在引擎没有返回原生 `tool_calls` 时使用。显式的 `tool` / `<tool_call>` 块
/// 解析失败也从正文摘掉；模型原生标记只有解析出调用才摘，认不出的留在正文里，
/// 至少用户能看到模型写了什么。
enum ToolCallTextParser {
    private static let blockPatterns = [
        #"<tool_call>\s*([\s\S]*?)\s*</tool_call>"#,
        #"```(?:tool|tool_call)[ \t]*\r?\n([\s\S]*?)```"#,
    ]

    private static let inklingMessageMarker = "<|message_model|>"
    private static let inklingInvokeMarker = "<|content_invoke_tool_json|>"
    private static let inklingEndMarker = "<|end_message|>"
    private static let mistralMarker = "[TOOL_CALLS]"
    private static let pythonTagMarker = "<|python_tag|>"

    static func calls(in text: String) -> [ChatToolCall] {
        scan(text).matches.flatMap(\.calls)
    }

    /// 从可见正文里拿掉工具块。工具执行会显示成原生工具卡，正文里再留一段
    /// JSON 只会让用户看到两遍。
    static func visibleText(_ text: String) -> String {
        let found = scan(text)
        var visible = removing(found.blockRanges + found.matches.map(\.range), from: text)
        visible = visible.replacingOccurrences(
            of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
        return visible.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Scan

    /// 一段被认出来的调用：可能一次带多个（Mistral 的数组），整体占一个区间。
    private struct Match {
        let calls: [ChatToolCall]
        let range: Range<String.Index>
    }

    /// 显式工具块：整个匹配区间要摘掉，解析用括号里的正文。
    private struct Block {
        let inner: String
        let range: Range<String.Index>
    }

    private struct Scan {
        let matches: [Match]
        let blockRanges: [Range<String.Index>]
    }

    private static func scan(_ text: String) -> Scan {
        var matches: [Match] = []
        var blockRanges: [Range<String.Index>] = []
        for block in blocks(in: text) {
            blockRanges.append(block.range)
            let calls = parsedCalls(in: block)
            if !calls.isEmpty {
                matches.append(Match(calls: calls, range: block.range))
            }
        }
        matches += inklingMatches(in: text)
        matches += mistralMatches(in: text)
        matches += pythonTagMatches(in: text)
        return Scan(
            matches: matches.sorted { $0.range.lowerBound < $1.range.lowerBound },
            blockRanges: blockRanges)
    }

    private static func blocks(in text: String) -> [Block] {
        var result: [Block] = []
        for pattern in blockPatterns {
            guard
                let regex = try? NSRegularExpression(
                    pattern: pattern, options: [])
            else { continue }
            let range = NSRange(text.startIndex..., in: text)
            for match in regex.matches(in: text, range: range) {
                guard match.numberOfRanges > 1,
                    let innerRange = Range(match.range(at: 1), in: text),
                    let wholeRange = Range(match.range, in: text)
                else { continue }
                result.append(Block(inner: String(text[innerRange]), range: wholeRange))
            }
        }
        return result
    }

    /// 同一个 `<tool_call>` 里两种布局都试：Hermes 的 JSON 和 Qwen3 的 XML。
    private static func parsedCalls(in block: Block) -> [ChatToolCall] {
        if let call = parse(block.inner, nameHint: nil) { return [call] }
        return qwenCalls(in: block.inner)
    }

    // MARK: - Qwen3 XML

    /// Qwen3 系（以及照它模板的 MiMo）的调用布局：函数名与每个参数各占一个标签，
    /// 参数值直接写文本，非字符串按 JSON 写。
    private static func qwenCalls(in block: String) -> [ChatToolCall] {
        guard
            let functionRegex = try? NSRegularExpression(
                pattern: #"<function=([^>\s]+)>([\s\S]*?)</function>"#),
            let parameterRegex = try? NSRegularExpression(
                pattern: #"<parameter=([^>\s]+)>\s*([\s\S]*?)\s*</parameter>"#)
        else { return [] }

        var calls: [ChatToolCall] = []
        for function in functionRegex.matches(
            in: block, range: NSRange(block.startIndex..., in: block))
        {
            guard function.numberOfRanges > 2,
                let nameRange = Range(function.range(at: 1), in: block),
                let bodyRange = Range(function.range(at: 2), in: block)
            else { continue }
            let body = String(block[bodyRange])
            var arguments: [String: Any] = [:]
            for parameter in parameterRegex.matches(
                in: body, range: NSRange(body.startIndex..., in: body))
            {
                guard parameter.numberOfRanges > 2,
                    let keyRange = Range(parameter.range(at: 1), in: body),
                    let valueRange = Range(parameter.range(at: 2), in: body)
                else { continue }
                arguments[String(body[keyRange])] = parameterValue(String(body[valueRange]))
            }
            calls.append(
                ChatToolCall(
                    id: "text-\(UUID().uuidString)", name: String(block[nameRange]),
                    arguments: encodeArguments(arguments)))
        }
        return calls
    }

    /// Qwen 把非字符串参数按 JSON 写；能解析成 JSON 的都还原类型，其余当文本。
    private static func parameterValue(_ raw: String) -> Any {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = trimmed.data(using: .utf8),
            let value = try? JSONSerialization.jsonObject(
                with: data, options: [.fragmentsAllowed])
        else { return trimmed }
        return value
    }

    // MARK: - Inkling 2

    /// Inkling 2 的调用帧：`<|message_model|>NAME<|content_invoke_tool_json|>{…}`，
    /// 帧尾 `<|end_message|>` 可能被引擎吃掉，JSON 后面就是结尾。
    private static func inklingMatches(in text: String) -> [Match] {
        var matches: [Match] = []
        var searchStart = text.startIndex
        while let marker = text.range(of: inklingInvokeMarker, range: searchStart..<text.endIndex) {
            searchStart = marker.upperBound
            guard
                let header = text.range(
                    of: inklingMessageMarker, options: .backwards,
                    range: text.startIndex..<marker.lowerBound)
            else { continue }
            let name = text[header.upperBound..<marker.lowerBound]
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard
                isToolName(name),
                let jsonStart = startOfValue(in: text, after: marker.upperBound),
                text[jsonStart] == "{",
                let jsonEnd = endOfJSONValue(in: text, from: jsonStart),
                let call = parse(String(text[jsonStart...jsonEnd]), nameHint: name)
            else { continue }

            var rangeEnd = text.index(after: jsonEnd)
            var cursor = rangeEnd
            while cursor < text.endIndex, text[cursor].isWhitespace {
                cursor = text.index(after: cursor)
            }
            if text[cursor...].hasPrefix(inklingEndMarker) {
                rangeEnd = text.index(cursor, offsetBy: inklingEndMarker.count)
            }
            matches.append(
                Match(calls: [call], range: header.lowerBound..<rangeEnd))
            searchStart = rangeEnd
        }
        return matches
    }

    /// 帧头必须是像工具 id 的名字，免得把正文里前后两段话之间的
    /// `<|message_model|>` 误认成调用。
    private static func isToolName(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 80 else { return false }
        return !name.contains(where: { $0.isWhitespace || "<>{}|\\\"".contains($0) })
    }

    // MARK: - Mistral / Llama

    /// Mistral / Devstral 把调用写成 `[TOOL_CALLS]` 加一个 JSON 数组。
    private static func mistralMatches(in text: String) -> [Match] {
        var matches: [Match] = []
        var searchStart = text.startIndex
        while let marker = text.range(of: mistralMarker, range: searchStart..<text.endIndex) {
            searchStart = marker.upperBound
            guard
                let valueStart = startOfValue(in: text, after: marker.upperBound),
                let valueEnd = endOfJSONValue(in: text, from: valueStart),
                let calls = mistralCalls(in: String(text[valueStart...valueEnd]))
            else { continue }
            let rangeEnd = text.index(after: valueEnd)
            matches.append(Match(calls: calls, range: marker.lowerBound..<rangeEnd))
            searchStart = rangeEnd
        }
        return matches
    }

    private static func mistralCalls(in json: String) -> [ChatToolCall]? {
        guard let data = json.data(using: .utf8),
            let value = try? JSONSerialization.jsonObject(with: data)
        else { return nil }
        let payloads: [[String: Any]]
        if let array = value as? [[String: Any]] {
            payloads = array
        } else if let object = value as? [String: Any] {
            payloads = [object]
        } else {
            return nil
        }
        let calls = payloads.compactMap { call(from: $0, nameHint: nil) }
        return calls.isEmpty ? nil : calls
    }

    /// Llama 3.x 的调用是 `<|python_tag|>` 加一个 JSON 对象。
    private static func pythonTagMatches(in text: String) -> [Match] {
        var matches: [Match] = []
        var searchStart = text.startIndex
        while let marker = text.range(of: pythonTagMarker, range: searchStart..<text.endIndex) {
            searchStart = marker.upperBound
            guard
                let valueStart = startOfValue(in: text, after: marker.upperBound),
                text[valueStart] == "{",
                let valueEnd = endOfJSONValue(in: text, from: valueStart),
                let call = parse(String(text[valueStart...valueEnd]), nameHint: nil)
            else { continue }
            let rangeEnd = text.index(after: valueEnd)
            matches.append(Match(calls: [call], range: marker.lowerBound..<rangeEnd))
            searchStart = rangeEnd
        }
        return matches
    }

    // MARK: - JSON helpers

    /// JSON 值（对象或数组）的起点：标记后面的第一个非空白字符。
    private static func startOfValue(in text: String, after index: String.Index) -> String.Index? {
        guard let start = text[index...].firstIndex(where: { !$0.isWhitespace }),
            text[start] == "{" || text[start] == "["
        else { return nil }
        return start
    }

    /// 从 `{` 或 `[` 起找配对的收尾符：字符串与转义不参与计数，参数值里出现
    /// 大括号也不会截断。
    private static func endOfJSONValue(in text: String, from start: String.Index) -> String.Index? {
        let isObject = text[start] == "{"
        let closing: Character = isObject ? "}" : "]"
        var depth = 0
        var inString = false
        var escaped = false
        var index = start
        while index < text.endIndex {
            let character = text[index]
            if inString {
                if escaped {
                    escaped = false
                } else if character == "\\" {
                    escaped = true
                } else if character == "\"" {
                    inString = false
                }
            } else {
                switch character {
                case "\"": inString = true
                case "{", "[":
                    if character == (isObject ? "{" : "[") { depth += 1 }
                case "}", "]":
                    if character == closing {
                        depth -= 1
                        if depth == 0 { return index }
                    }
                default: break
                }
            }
            index = text.index(after: index)
        }
        return nil
    }

    /// 按给定区间剪掉原文。区间都来自同一份 `text`，一次拼接完，不中途改下标的底。
    private static func removing(_ ranges: [Range<String.Index>], from text: String) -> String {
        guard !ranges.isEmpty else { return text }
        var result = ""
        var cursor = text.startIndex
        for range in ranges.sorted(by: { $0.lowerBound < $1.lowerBound }) {
            guard range.lowerBound >= cursor else { continue }
            result += text[cursor..<range.lowerBound]
            cursor = range.upperBound
        }
        result += text[cursor...]
        return result
    }

    // MARK: - Call payload

    private static func parse(_ block: String, nameHint: String?) -> ChatToolCall? {
        let trimmed = block.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = trimmed.data(using: .utf8),
            let raw = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        return call(from: raw, nameHint: nameHint)
    }

    /// 兼容 {name, arguments}、{tool, arguments} 和 OpenAI 的
    /// {function: {name, arguments}} 三种写法；文本协议推荐第一种。
    private static func call(from raw: [String: Any], nameHint: String?) -> ChatToolCall? {
        let payload = (raw["function"] as? [String: Any]) ?? raw
        let name =
            ((payload["name"] as? String) ?? nameHint
            ?? (payload["tool"] as? String) ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        return ChatToolCall(
            id: "text-\(UUID().uuidString)", name: name,
            arguments: arguments(in: payload))
    }

    /// 参数键有三种写法：文本协议用 `arguments`，Inkling 的模板写 `args`，
    /// 也有模型把参数直接平铺在顶层。三种都收。
    private static func arguments(in payload: [String: Any]) -> String {
        for key in ["arguments", "args", "parameters"] {
            if let object = payload[key] as? [String: Any] {
                return encodeArguments(object)
            }
            if let string = payload[key] as? String, !string.isEmpty {
                return string
            }
        }
        let flattened = payload.filter { !["name", "tool", "function", "type"].contains($0.key) }
        return encodeArguments(flattened)
    }

    private static func encodeArguments(_ arguments: [String: Any]) -> String {
        guard !arguments.isEmpty,
            let data = try? JSONSerialization.data(
                withJSONObject: arguments, options: [.sortedKeys])
        else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }
}
