// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import SwiftUI

struct ConversationChangedFile: Identifiable, Equatable {
    enum Kind: Equatable {
        case write
        case copy
        case move
        case mkdir
        case delete
    }

    let path: String
    let kind: Kind

    var id: String { path }

    var kindLabel: String {
        switch kind {
        case .write: return L10n.t("写入")
        case .copy: return L10n.t("复制")
        case .move: return L10n.t("移动")
        case .mkdir: return L10n.t("新建目录")
        case .delete: return L10n.t("删除")
        }
    }

    var name: String {
        (path as NSString).lastPathComponent
    }

    var directory: String {
        let parent = (path as NSString).deletingLastPathComponent
        return parent.isEmpty || parent == "." ? "" : parent
    }
}

enum ConversationChangeCollector {
    /// 本会话里已经成功落盘的文件变更。顺序按第一次出现，重复写入只算一个。
    static func changedFiles(in messages: [ChatMessage]) -> [ConversationChangedFile] {
        var seen = Set<String>()
        var files: [ConversationChangedFile] = []

        for message in messages where message.role == "assistant" {
            let results = Dictionary(
                message.toolResults.map { ($0.callID, $0) },
                uniquingKeysWith: { first, _ in first })
            for call in message.toolCalls {
                guard let object = call.object else { continue }
                let path: String?
                let kind: ConversationChangedFile.Kind
                switch call.name {
                case "fs.write":
                    path = object["path"] as? String
                    kind = .write
                case "fs.copy":
                    path = object["destination"] as? String
                    kind = .copy
                case "fs.move":
                    path = object["destination"] as? String
                    kind = .move
                case "fs.mkdir":
                    path = object["path"] as? String
                    kind = .mkdir
                case "fs.delete":
                    path = object["path"] as? String
                    kind = .delete
                default:
                    path = nil
                    kind = .write
                }
                guard let raw = path?.trimmingCharacters(in: .whitespacesAndNewlines),
                    !raw.isEmpty
                else { continue }
                guard let result = results[call.id] else { continue }
                // 只认执行器写回的成功结果。用户拒绝、路径越界、失败
                // 都不能显示成「文件已变更」。
                guard ConversationToolName.succeeded(call, result) else { continue }
                if seen.insert(raw).inserted {
                    files.append(ConversationChangedFile(path: raw, kind: kind))
                }
            }
        }
        return files
    }
}

/// 输入卡上方的状态胶囊。ZCode 这里挂 Git / Goal / Todo / Running；
/// flashCat 暂时只有文件变更这一种事实，先把它做成同一套胶囊语法。
struct ConversationStatusStrip: View {
    @ObservedObject var chat: ChatStore

    @State private var showingFiles = false
    @State private var cache = ConversationChangedFilesCache()

    private var files: [ConversationChangedFile] {
        cache.files(for: chat.messages)
    }

    var body: some View {
        if !files.isEmpty {
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                Button {
                    showingFiles.toggle()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "doc.badge.plus")
                            .font(.system(size: 10.5, weight: .medium))
                        Text(L10n.format("%lld 个文件变更", Int64(files.count)))
                            .font(.system(size: 11.5, weight: .medium))
                        Image(systemName: "chevron.up")
                            .font(.system(size: 7.5, weight: .bold))
                            .opacity(0.55)
                    }
                    .foregroundStyle(DS.text2)
                    .padding(.horizontal, 11)
                    .frame(height: 26)
                    .background(Capsule().fill(DS.surface))
                    .overlay(Capsule().strokeBorder(DS.line, lineWidth: 1))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plainHit)
                .help(L10n.t("查看本轮变更的文件"))
                // 胶囊就在输入卡上沿；向下展开会扎进输入卡，必须朝转录区展开。
                .popover(isPresented: $showingFiles, arrowEdge: .top) {
                    fileList
                }
                Spacer(minLength: 0)
            }
        }
    }

    private var fileList: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(L10n.t("文件变更"))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(DS.text2)
                Spacer(minLength: 8)
                Text("\(files.count)")
                    .font(DS.Font.number(10.5))
                    .foregroundStyle(DS.text3)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)

            Divider()

            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(files) { file in
                        HStack(spacing: 8) {
                            Image(systemName: icon(for: file.kind))
                                .font(.system(size: 10.5))
                                .foregroundStyle(DS.text3)
                                .frame(width: 14)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(file.name)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(DS.text)
                                    .lineLimit(1)
                                if !file.directory.isEmpty {
                                    Text(file.directory)
                                        .font(DS.Font.mono(9.5))
                                        .foregroundStyle(DS.text4)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                            }
                            Spacer(minLength: 8)
                            Text(file.kindLabel)
                                .font(.system(size: 9.5))
                                .foregroundStyle(DS.text3)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                    }
                }
                .padding(.vertical, 4)
            }
            .frame(maxHeight: 260)
        }
        .frame(width: 320)
    }

    private func icon(for kind: ConversationChangedFile.Kind) -> String {
        switch kind {
        case .write: return "pencil"
        case .copy: return "doc.on.doc"
        case .move: return "arrow.right"
        case .mkdir: return "folder.badge.plus"
        case .delete: return "trash"
        }
    }
}

/// 文件变更只在工具结果落下来时变；流式 token 不应该每次都重新解析所有
/// `arguments` JSON。这里用消息 / 调用 / 结果数量做指纹，命中就复用上一次的列表。
@MainActor
private final class ConversationChangedFilesCache {
    private var fingerprint: Int?
    private var files: [ConversationChangedFile] = []

    func files(for messages: [ChatMessage]) -> [ConversationChangedFile] {
        var hasher = Hasher()
        hasher.combine(messages.count)
        for message in messages {
            hasher.combine(message.id)
            hasher.combine(message.toolCalls.count)
            hasher.combine(message.toolResults.count)
            for result in message.toolResults {
                hasher.combine(result.callID)
                hasher.combine(result.content.utf8.count)
            }
        }
        let next = hasher.finalize()
        if next == fingerprint { return files }
        fingerprint = next
        files = ConversationChangeCollector.changedFiles(in: messages)
        return files
    }
}
