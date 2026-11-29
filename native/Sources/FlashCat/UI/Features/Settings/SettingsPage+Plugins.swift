// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import SwiftUI

extension SettingsPage {
    func pluginsCard(wide: Bool) -> some View {
        PluginCenterSection(
            host: pluginHost, plugins: plugins, toolbox: state.toolbox
        ) { id in
            withAnimation(DS.Motion.snappy) { pluginDetailID = id }
        }
    }
}
