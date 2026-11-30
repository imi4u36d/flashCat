// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import FlashCatKit
import Foundation

/// 有工作目录的对话走这一条：工具箱提供文件原语、配方与工具管理，
/// 模型每轮拿到当前启用的工具表；工具改动通过 ToolboxStore 热注册。
extension ChatRunner {
    func sendWithAgentTools(
        _ text: String,
        transcriptText: String? = nil,
        attachmentNames: [String] = [],
        userImagePaths: [String] = []
    ) {
        guard let root = currentWorkspaceID, !root.isEmpty else {
            setNotice(L10n.t("当前会话没有工作目录，无法使用文件工具"))
            return
        }
        let chatModel = selectedModel
        let needsStartup = !canChat
        let turnStarted = Date()
        let seesImages = activeModelSupportsVision
        let visibleText = {
            let visible = transcriptText?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return visible.isEmpty ? text : visible
        }()

        var sent = conversationTurns()
        var openingTurn = ChatTurn(role: "user", content: text)
        if seesImages, !userImagePaths.isEmpty {
            openingTurn.imageURLs = imageURLs(for: userImagePaths)
        }
        sent.append(openingTurn)

        messages.append(
            ChatMessage(
                role: "user", content: visibleText, model: chatModel, createdAt: Date(),
                attachmentNames: attachmentNames,
                engineContent: text == visibleText ? nil : text,
                userImagePaths: userImagePaths))
        messages.append(
            ChatMessage(
                role: "assistant", content: "", model: chatModel, createdAt: Date(),
                streaming: true))
        streamMessageID = messages[messages.count - 1].id.uuidString
        chat.live.begin(messageID: streamMessageID)
        history.save(
            messages: messages, threadID: threadID, workspaceID: currentWorkspaceID)
        threads = history.load()
        generating = true
        generationStatus = "生成中"
        sendGeneration &+= 1
        let generation = sendGeneration
        chatStartupStage = needsStartup ? "模型正在启动中…" : nil

        let runtime = ToolboxRuntime(rootPath: root, store: toolbox) { [weak self] request in
            guard let self else { return false }
            self.setToolStage(request.kind == .toolbox ? "等待确认工具改动…" : "等待确认…", generation: generation)
            let approved = await self.session.requestToolApproval(request)
            self.setToolStage(nil, generation: generation)
            return approved
        }

        var options = ChatOptions(
            temperature: settings.temperature,
            topP: settings.topP,
            maxTokens: effectiveMaxTokens,
            reasoningEffort: settings.effectiveReasoningEffort,
            systemPrompt: settings.systemPrompt,
            thinkingBudget: EngineStore.shared
                .tuning(for: activeEngine)
                .effectiveThinkingBudget(for: activeEngine))
        let basePrompt = options.systemPrompt
        let supportsNative = activeEngineSupportsToolUse

        agentTask?.cancel()
        agentTask = Task { [weak self] in
            guard let self else { return }
            defer { self.agentTask = nil }

            guard runtime.isUsable else {
                self.finishImageToolTurn(
                    failure: L10n.format("工作目录不存在：%@", root), generation: generation)
                return
            }
            if needsStartup {
                let ready = await self.prepareChatSession(generation: generation)
                guard self.sendGeneration == generation else { return }
                guard ready else {
                    let reason = self.controller?.failureMessage ?? "模型未能启动，请查看日志"
                    self.finishImageToolTurn(failure: reason, generation: generation)
                    return
                }
                self.chatStartupStage = nil
            }
            var transcript = ""
            var usage = ChatUsage()
            var rounds = 0
            var decodedSeconds: TimeInterval = 0
            var estimatedTokens: Double = 0
            var usedTextTools = false
            self.setToolStage("正在查看项目…", generation: generation)

            while true {
                guard self.sendGeneration == generation, !Task.isCancelled else { return }
                let canUseTools = rounds < ToolboxRuntime.maximumRounds
                let native = canUseTools && supportsNative
                let roundTools = native ? runtime.schema() : ChatToolSchema()
                let guidance =
                    canUseTools
                    ? runtime.guidance(native: native && !roundTools.isEmpty)
                    : ToolboxRuntime.exhaustedGuidance
                options.systemPrompt =
                    basePrompt.isEmpty ? guidance : basePrompt + "\n\n" + guidance

                let started = Date()
                let promptTokens =
                    TokenEstimator.promptTokens(
                        messages: sent.map { ["role": $0.role, "content": $0.content] })
                    + TokenEstimator.estimate(options.systemPrompt)
                    + sent.reduce(0) { $0 + $1.imageURLs.count }
                    * TokenEstimator.approximateImageTokens
                self.livePromptTokens = promptTokens
                let meterID = GatewayMeter.shared.begin(
                    model: chatModel, dialect: "chat",
                    promptTokens: promptTokens, client: "flashCat")
                self.adoptMeter(meterID)
                GatewayMeter.shared.markStarted(meterID, at: started)

                // 每一轮单独累积 live；上一轮已在边界落回消息并清空。
                self.chat.live.begin(messageID: self.streamMessageID)
                let result = await self.chatClient.send(
                    port: self.port,
                    model: chatModel,
                    turns: sent,
                    options: options,
                    tools: roundTools,
                    onDelta: { piece, at in
                        GatewayMeter.shared.addTokens(
                            meterID, TokenEstimator.fractional(piece), at: at)
                        Task { @MainActor in
                            guard self.sendGeneration == generation else { return }
                            self.chat.live.noteFirstToken(seconds: at.timeIntervalSince(started))
                            self.chat.live.appendContent(piece)
                        }
                    },
                    onReasoning: { piece, at in
                        GatewayMeter.shared.addTokens(
                            meterID, TokenEstimator.fractional(piece), at: at)
                        Task { @MainActor in
                            guard self.sendGeneration == generation else { return }
                            self.chat.live.appendReasoning(piece)
                            if self.chat.live.content.isEmpty,
                                self.generationStatus != "思考中"
                            {
                                self.generationStatus = "思考中"
                            }
                        }
                    },
                    onUsage: { reported in
                        GatewayMeter.shared.noteUsage(
                            meterID,
                            promptTokens: reported.promptTokens,
                            completionTokens: reported.completionTokens,
                            cachedPromptTokens: reported.cachedPromptTokens)
                        if let timings = reported.timings {
                            GatewayMeter.shared.noteTimings(meterID, timings)
                        }
                    },
                    onStatus: { status in
                        Task { @MainActor in
                            guard self.sendGeneration == generation else { return }
                            self.generationStatus = status
                        }
                    },
                    onToolCall: { piece, at in
                        GatewayMeter.shared.addTokens(
                            meterID, TokenEstimator.fractional(piece), at: at)
                    })

                let stale = self.sendGeneration != generation
                var answer = ""
                switch result {
                case .failure(let error):
                    GatewayMeter.shared.finish(meterID, failed: !error.isCancellation)
                    if stale || error.isCancellation { return }
                    // 失败前已经流出的思考也要留在时间线里，否则读者只能看到
                    // 一段没有过程的「出错」。
                    self.recordTurnActivity(
                        reasoning: self.chatClient.lastReasoning, callIDs: [],
                        generation: generation)
                    self.finishImageToolTurn(failure: error.message, generation: generation)
                    return
                case .success(let text):
                    GatewayMeter.shared.finish(meterID)
                    if stale { return }
                    if let progress = GatewayMeter.shared.progress(meterID) {
                        decodedSeconds += progress.decodingSeconds
                        estimatedTokens += progress.tokens
                    }
                    answer = text
                    Self.appendVisible(ToolCallTextParser.visibleText(text), to: &transcript)
                }

                let reported = self.chatClient.lastUsage
                usage.promptTokens += reported.promptTokens
                usage.completionTokens += reported.completionTokens
                usage.cachedPromptTokens += reported.cachedPromptTokens
                if let reasoning = reported.reasoningTokens {
                    usage.reasoningTokens = (usage.reasoningTokens ?? 0) + reasoning
                }
                usage.finishReason = reported.finishReason

                let roundReasoning = self.chatClient.lastReasoning
                let nativeCalls = native ? self.chatClient.lastToolCalls : []
                let textCalls =
                    canUseTools && nativeCalls.isEmpty
                    ? ToolCallTextParser.calls(in: answer) : []
                guard !nativeCalls.isEmpty || !textCalls.isEmpty else {
                    self.recordTurnActivity(
                        reasoning: roundReasoning, callIDs: [], generation: generation)
                    self.finishImageToolTurn(
                        content: transcript, usage: usage,
                        generation: generation, started: turnStarted,
                        decodedSeconds: decodedSeconds, estimatedTokens: estimatedTokens)
                    return
                }

                if !nativeCalls.isEmpty {
                    // 先落调用、再落时间线：时间线按 id 找人，两步之间不能有
                    // 一帧「有步骤、没调用」的空档。
                    self.recordToolCalls(nativeCalls, generation: generation)
                    self.recordTurnActivity(
                        reasoning: roundReasoning, callIDs: nativeCalls.map(\.id),
                        generation: generation)
                    sent.append(
                        ChatTurn(role: "assistant", content: answer, toolCalls: nativeCalls))
                    var results: [ChatToolResult] = []
                    for call in nativeCalls {
                        guard self.sendGeneration == generation, !Task.isCancelled else { return }
                        self.setToolStage(Self.stage(for: call.name), generation: generation)
                        let toolResult = await runtime.execute(call)
                        self.setToolStage(nil, generation: generation)
                        results.append(toolResult)
                        sent.append(
                            ChatTurn(
                                role: "tool", content: toolResult.content,
                                toolCallID: toolResult.callID))
                    }
                    let protocolKind: ChatToolProtocol = usedTextTools ? .text : .native
                    self.flushAgentRoundIntoMessage(
                        content: transcript, protocolKind: protocolKind)
                    self.recordToolResults(results, generation: generation)
                    rounds += 1
                    continue
                }

                usedTextTools = true
                self.recordToolCalls(textCalls, generation: generation)
                self.recordTurnActivity(
                    reasoning: roundReasoning, callIDs: textCalls.map(\.id),
                    generation: generation)
                self.flushAgentRoundIntoMessage(content: transcript, protocolKind: .text)
                sent.append(ChatTurn(role: "assistant", content: answer))
                var results: [ChatToolResult] = []
                for call in textCalls {
                    guard self.sendGeneration == generation, !Task.isCancelled else { return }
                    self.setToolStage(Self.stage(for: call.name), generation: generation)
                    let toolResult = await runtime.execute(call)
                    self.setToolStage(nil, generation: generation)
                    results.append(toolResult)
                    sent.append(
                        ChatTurn(
                            role: "user",
                            content: ToolCallTextFormat.resultMessage(
                                call: call, result: toolResult)))
                }
                self.recordToolResults(results, generation: generation)
                rounds += 1
            }
        }
    }

    /// Agent 一轮结束：把这一轮的可见正文（清洗过）和 live 里的思考/首字
    /// 时长一起落回消息，然后清空 live，下一轮重新累积。
    func flushAgentRoundIntoMessage(content: String, protocolKind: ChatToolProtocol) {
        let reasoning = chat.live.reasoning
        let first = chat.live.firstTokenSeconds
        let thinking = chat.live.thinkingSeconds
        updateStreamingMessage { message in
            message.content = content
            message.toolProtocol = protocolKind
            if !reasoning.isEmpty { message.reasoning = (message.reasoning ?? "") + reasoning }
            if let first, message.firstTokenSeconds == nil { message.firstTokenSeconds = first }
            if let thinking, message.thinkingSeconds == nil { message.thinkingSeconds = thinking }
        }
        chat.live.reset()
    }

    private static func appendVisible(_ piece: String, to transcript: inout String) {
        guard !piece.isEmpty else { return }
        if !transcript.isEmpty { transcript += "\n\n" }
        transcript += piece
    }

    private static func stage(for toolName: String) -> String {
        switch toolName {
        case "fs.list": return "正在查看目录…"
        case "fs.read": return "正在读取文件…"
        case "fs.search": return "正在搜索项目…"
        case "fs.write": return "正在准备写入…"
        case "fs.copy": return "正在复制…"
        case "fs.move": return "正在移动…"
        case "fs.mkdir": return "正在创建目录…"
        case "fs.delete": return "正在删除…"
        case "tool.create", "tool.update", "tool.delete": return "正在准备工具改动…"
        case "tool.list", "tool.get", "tool.test": return "正在读取工具箱…"
        default: return "正在执行工具…"
        }
    }
}
