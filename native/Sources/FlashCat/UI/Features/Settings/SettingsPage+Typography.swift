// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import AppKit
import FlashCatCore
import FlashCatKit
import SwiftUI

extension SettingsPage {
    /// 「字体」分区：当前只放侧栏字号。行高与图标跟着同一档位走，
    /// 预览用的就是侧栏本身的 token，避免设置页和实际效果两套读法。
    func fontCard(wide: Bool) -> some View {
        SettingsCard {
            SettingsRow(
                title: "侧栏字号",
                detail: "导航、项目与会话同步缩放；对话正文不受影响"
            ) {
                NativeSegmented(
                    selection: Binding(
                        get: { sidebarTypeScale },
                        set: { storedSidebarTypeScale = $0.rawValue }),
                    options: SidebarTypeScale.allCases.map { ($0, $0.title) }
                )
                .fixedSizeWhen(wide)
            }

            DSDivider()

            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.t("预览"))
                    .font(DS.Font.xs)
                    .foregroundStyle(DS.text3)
                sidebarFontPreview
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            DSDivider()

            SettingsRow(
                title: "恢复默认",
                detail: "回到标准档位"
            ) {
                Button {
                    storedSidebarTypeScale = SidebarTypeScale.defaultValue.rawValue
                } label: {
                    Text(L10n.t("恢复"))
                }
                .buttonStyle(.ds(sidebarTypeScale == .standard ? .secondary : .primary, size: .small))
                .disabled(sidebarTypeScale == .standard)
                .help(L10n.t("恢复标准字号"))
            }
        }
    }

    private var sidebarFontPreview: some View {
        let scale = sidebarTypeScale
        return VStack(spacing: 0) {
            HStack(spacing: 9) {
                Image(systemName: "cpu")
                    .font(.system(size: scale.size(15), weight: .regular))
                    .foregroundStyle(DS.text)
                    .frame(width: scale.height(20))
                Text(L10n.t("引擎"))
                    .font(scale.font(14, weight: .regular))
                    .foregroundStyle(DS.text)
                Spacer(minLength: 0)
            }
            .padding(.leading, 10)
            .padding(.trailing, 8)
            .frame(height: scale.height(34))
            .background(DS.rowSelected)
            .clipShape(DS.rect(DS.Radius.xs))

            HStack(spacing: 6) {
                Text(L10n.t("一条任务的标题"))
                    .font(scale.font(14, weight: .light))
                    .foregroundStyle(DS.text)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Text(L10n.t("1天"))
                    .font(scale.numberFont(11))
                    .foregroundStyle(DS.text3)
            }
            .padding(.leading, 10 + scale.height(14) + 7)
            .padding(.trailing, 8)
            .frame(height: scale.height(30))
        }
        .padding(4)
        .background(DS.rect(DS.Radius.sm).fill(DS.bg))
        .clipShape(DS.rect(DS.Radius.sm))
    }
}
