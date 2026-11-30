// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import SwiftUI

/// 侧栏字号档位。只缩放侧栏本身（导航 / 项目 / 任务 / 设置入口），
/// 不碰对话正文；行高、图标和固定槽位按同一比例走，字变大时不会挤在一起。
enum SidebarTypeScale: String, CaseIterable, Identifiable, Sendable {
    case small
    case standard
    case large
    case xlarge

    static let storageKey = "sidebar.typeScale"
    static let defaultValue = SidebarTypeScale.standard

    var id: String { rawValue }

    var title: String {
        switch self {
        case .small: return "小"
        case .standard: return "标准"
        case .large: return "大"
        case .xlarge: return "特大"
        }
    }

    var factor: CGFloat {
        switch self {
        case .small: return 0.92
        case .standard: return 1
        case .large: return 1.08
        case .xlarge: return 1.16
        }
    }

    /// 字号取到 0.5pt，行高取整：档位之间不会落在半像素描边上。
    func size(_ base: CGFloat) -> CGFloat {
        ((base * factor) * 2).rounded() / 2
    }

    func height(_ base: CGFloat) -> CGFloat {
        (base * factor).rounded()
    }

    func font(_ base: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size(base), weight: weight)
    }

    func numberFont(_ base: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size(base), weight: weight).monospacedDigit()
    }
}

private struct SidebarTypeScaleKey: EnvironmentKey {
    static let defaultValue = SidebarTypeScale.standard
}

extension EnvironmentValues {
    var sidebarTypeScale: SidebarTypeScale {
        get { self[SidebarTypeScaleKey.self] }
        set { self[SidebarTypeScaleKey.self] = newValue }
    }
}
