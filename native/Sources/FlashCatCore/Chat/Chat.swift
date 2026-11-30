// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatKit
import Foundation

/// 文本工具协议的固定线格式。Agent 解析模型输出、回放历史时共用这一份，
/// 避免「执行时一种格式、下次追问回放另一种格式」。
package enum ToolCallTextFormat {
    package static func callBlock(_ call: ChatToolCall) -> String {
        let arguments = call.arguments.isEmpty ? "{}" : call.arguments
        return "```tool\n{\"name\":\"\(call.name)\",\"arguments\":\(arguments)}\n```"
    }

    package static func resultMessage(call: ChatToolCall, result: ChatToolResult) -> String {
        "工具 \(call.name) 的结果（\(result.callID)）：\n\(result.content)"
    }
}

/// 模型发起的一次工具调用。流式协议里 `arguments` 是逐段拼接的 JSON 文本，
/// 拼完才能解析：mlx-serve 一次发完整串，别的兼容层可能拆成几片。
package struct ChatToolCall: Equatable, Codable {
    package var id: String
    package var name: String
    package var arguments: String

    package init(id: String, name: String, arguments: String) {
        self.id = id
        self.name = name
        self.arguments = arguments
    }

    /// 参数对象。模型有一次写坏的 JSON，这一轮就用不了——由调用方报错给模型。
    package var object: [String: Any]? {
        guard let data = arguments.data(using: .utf8),
            let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        return value
    }
}

/// 工具执行完回给模型的一条结果，按 `tool_call_id` 与调用配对。
package struct ChatToolResult: Equatable, Codable {
    package var callID: String
    package var content: String

    package init(callID: String, content: String) {
        self.callID = callID
        self.content = content
    }
}

package struct ChatTurn {
    package let role: String
    package let content: String
    /// assistant 轮里的工具调用。下一轮要原样回放，模型才知道自己上次要了
    /// 什么、拿回了什么；只发结果不发调用，引擎会把它当成凭空出现的消息。
    package var toolCalls: [ChatToolCall] = []
    /// role == "tool" 时配对的那条调用 id。
    package var toolCallID: String? = nil
    /// 随这一轮一起发给视觉模型的图片。元素已经是可直接下发的
    /// `data:image/jpeg;base64,…` URL；非空时 content 会按 OpenAI 的多模态
    /// 数组发送，而不是纯字符串。普通文本模型拿不到这些像素。
    package var imageURLs: [String] = []

    package init(
        role: String, content: String, toolCalls: [ChatToolCall] = [],
        toolCallID: String? = nil, imageURLs: [String] = []
    ) {
        self.role = role
        self.content = content
        self.toolCalls = toolCalls
        self.toolCallID = toolCallID
        self.imageURLs = imageURLs
    }
}

/// Agent 工具调用走哪条传输。`native` 是 OpenAI 的 `tool_calls`；`text` 是
/// 给不支持原生工具的引擎用的文本协议，由 Agent 解析后执行。协议随消息落盘，
/// 重启后回放上下文时不会把文本调用错误地当成原生调用发给引擎。
package enum ChatToolProtocol: String, Codable, Sendable {
    case native
    case text
}

package struct ChatUsage: Equatable {
    package var promptTokens: Int = 0
    package var completionTokens: Int = 0
    /// 命中前缀缓存、没有真正前向的提示词 token。算预填充速度时要扣掉，
    /// 否则同一会话的第二轮会把整段上下文都当成刚算过。
    package var cachedPromptTokens: Int = 0
    /// usage.completion_tokens_details.reasoning_tokens —— 思考流的 token 数。
    /// 引擎按思考预算收束思考时，该值正好等于预算，可据此判定"思考被截断"。
    package var reasoningTokens: Int?
    /// 本轮结束原因（choice.finish_reason）。`length` 意味着输出触及
    /// max_tokens 上限被硬截断——思考与正文共享该上限，思考一长正文就没了。
    package var finishReason: String?
    /// 引擎在末片自报的逐请求耗时（`timings`），回传给 `GatewayMeter` 以对齐网关口径。
    package var timings: GatewayRequestTimings?

    package init(
        promptTokens: Int = 0, completionTokens: Int = 0, cachedPromptTokens: Int = 0,
        reasoningTokens: Int? = nil, finishReason: String? = nil,
        timings: GatewayRequestTimings? = nil
    ) {
        self.promptTokens = promptTokens
        self.completionTokens = completionTokens
        self.cachedPromptTokens = cachedPromptTokens
        self.reasoningTokens = reasoningTokens
        self.finishReason = finishReason
        self.timings = timings
    }
}

/// 助手消息的「过程」时间线：一段思考跟着它要求的那批工具调用，按发生顺序
/// 排列。调用本身仍存在 `ChatMessage.toolCalls`，这里只记顺序与归属，避免
/// 同一份调用在消息和历史里各存一份。
package struct ChatActivityStep: Codable, Equatable, Sendable {
    package enum Kind: String, Codable, Sendable {
        case reasoning
        case toolCalls
    }

    package var kind: Kind
    package var reasoning: String?
    package var callIDs: [String]

    package init(reasoning: String) {
        self.kind = .reasoning
        self.reasoning = reasoning
        self.callIDs = []
    }

    package init(callIDs: [String]) {
        self.kind = .toolCalls
        self.reasoning = nil
        self.callIDs = callIDs
    }
}

package struct ChatMessage: Identifiable, Equatable {
    package let id = UUID()
    package var role: String
    package var content: String
    package var model: String?
    package var createdAt: Date?
    package var usage: ChatUsage?
    package var seconds: Double?
    package var tokensPerSecond: Double?
    package var firstTokenSeconds: Double?
    /// 从发起请求到正文首字的时间。有 reasoning 时，这段就是「思考」的时长，
    /// 随消息一起落盘，旧回答在折叠块里仍能显示「思考了 8.4 秒」。
    package var thinkingSeconds: Double?
    /// 思考模型的 reasoning 流，单独于正文展示（对话页的「思考过程」块）。
    package var reasoning: String?
    package var streaming = false
    /// 用户点「停止」收掉的一轮：正文可能只写了半句，也可能一个字都没来。
    /// 空正文也留在对话里显示成「已停止生成」——直接删掉的话，这一问就只剩
    /// 用户那句，界面上像 AI 从没回答过。
    package var interrupted = false
    /// 图像生成/编辑的结果：PNG 落盘路径。正文往往为空，气泡直接显示图片。
    package var imagePath: String?
    /// 图片下方那行说明：`512×512 · seed 42 · 重绘 0.6`。
    package var imageNote: String?
    /// 图生图的源图（用户附件，或上一次生成的结果图）。
    package var imageSourcePath: String?
    /// 图生图的重绘强度（0–1）。
    package var imageStrength: Double?
    /// 这一张实际用的 seed。引擎不传时默认 42，用户既看不见也没法复现，
    /// 所以发送前就定死一个值，图注里点一下即可复制。
    package var imageSeed: Int?
    /// 图像生成进度（「去噪 3/8」），只在流式期间有值，不落盘。
    package var imageProgress: String?

    /// 工具调用在同一轮里生成的一组图（同一 seed 的系列）。正文为空时气泡
    /// 直接按这组铺开；`imagePath` 仍是第一张，供单图视图与旧历史复用。
    package var imagePaths: [String] = []
    /// 这一轮里模型发起过的工具调用与执行结果：回放上下文、落盘都要用。
    package var toolCalls: [ChatToolCall] = []
    package var toolResults: [ChatToolResult] = []
    /// 这些工具调用来自原生 `tool_calls` 还是 Agent 的文本协议。旧历史没有
    /// 这个字段，按原生处理（旧版本只有原生工具调用）。
    package var toolProtocol: ChatToolProtocol = .native
    /// 工具执行阶段（「正在画第 2/3 张 · 去噪 8/20」），只在流式期间有值。
    package var toolStage: String?
    /// 这一轮的思考与工具调用顺序。新消息由 Agent 循环逐轮写入；旧历史没有
    /// 这个字段，界面把聚合的 reasoning / toolCalls 当成两步来渲染。
    package var activity: [ChatActivityStep] = []

    /// 视频生成的结果：MP4 落盘路径。和图像一样正文为空，气泡直接播放。
    package var videoPath: String?
    /// 视频下方那行说明：`768×512 · 49 帧 · 24fps · 8 步 · seed 42`。
    package var videoNote: String?
    /// 图生视频的首帧源图（用户附件）。
    package var videoSourcePath: String?
    /// 首尾帧生视频的尾帧（用户附件）；首帧沿用 imagePath。
    package var videoLastFramePath: String?
    /// REF2VA 的参考图（用户附件，最多 9 张）。参考模式不用 imagePath，
    /// 这样才能把多张图原样留在提问里。
    package var videoReferenceImagePaths: [String]?
    /// REF2VA 的参考视频（用户附件，最多 3 段）。
    package var videoReferenceClipPaths: [String]?
    /// 视频生成进度（「去噪 3/8」「封装 MP4」），只在流式期间有值，不落盘。
    package var videoProgress: String?

    /// 用户随这条消息附上的文件 / 图片名字。气泡里只展示这行，
    /// 不把抽取出来的文件正文混进可见文本。
    package var attachmentNames: [String] = []
    /// 真正发给引擎的正文。文件内容抽取后可能比气泡里显示的长得多；
    /// nil 表示和 `content` 一致。
    package var engineContent: String?
    /// 用户附上的图片路径。视觉模型在后续追问里要把像素重新挂上。
    package var userImagePaths: [String] = []

    package init(
        role: String,
        content: String,
        model: String? = nil,
        createdAt: Date? = nil,
        usage: ChatUsage? = nil,
        seconds: Double? = nil,
        tokensPerSecond: Double? = nil,
        firstTokenSeconds: Double? = nil,
        thinkingSeconds: Double? = nil,
        reasoning: String? = nil,
        streaming: Bool = false,
        interrupted: Bool = false,
        imagePath: String? = nil,
        imageNote: String? = nil,
        imageSourcePath: String? = nil,
        imageStrength: Double? = nil,
        imageSeed: Int? = nil,
        imageProgress: String? = nil,
        imagePaths: [String] = [],
        toolCalls: [ChatToolCall] = [],
        toolResults: [ChatToolResult] = [],
        toolProtocol: ChatToolProtocol = .native,
        toolStage: String? = nil,
        activity: [ChatActivityStep] = [],
        videoPath: String? = nil,
        videoNote: String? = nil,
        videoSourcePath: String? = nil,
        videoLastFramePath: String? = nil,
        videoReferenceImagePaths: [String]? = nil,
        videoReferenceClipPaths: [String]? = nil,
        videoProgress: String? = nil,
        attachmentNames: [String] = [],
        engineContent: String? = nil,
        userImagePaths: [String] = []
    ) {
        self.role = role
        self.content = content
        self.model = model
        self.createdAt = createdAt
        self.usage = usage
        self.seconds = seconds
        self.tokensPerSecond = tokensPerSecond
        self.firstTokenSeconds = firstTokenSeconds
        self.thinkingSeconds = thinkingSeconds
        self.reasoning = reasoning
        self.streaming = streaming
        self.interrupted = interrupted
        self.imagePath = imagePath
        self.imageNote = imageNote
        self.imageSourcePath = imageSourcePath
        self.imageStrength = imageStrength
        self.imageSeed = imageSeed
        self.imageProgress = imageProgress
        self.imagePaths = imagePaths
        self.toolCalls = toolCalls
        self.toolResults = toolResults
        self.toolProtocol = toolProtocol
        self.toolStage = toolStage
        self.activity = activity
        self.videoPath = videoPath
        self.videoNote = videoNote
        self.videoSourcePath = videoSourcePath
        self.videoLastFramePath = videoLastFramePath
        self.videoReferenceImagePaths = videoReferenceImagePaths
        self.videoReferenceClipPaths = videoReferenceClipPaths
        self.videoProgress = videoProgress
        self.attachmentNames = attachmentNames
        self.engineContent = engineContent
        self.userImagePaths = userImagePaths
    }

    /// 回放给引擎的正文：有文件上下文时用抽取后的版本，否则就是气泡里那句。
    package var turnContent: String { engineContent ?? content }

    package var tokenCount: Int { usage?.completionTokens ?? 0 }

    package var rateText: String? {
        if let tokensPerSecond, tokensPerSecond > 0 {
            return String(format: "%.0f tok/s", tokensPerSecond)
        }
        return nil
    }
}

/// 收掉最后一条还在流式的回答：保留已经吐出的正文与思考，正文为空也不删，
/// 只打上 `interrupted` 标记。前台的对话与后台跑着的那一轮共用这一处收尾。
/// - Returns: 是否真的收掉了一条。
@discardableResult
package func settleStreamingOnStop(_ messages: inout [ChatMessage]) -> Bool {
    guard let index = messages.lastIndex(where: { $0.streaming }) else { return false }
    messages[index].streaming = false
    messages[index].interrupted = true
    return true
}

/// 一轮请求的参数。全是值类型，跨隔离传递安全；`send` 的 `onUsage` 之类
/// 的闭包会在别的线程上读它，所以必须显式可发送。
package struct ChatOptions: Sendable {
    package var temperature: Double
    package var topP: Double
    package var maxTokens: Int
    package var reasoningEffort: String?
    package var systemPrompt: String
    /// 引擎侧生效的思考截断预算（splash `--thinking-token-budget` / oMLX
    /// `thinking_budget_tokens`），只用于本地判定截断，不随请求下发。
    package var thinkingBudget: Int? = nil

    package init(
        temperature: Double, topP: Double, maxTokens: Int, reasoningEffort: String?,
        systemPrompt: String, thinkingBudget: Int? = nil
    ) {
        self.temperature = temperature
        self.topP = topP
        self.maxTokens = maxTokens
        self.reasoningEffort = reasoningEffort
        self.systemPrompt = systemPrompt
        self.thinkingBudget = thinkingBudget
    }
}

/// 挂进请求体 `tools` 字段的工具描述。
///
/// schema 本身是一层层 `[String: Any]`，而 `Any` 不是 `Sendable`：把这样的
/// 值交给另一个隔离域上的异步调用，严格并发会报「sending … risks causing
/// data races」。schema 构造完之后不再变化，所以在构造时编成 JSON 存着，
/// 组请求体时再解回对象——跨边界传的只是一个 `Data`，下发的内容不变。
package struct ChatToolSchema: Equatable, Sendable {
    private let json: Data

    package init(_ value: [[String: Any]] = []) {
        json = (try? JSONSerialization.data(withJSONObject: value)) ?? Data()
    }

    package var isEmpty: Bool { json.isEmpty }

    /// 解码回请求体要的对象数组。编不回去只可能是空表，按「没有工具」处理。
    package var objects: [[String: Any]] {
        guard !json.isEmpty,
            let value = try? JSONSerialization.jsonObject(with: json) as? [[String: Any]]
        else { return [] }
        return value
    }
}

/// 对话失败的原因。`kind` 给控制流看（尤其「这一轮是不是用户取消」），
/// `message` 给人看（气泡、notice、日志都直接显示这一句）。
///
/// 以前只有一个 `message`，取消只能去文案里找「取消」/「cancel」：引擎自己的
/// 报错原文里出现这两个词时，一次真实的失败会被当成用户取消静默吞掉，界面还
/// 停在「已停止」。取消是行为，不该从文案里猜。
package struct ChatError: Error, Equatable, Sendable {
    /// 失败的情形。带参的两种把端口与状态码留下，调用方不必再解析文案。
    package enum Kind: Equatable, Sendable {
        /// 唯一的「取消」：用户点了停止，或被新请求顶掉。只能由显式的取消路径产生。
        case cancelled
        /// 本地网关地址拼不出来。只可能是端口离谱，带上端口方便定位。
        case invalidEndpoint(port: Int)
        /// 请求体编不成 JSON。
        case encoding
        /// 传输层失败：连接被拒、超时之类的 URLError。
        case transport
        /// 网关回了非 2xx。
        case badStatus(Int)
        /// 流走完了却一个字都没有。
        case emptyBody
    }

    package let kind: Kind
    /// 给人看的文案：界面直接显示这一句，不翻译不改写。
    package let message: String

    package init(kind: Kind, message: String) {
        self.kind = kind
        self.message = message
    }

    /// 兼容只知道文案的调用点：一律按 `.transport` 收，绝不按文案猜成取消。
    package init(message: String) {
        self.init(kind: .transport, message: message)
    }

    /// 调用方唯一该问的取消判据。删掉文案匹配之后，「取消」两个字只出现在
    /// message 里，不再影响控制流。
    package var isCancellation: Bool { kind == .cancelled }
}

/// Streaming client for /v1/chat/completions. Delegate based so a generation
/// can really be cancelled mid-stream.
///
/// 每个请求独占一份流状态（`Request`），delegate 回调按 task 的身份认领。
/// `URLSession` 在 `cancel()` 之后仍会把被取消 task 的 didReceive / didComplete
/// 投递到 delegate 队列；这些回调如果写的是「当前请求」的共享字段，用户点
/// 「停止」后立刻重发时，新请求会被旧回调提前收尾（表现为「服务没有返回内容」），
/// 新流的缓冲区也会被旧分片污染。按 task 认领之后，迟到的回调只会落到它自己
/// 那份已经归档的状态上。
package final class ChatClient: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    /// 一个请求的全部可变状态。delegate 队列写、`send` 在读 continuation
    /// 恢复之后读；`requests` 表的增删由 `lock` 保护，字段本身不再加锁。
    private final class Request: @unchecked Sendable {
        let task: URLSessionDataTask
        let queue: DispatchQueue
        var continuation: CheckedContinuation<Void, Never>?
        var buffer = Data()
        var trailing = Data()
        var text = ""
        var raw = ""
        /// 本次请求的思考流全文。上层按轮把思考和随后那批工具调用记进
        /// 时间线；回调是异步投递的，不能靠它读「这一轮说了什么」。
        var reasoningText = ""
        /// 本次流里出现过思考内容。思考被 max_tokens 掐断时正文为空，
        /// 这不应算失败——思考块还得留在对话里给人看。
        var reasoned = false
        /// 流里累积的工具调用，按键位合并（协议允许参数分片到达）。
        var toolCalls: [ChatToolCall] = []
        var usage = ChatUsage()
        var status = 0
        var transportError: Error?
        /// `cancel()` 打过的标记，收尾时用来区分「用户停止」与「网络失败」。
        var cancelled = false
        var finished = false

        /// 流式回调合并缓冲：SSE 分片可能每秒上百个，逐片回调会让上层为每个
        /// 分片创建一次主线程任务并触发整页重绘。按 60fps 节拍合并成批，
        /// 低于 60 tok/s 时每片即时透传，高于 60 tok/s 时平滑对齐刷新率。
        var pendingDelta = ""
        var pendingReasoning = ""
        /// 工具调用参数的分片也要按节奏回调：`GatewayMeter` 靠它把「模型真正
        /// 生成的字」算进 tok/s，否则一次纯工具调用的流会显示 0 tok/s。
        var pendingToolArguments = ""
        var lastDeltaFlush = Date.distantPast
        var pendingFlushWork: DispatchWorkItem?
        package static let deltaFlushInterval: TimeInterval = 1.0 / 60.0

        /// 回调都带上分片到达的时刻：解码测速只该相信网络侧的时钟，不能等主线程
        /// 排到这条任务时才取时间（UI 忙时会把一批分片挤成「瞬间到达」）。
        let onDelta: @Sendable (String, Date) -> Void
        let onReasoning: @Sendable (String, Date) -> Void
        let onToolCall: @Sendable (String, Date) -> Void
        let onUsage: @Sendable (ChatUsage) -> Void
        let onStatus: @Sendable (String) -> Void

        package init(
            task: URLSessionDataTask,
            queue: DispatchQueue,
            onDelta: @escaping @Sendable (String, Date) -> Void,
            onReasoning: @escaping @Sendable (String, Date) -> Void,
            onToolCall: @escaping @Sendable (String, Date) -> Void,
            onUsage: @escaping @Sendable (ChatUsage) -> Void,
            onStatus: @escaping @Sendable (String) -> Void
        ) {
            self.task = task
            self.queue = queue
            self.onDelta = onDelta
            self.onReasoning = onReasoning
            self.onToolCall = onToolCall
            self.onUsage = onUsage
            self.onStatus = onStatus
        }

        package func cancel() {
            cancelled = true
            task.cancel()
            queue.async { [weak self] in
                self?.pendingFlushWork?.cancel()
                self?.pendingFlushWork = nil
            }
        }

        package func receive(_ data: Data) {
            buffer.append(data)
            // 一次回调里可能有多行。旧实现每处理一行就 `removeSubrange` 一次，
            // 每次都搬移剩余字节，长流上是 O(n²)；这里只在最后裁掉已消费的前缀。
            var consumed = buffer.startIndex
            while let newline = buffer[consumed...].firstIndex(of: 0x0A) {
                consume(buffer[consumed..<newline])
                consumed = buffer.index(after: newline)
            }
            if consumed > buffer.startIndex {
                buffer.removeSubrange(buffer.startIndex..<consumed)
            }
            trailing = buffer
        }

        package func consume(_ line: Data) {
            // 用 `.whitespacesAndNewlines`：CRLF 流的分片行尾带 `\r`，
            // 只裁空格时 `[DONE]` 永远匹配不上。
            let trimmed =
                String(data: line, encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if trimmed.isEmpty { return }
            if !trimmed.hasPrefix("data:") {
                raw += trimmed
                return
            }
            let payload = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
            if payload == "[DONE]" {
                flushDelta(force: true)
                return
            }
            guard let data = payload.data(using: .utf8),
                let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            else {
                return
            }

            if let error = json["error"] as? [String: Any], let message = error["message"] as? String {
                if text.isEmpty { text = "服务错误：\(message)" }
                return
            }
            // OpenAI chunk shape: {"choices":[{"delta":{"content":"…"}}]}
            var chunk: [String: Any]?
            var finishReason: String?
            if let choices = json["choices"] as? [[String: Any]], let first = choices.first {
                chunk = (first["delta"] as? [String: Any]) ?? (first["message"] as? [String: Any])
                finishReason = first["finish_reason"] as? String
            }
            chunk = chunk ?? (json["delta"] as? [String: Any]) ?? (json["message"] as? [String: Any])

            if let chunk {
                // 正文与思考流分开：reasoning_content 只进思考块，不混入回答。
                if let content = chunk["content"] as? String, !content.isEmpty {
                    text += content
                    pendingDelta += content
                }
                // 不同引擎对思考流的字段名不一致：OpenAI 兼容层常见
                // `reasoning_content`，部分本地引擎用 `reasoning` 或 `thinking`，
                // 也有的把片段包在 `reasoning_details` 数组里。
                let reasoningPiece =
                    (chunk["reasoning_content"] as? String)
                    ?? (chunk["reasoning"] as? String)
                    ?? (chunk["thinking"] as? String)
                    ?? Self.reasoningDetails(chunk["reasoning_details"])
                    ?? ""
                if !reasoningPiece.isEmpty {
                    reasoned = true
                    reasoningText += reasoningPiece
                    pendingReasoning += reasoningPiece
                }
                // OpenAI 的 tool_calls 是数组，每片可能只带 index + 参数片段；
                // mlx-serve 一次发完整串，这里按 index 合并两种都成立。
                if let calls = chunk["tool_calls"] as? [[String: Any]] {
                    absorbToolCalls(calls)
                }
            }
            if let finishReason, finishReason != "stop" {
                usage.finishReason = finishReason
            }
            if let used = json["usage"] as? [String: Any] {
                usage.promptTokens = Self.intValue(used["prompt_tokens"])
                usage.completionTokens = Self.intValue(used["completion_tokens"])
                if let details = used["prompt_tokens_details"] as? [String: Any] {
                    usage.cachedPromptTokens = Self.intValue(details["cached_tokens"])
                }
                if let details = used["completion_tokens_details"] as? [String: Any] {
                    let reasoning = Self.intValue(details["reasoning_tokens"])
                    if reasoning > 0 { usage.reasoningTokens = reasoning }
                }
            }
            if let timings = GatewaySessionMeter.requestTimings(json["timings"]) {
                usage.timings = timings
            }
            flushDelta()
        }

        /// 合并一条工具调用分片。`index` 缺省时按出现顺序落位：非流式响应
        /// 里的 `message.tool_calls` 不带 index，但每条都是完整的。
        package func absorbToolCalls(_ calls: [[String: Any]]) {
            for (offset, raw) in calls.enumerated() {
                let index = (raw["index"] as? Int) ?? (toolCalls.isEmpty ? 0 : offset)
                while toolCalls.count <= index {
                    toolCalls.append(ChatToolCall(id: "", name: "", arguments: ""))
                }
                if let id = raw["id"] as? String, !id.isEmpty { toolCalls[index].id = id }
                guard let function = raw["function"] as? [String: Any] else { continue }
                if let name = function["name"] as? String, !name.isEmpty {
                    toolCalls[index].name = name
                }
                if let arguments = function["arguments"] as? String, !arguments.isEmpty {
                    toolCalls[index].arguments += arguments
                    pendingToolArguments += arguments
                }
            }
        }

        /// 把攒下的正文/思考分片按节奏交给上层。不足一帧间隔时挂一条尾包
        /// 定时器，避免引擎稍有停顿时最后一个 token 滞留在缓冲里；`force`
        /// 用于流结束、[DONE] 与尾包定时器到期。
        package func flushDelta(force: Bool = false) {
            let hasPending =
                !pendingDelta.isEmpty || !pendingReasoning.isEmpty || !pendingToolArguments.isEmpty
            guard hasPending else {
                pendingFlushWork?.cancel()
                pendingFlushWork = nil
                return
            }
            let now = Date()
            let elapsed = now.timeIntervalSince(lastDeltaFlush)
            if !force, !finished, !cancelled, elapsed < Self.deltaFlushInterval {
                if pendingFlushWork == nil {
                    let delay = max(0.001, Self.deltaFlushInterval - elapsed)
                    let work = DispatchWorkItem { [weak self] in
                        guard let self, !self.finished, !self.cancelled else { return }
                        self.pendingFlushWork = nil
                        self.flushDelta(force: true)
                    }
                    pendingFlushWork = work
                    queue.asyncAfter(deadline: .now() + delay, execute: work)
                }
                return
            }
            pendingFlushWork?.cancel()
            pendingFlushWork = nil
            lastDeltaFlush = now
            if !pendingDelta.isEmpty {
                let piece = pendingDelta
                pendingDelta = ""
                onDelta(piece, now)
            }
            if !pendingReasoning.isEmpty {
                let piece = pendingReasoning
                pendingReasoning = ""
                onReasoning(piece, now)
            }
            if !pendingToolArguments.isEmpty {
                let piece = pendingToolArguments
                pendingToolArguments = ""
                onToolCall(piece, now)
            }
        }

        /// 少数兼容层把思考片段放进 `reasoning_details: [{text: "…"}]`。
        private static func reasoningDetails(_ value: Any?) -> String? {
            guard let items = value as? [[String: Any]] else { return nil }
            let text = items.compactMap { item in
                (item["text"] as? String) ?? (item["content"] as? String) ?? (item["reasoning"] as? String)
            }.joined()
            return text.isEmpty ? nil : text
        }

        private static func intValue(_ value: Any?) -> Int {
            if let value = value as? Int { return value }
            if let value = value as? Double { return Int(value) }
            return 0
        }

        package func readableError(status: Int) -> String {
            if let data = raw.data(using: .utf8),
                let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                let error = json["error"] as? [String: Any],
                let message = error["message"] as? String
            {
                return message
            }
            return "服务返回 HTTP \(status)"
        }
    }

    private let lock = NSLock()
    /// 还没收尾的请求，按 task 对象认领。通常只有一条；用户停止后立刻重发时
    /// 会短暂有两条——被取消的那条要等 URLSession 送达 didComplete 才会离场。
    private var requests: [ObjectIdentifier: Request] = [:]
    private var current: Request?
    private var storedUsage = ChatUsage()
    private var storedToolCalls: [ChatToolCall] = []
    private var storedReasoning = ""

    /// 本次流结束后引擎报告的 usage。`onUsage` 走的是主线程任务，收尾判断
    /// 可能先于它执行；直接读这份终值，消息下方那个总平均就不会退化成估算。
    package var lastUsage: ChatUsage {
        lock.lock()
        defer { lock.unlock() }
        return storedUsage
    }

    /// 本次流里模型发起的工具调用。`send` 返回后立刻读：调用方要拿它决定
    /// 是接着跑工具、还是这一轮就结束了。
    package var lastToolCalls: [ChatToolCall] {
        lock.lock()
        defer { lock.unlock() }
        return storedToolCalls
    }

    /// 本次请求的思考流全文。按轮记时间线时用它；`onReasoning` 是异步回调，
    /// 不能拿消息上累计的文本当「这一轮」的边界。
    package var lastReasoning: String {
        lock.lock()
        defer { lock.unlock() }
        return storedReasoning
    }

    /// 是否有请求还没收尾。取消之后、didComplete 送达之前仍是 true。
    package var isGenerating: Bool {
        lock.lock()
        defer { lock.unlock() }
        return current.map { !$0.finished } ?? false
    }

    package func cancel() {
        lock.lock()
        let request = current
        lock.unlock()
        request?.cancel()
    }

    private func install(_ request: Request) {
        lock.lock()
        let superseded = current
        current = request
        requests[ObjectIdentifier(request.task)] = request
        lock.unlock()
        // 先把新请求挂上去再取消旧请求：旧 task 的 didComplete 可能就在这一刻
        // 投递，它已经认不出「当前」是谁，只会收尾自己那一份。
        superseded?.cancel()
    }

    private func request(for task: URLSessionTask) -> Request? {
        lock.lock()
        defer { lock.unlock() }
        return requests[ObjectIdentifier(task)]
    }

    /// 收尾时的记账：usage 留给 `lastUsage`，当前指针只清自己那一份。
    /// `NSLock` 不能直接在 async 函数里用，所以拆成同步方法。
    private func settle(_ stream: Request) {
        lock.lock()
        storedUsage = stream.usage
        storedToolCalls = stream.toolCalls.filter { !$0.name.isEmpty }
        storedReasoning = stream.reasoningText
        if current === stream { current = nil }
        lock.unlock()
    }

    /// 把 task 从表里摘掉，保证它的 continuation 只恢复一次。
    private func retire(_ task: URLSessionTask) -> Request? {
        lock.lock()
        defer { lock.unlock() }
        let request = requests.removeValue(forKey: ObjectIdentifier(task))
        if let request, current === request { current = nil }
        return request
    }

    /// 回放给引擎的工具调用形状。`arguments` 保持模型生成的原始 JSON 文本，
    /// 不重新编码——重新编码会改变字段顺序，前缀缓存就断了。
    private static func wireToolCall(_ call: ChatToolCall) -> [String: Any] {
        [
            "id": call.id,
            "type": "function",
            "function": ["name": call.name, "arguments": call.arguments],
        ]
    }

    package func send(
        port: Int,
        model: String,
        turns: [ChatTurn],
        options: ChatOptions,
        tools: ChatToolSchema = ChatToolSchema(),
        onDelta: @escaping @Sendable (String, Date) -> Void,
        onReasoning: @escaping @Sendable (String, Date) -> Void,
        onUsage: @escaping @Sendable (ChatUsage) -> Void,
        onStatus: @escaping @Sendable (String) -> Void,
        onToolCall: @escaping @Sendable (String, Date) -> Void = { _, _ in }
    ) async -> Result<String, ChatError> {
        cancel()

        var body: [String: Any] = [
            "model": model,
            "stream": true,
            "temperature": options.temperature,
            "top_p": options.topP,
            // 流式也要拿 usage（含 reasoning_tokens），否则截断无从判定。
            "stream_options": ["include_usage": true],
        ]
        if options.maxTokens > 0 { body["max_tokens"] = options.maxTokens }
        if let effort = options.reasoningEffort, !effort.isEmpty { body["reasoning_effort"] = effort }
        let toolObjects = tools.objects
        if !toolObjects.isEmpty {
            body["tools"] = toolObjects
            // 关掉自动工具时模型只会普通作答，开关由界面上的「画」控制，
            // 所以这里始终允许模型自己决定要不要画。
            body["tool_choice"] = "auto"
        }

        var messages: [[String: Any]] = []
        if !options.systemPrompt.isEmpty { messages.append(["role": "system", "content": options.systemPrompt]) }
        for turn in turns {
            if turn.role == "tool" {
                guard let callID = turn.toolCallID, !callID.isEmpty else { continue }
                messages.append(["role": "tool", "tool_call_id": callID, "content": turn.content])
                continue
            }
            if turn.toolCalls.isEmpty {
                guard !turn.content.isEmpty || !turn.imageURLs.isEmpty else { continue }
                if turn.imageURLs.isEmpty {
                    messages.append(["role": turn.role, "content": turn.content])
                } else {
                    // 视觉模型：文本与图片按 OpenAI 的 content parts 下发。
                    // 图片只挂在带图的那一轮上（刚画完的成品、或用户新提问
                    // 引用的上一组成品），历史里的旧图不再重复发送。
                    var parts: [[String: Any]] = []
                    if !turn.content.isEmpty {
                        parts.append(["type": "text", "text": turn.content])
                    }
                    for url in turn.imageURLs {
                        parts.append(["type": "image_url", "image_url": ["url": url]])
                    }
                    messages.append(["role": turn.role, "content": parts])
                }
                continue
            }
            // assistant 的工具调用轮：正文可能为空（content 缺省），调用原样回放，
            // 紧跟其后的 tool 结果才能被引擎配对。
            var message: [String: Any] = [
                "role": turn.role,
                "tool_calls": turn.toolCalls.map(Self.wireToolCall),
            ]
            if !turn.content.isEmpty { message["content"] = turn.content }
            messages.append(message)
        }
        body["messages"] = messages

        guard let url = URL(string: "http://127.0.0.1:\(port)/v1/chat/completions") else {
            onStatus("失败")
            return .failure(
                ChatError(
                    kind: .invalidEndpoint(port: port),
                    message: "本地网关地址无效：端口 \(port)"))
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 600
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        do {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        } catch {
            onStatus("失败")
            return .failure(
                ChatError(
                    kind: .encoding,
                    message: "请求体编码失败：\(error.localizedDescription)"))
        }

        let streamQueue = DispatchQueue(label: "com.flashcat.chat.stream", qos: .userInitiated)
        let delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        delegateQueue.underlyingQueue = streamQueue
        let session = URLSession(
            configuration: .default, delegate: self, delegateQueue: delegateQueue)
        let dataTask = session.dataTask(with: request)
        let stream = Request(
            task: dataTask, queue: streamQueue, onDelta: onDelta, onReasoning: onReasoning,
            onToolCall: onToolCall, onUsage: onUsage, onStatus: onStatus)
        install(stream)
        onStatus("生成中")

        await withCheckedContinuation { continuation in
            stream.continuation = continuation
            dataTask.resume()
        }
        stream.continuation = nil
        if !stream.trailing.isEmpty { stream.consume(stream.trailing) }
        stream.trailing = Data()
        stream.flushDelta(force: true)
        session.finishTasksAndInvalidate()

        settle(stream)

        if stream.cancelled {
            onStatus("已取消")
            return .failure(ChatError(kind: .cancelled, message: "已取消"))
        }
        if let error = stream.transportError ?? dataTask.error {
            let cancelled = (error as? URLError)?.code == .cancelled
            onStatus(cancelled ? "已取消" : "失败")
            return .failure(
                ChatError(
                    kind: cancelled ? .cancelled : .transport,
                    message: cancelled ? "已取消" : error.localizedDescription))
        }
        if stream.status < 200 || stream.status >= 300 {
            onStatus("失败")
            return .failure(
                ChatError(
                    kind: .badStatus(stream.status),
                    message: stream.readableError(status: stream.status)))
        }
        if stream.text.isEmpty && !stream.raw.isEmpty {
            // Some builds answer with a single JSON document instead of SSE.
            if let json = try? JSONSerialization.jsonObject(with: stream.raw.data(using: .utf8) ?? Data())
                as? [String: Any],
                let choices = json["choices"] as? [[String: Any]],
                let message = choices.first?["message"] as? [String: Any]
            {
                if let content = message["content"] as? String, !content.isEmpty {
                    stream.text = content
                    onDelta(content, Date())
                }
                if let calls = message["tool_calls"] as? [[String: Any]], calls.isEmpty == false {
                    stream.absorbToolCalls(calls)
                }
            }
        }
        // 只发工具调用的一轮正文是空的，这是正常收尾而不是「没返回内容」。
        if stream.text.isEmpty && !stream.reasoned && stream.toolCalls.isEmpty {
            onStatus("失败")
            return .failure(ChatError(kind: .emptyBody, message: "服务没有返回内容"))
        }
        onUsage(stream.usage)
        onStatus("完成")
        return .success(stream.text)
    }

    // MARK: URLSession delegate

    package func urlSession(
        _ session: URLSession, dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        request(for: dataTask)?.status = (response as? HTTPURLResponse)?.statusCode ?? 0
        completionHandler(.allow)
    }

    package func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        request(for: dataTask)?.receive(data)
    }

    package func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let request = retire(task) else { return }
        request.transportError = error
        request.pendingFlushWork?.cancel()
        request.pendingFlushWork = nil
        request.flushDelta(force: true)
        request.finished = true
        let continuation = request.continuation
        request.continuation = nil
        continuation?.resume()
    }
}
