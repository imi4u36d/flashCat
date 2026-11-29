// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import FlashCatCore
import FlashCatKit
import SwiftUI

/// 工具定义编辑器。参数和步骤都是可编辑的数据，不执行任意脚本。
struct ToolEditorSheet: View {
    @ObservedObject var toolbox: ToolboxStore
    let isNew: Bool

    @Environment(\.dismiss) private var dismiss
    @State private var draft: ToolboxDefinition
    @State private var error: String?

    init(toolbox: ToolboxStore, definition: ToolboxDefinition?, isNew: Bool) {
        self.toolbox = toolbox
        self.isNew = isNew
        _draft = State(
            initialValue: definition
                ?? ToolboxDefinition(
                    id: "", title: "", summary: "",
                    steps: [
                        ToolboxStep(
                            operation: "fs.list", arguments: ["path": "."],
                            output: "entries")
                    ]))
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            DSDivider()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    identityCard
                    inputsCard
                    if !draft.isMeta {
                        stepsCard
                    } else {
                        Text(L10n.t("工具管理由 Host 执行，只可修改名称、描述和启停。"))
                            .font(DS.Font.xs)
                            .foregroundStyle(DS.text3)
                            .padding(.horizontal, 2)
                    }
                    if let error {
                        Text(error)
                            .font(DS.Font.xs)
                            .foregroundStyle(DS.err)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(16)
            }
            .scrollIndicators(.never)
            DSDivider()
            footer
        }
        .frame(minWidth: 760, idealWidth: 820, maxWidth: 920)
        .frame(minHeight: 620, idealHeight: 720, maxHeight: 820)
    }

    private var header: some View {
        HStack(spacing: 9) {
            Image(systemName: "wrench.and.screwdriver")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(DS.accent)
                .frame(width: 18)
            Text(L10n.t(isNew ? "新增工具" : "编辑工具"))
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(DS.text)
            Text(L10n.t(draft.isBuiltIn ? "内置" : "自定义"))
                .font(DS.Font.xs)
                .foregroundStyle(DS.text3)
            Spacer(minLength: 8)
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(DS.text3)
                    .frame(width: 24, height: 24)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(L10n.t("关闭"))
        }
        .padding(.horizontal, 16)
        .frame(height: 46)
    }

    private var identityCard: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    field("名称") {
                        TextField("", text: $draft.title)
                            .textFieldStyle(.roundedBorder)
                    }
                    field("ID") {
                        TextField("custom.", text: $draft.id)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 11, design: .monospaced))
                            .disabled(!isNew)
                    }
                }
                field("描述") {
                    TextEditor(text: $draft.summary)
                        .font(DS.Font.prose(12))
                        .frame(height: 58)
                        .padding(5)
                        .background(DS.rect(DS.Radius.sm).fill(DS.bg))
                        .overlay(DS.rect(DS.Radius.sm).strokeBorder(DS.line, lineWidth: 1))
                }
                Toggle(L10n.t("启用"), isOn: $draft.enabled)
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .tint(DS.accent)
            }
            .padding(14)
        }
    }

    private var inputsCard: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text(L10n.t("输入"))
                        .font(DS.Font.sm.weight(.semibold))
                        .foregroundStyle(DS.text)
                    Spacer(minLength: 8)
                    Button {
                        draft.parameters.append(ToolboxParameter(name: "param"))
                    } label: {
                        Label(L10n.t("添加"), systemImage: "plus")
                    }
                    .buttonStyle(.ds(.ghost, size: .small))
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                DSDivider()
                if draft.parameters.isEmpty {
                    Text(L10n.t("没有输入参数。"))
                        .font(DS.Font.xs)
                        .foregroundStyle(DS.text3)
                        .padding(14)
                } else {
                    ForEach($draft.parameters) { $parameter in
                        HStack(spacing: 7) {
                            TextField(L10n.t("名称"), text: $parameter.name)
                                .textFieldStyle(.roundedBorder)
                                .frame(width: 130)
                            Picker("", selection: $parameter.type) {
                                ForEach(ToolboxParameterType.allCases, id: \.self) { type in
                                    Text(L10n.t(type.title)).tag(type)
                                }
                            }
                            .labelsHidden()
                            .frame(width: 82)
                            Toggle(L10n.t("必填"), isOn: $parameter.required)
                                .toggleStyle(.checkbox)
                                .controlSize(.small)
                            TextField(
                                L10n.t("默认值"),
                                text: Binding(
                                    get: { parameter.defaultValue ?? "" },
                                    set: { parameter.defaultValue = $0.isEmpty ? nil : $0 })
                            )
                            .textFieldStyle(.roundedBorder)
                            Button {
                                draft.parameters.removeAll { $0.id == parameter.id }
                            } label: {
                                Image(systemName: "trash")
                                    .font(.system(size: 10))
                                    .foregroundStyle(DS.text3)
                                    .frame(width: 20, height: 20)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 6)
                        if parameter.id != draft.parameters.last?.id {
                            DSDivider().padding(.leading, 14)
                        }
                    }
                }
            }
        }
    }

    private var stepsCard: some View {
        SettingsCard {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text(L10n.t("步骤"))
                        .font(DS.Font.sm.weight(.semibold))
                        .foregroundStyle(DS.text)
                    Spacer(minLength: 8)
                    Button {
                        draft.steps.append(
                            ToolboxStep(
                                operation: "fs.list", arguments: ["path": "."],
                                output: "entries"))
                    } label: {
                        Label(L10n.t("添加"), systemImage: "plus")
                    }
                    .buttonStyle(.ds(.ghost, size: .small))
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                DSDivider()

                ForEach($draft.steps) { $step in
                    stepEditor($step)
                    if step.id != draft.steps.last?.id {
                        DSDivider().padding(.leading, 14)
                    }
                }
            }
        }
    }

    private func stepEditor(_ step: Binding<ToolboxStep>) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 7) {
                Picker("", selection: step.operation) {
                    ForEach(ToolboxStore.allowedOperations.sorted(), id: \.self) { operation in
                        Text(operation).tag(operation)
                    }
                }
                .labelsHidden()
                .frame(width: 170)
                TextField(
                    L10n.t("输出名"),
                    text: Binding(
                        get: { step.wrappedValue.output ?? "" },
                        set: { step.wrappedValue.output = $0.isEmpty ? nil : $0 })
                )
                .textFieldStyle(.roundedBorder)
                .frame(width: 110)
                TextField(
                    L10n.t("遍历输出"),
                    text: Binding(
                        get: { step.wrappedValue.forEach ?? "" },
                        set: { step.wrappedValue.forEach = $0.isEmpty ? nil : $0 })
                )
                .textFieldStyle(.roundedBorder)
                .frame(width: 110)
                Spacer(minLength: 4)
                Button {
                    draft.steps.removeAll { $0.id == step.wrappedValue.id }
                } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 10))
                        .foregroundStyle(DS.text3)
                        .frame(width: 20, height: 20)
                }
                .buttonStyle(.plain)
            }
            TextEditor(text: argumentsBinding(step))
                .font(.system(size: 11, design: .monospaced))
                .frame(height: 48)
                .padding(5)
                .background(DS.rect(DS.Radius.sm).fill(DS.bg))
                .overlay(DS.rect(DS.Radius.sm).strokeBorder(DS.line, lineWidth: 1))
            Text(L10n.t("参数：每行 key=value，例如 path={{folder}}"))
                .font(DS.Font.xs)
                .foregroundStyle(DS.text3)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }

    private func argumentsBinding(_ step: Binding<ToolboxStep>) -> Binding<String> {
        Binding(
            get: {
                step.wrappedValue.arguments
                    .sorted { $0.key < $1.key }
                    .map { "\($0.key)=\($0.value)" }
                    .joined(separator: "\n")
            },
            set: { text in
                var arguments: [String: String] = [:]
                for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
                    let line = line.trimmingCharacters(in: .whitespaces)
                    guard !line.isEmpty, let index = line.firstIndex(of: "=") else { continue }
                    let key = line[..<index].trimmingCharacters(in: .whitespaces)
                    let value = line[line.index(after: index)...]
                        .trimmingCharacters(in: .whitespaces)
                    guard !key.isEmpty else { continue }
                    arguments[key] = value
                }
                step.wrappedValue.arguments = arguments
            })
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Text(L10n.t("保存后立即对 Agent 生效。"))
                .font(DS.Font.xs)
                .foregroundStyle(DS.text3)
            Spacer(minLength: 8)
            Button(L10n.t("取消")) { dismiss() }
                .buttonStyle(.ds(.secondary, size: .regular))
            Button(L10n.t("保存")) { save() }
                .buttonStyle(.ds(.primary, size: .regular))
        }
        .padding(.horizontal, 16)
        .frame(height: 52)
    }

    private func field<Content: View>(
        _ title: String, @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(DS.Font.xs)
                .foregroundStyle(DS.text3)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func save() {
        error = nil
        do {
            if isNew {
                _ = try toolbox.create(draft)
            } else {
                _ = try toolbox.update(draft)
            }
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
