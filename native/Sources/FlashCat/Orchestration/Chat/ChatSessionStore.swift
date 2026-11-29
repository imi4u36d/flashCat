// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import Foundation

/// 对话页自己的会话状态：待删 / 待改名线程，以及图像工具的开关。
///
/// 消息/线程列表在 `ChatStore` 里（那是上一轮抽的），这里放的是**界面会话**：
/// 还没被用户确认的删除与改名、以及「图像工具用哪个模型、画完留不留显存」。
/// 图像工具虽然落在对话页，但它的开关是用户设置，所以 setter 顺手写盘
/// （`didSet` 里做），而不是等某个读取点去补写。
///
/// 草稿在单独的 `ChatDraftStore` 里，刻意不桥回 AppState：它每敲一个字都会
/// 发布，桥回来会让整个控制台壳层跟着逐字重绘。这个 store 仍然桥回 AppState，
/// 因为壳层要弹删除 / 改名确认。
@MainActor
final class ChatSessionStore: ObservableObject {
    /// 当前打开的会话 id。以前它只存在 `UserDefaults` 里、读的时候现取，
    /// 切会话本身不发布任何东西——界面能换过去，靠的是 `showChat()` 顺手写
    /// 一次 `section` 带出来的全局重绘。现在它是正经的发布值：侧栏高亮、
    /// 草稿键、转录区与顶栏标题都订阅这一个来源。
    @Published var currentThreadID = ""
    /// 当前会话所属的工作目录；nil = 普通对话。与 threadID 同源：切会话、新建
    /// 会话时一起发布，侧栏的任务树据此过滤与新建。
    @Published var currentWorkspaceID: String?
    /// 后台生成完成、读者还没点回去的会话。侧栏与「最近对话」在该行的时间
    /// 槽里点一颗强调色圆点，替掉原来的浮层提示；点开会话即清除。
    @Published var unreadThreadIDs: Set<String> = []
    /// 侧栏与「最近对话」弹层共用的待删线程：删除会重写整份历史文件，删掉就
    /// 找不回来，所以两个入口都只挂起这一条，等壳层弹完确认再落盘。
    @Published var pendingThreadDelete: ChatThread?
    /// 待改名的线程。壳层统一弹输入框；侧栏与对话页标题菜单都只挂起这一条。
    @Published var pendingThreadRename: ChatThread?
    /// Agent 请求写入文件时挂在这里；壳层弹审批，同意后 ChatRunner 继续。
    /// 只保留一个：工具循环是串行的，同一时刻不会有两个写盘请求。
    @Published private(set) var pendingToolApproval: ToolApprovalRequest?
    private var approvalContinuation: CheckedContinuation<Bool, Never>?

    @Published var imageToolEnabled = ImageToolSettings.enabled {
        didSet { ImageToolSettings.setEnabled(imageToolEnabled) }
    }
    /// 工具借用的图像模型。空串表示用当前引擎里第一个能出图的模型。
    @Published var imageToolModelID = ImageToolSettings.modelID {
        didSet { ImageToolSettings.setModelID(imageToolModelID) }
    }
    /// 画完图后图像模型是否留在显存里。开着时下一轮生图直接复用权重，
    /// 代价是对话模型和图像模型同时占内存；设置页可以关掉。
    @Published var imageToolResident = ImageToolSettings.resident {
        didSet { ImageToolSettings.setResident(imageToolResident) }
    }

    /// 等用户点「允许本次 / 拒绝」。挂起期间 ChatRunner 的生成任务仍在，
    /// 取消生成会走 `cancelPendingToolApproval()` 把它按拒绝收尾。
    func requestToolApproval(_ request: ToolApprovalRequest) async -> Bool {
        if let approvalContinuation {
            self.approvalContinuation = nil
            pendingToolApproval = nil
            approvalContinuation.resume(returning: false)
        }
        return await withCheckedContinuation { continuation in
            approvalContinuation = continuation
            pendingToolApproval = request
        }
    }

    func resolveToolApproval(_ approved: Bool) {
        guard let continuation = approvalContinuation else { return }
        approvalContinuation = nil
        pendingToolApproval = nil
        continuation.resume(returning: approved)
    }

    func cancelPendingToolApproval() {
        resolveToolApproval(false)
    }
}
