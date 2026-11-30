// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import Foundation

/// Runtime localization for strings that are not literal keys in a SwiftUI view.
///
/// The app ships one String Catalog (`Resources/Localizable.xcstrings`) with
/// Simplified Chinese as the source language and English translations. Views
/// whose text comes from a variable look it up here so model names, URLs and
/// other user data simply fall back to themselves.
package enum L10n {
    /// The SwiftPM resource bundle that carries the compiled String Catalog.
    /// It lives in the app's Resources folder, so this works both for the
    /// packaged app and for `swift run`.
    package static let bundle: Bundle = .module

    /// 同一条文案在 body 里会被反复查：一个流式回答里 `L10n.t` 能排到
    /// 主线程数百毫秒。`NSBundle.localizedString` 每次都要查表、可能访问
    /// 磁盘；这里做一层进程内缓存。语言切换需要重启，进程内缓存不会过期。
    private static let cache: NSCache<NSString, NSString> = {
        let cache = NSCache<NSString, NSString>()
        cache.countLimit = 4096
        return cache
    }()

    /// Looks up a runtime key in the current app language.
    package static func t(_ key: String) -> String {
        if let hit = cache.object(forKey: key as NSString) {
            return hit as String
        }
        let value = bundle.localizedString(forKey: key, value: key, table: nil)
        cache.setObject(value as NSString, forKey: key as NSString)
        return value
    }

    /// Looks up a format string and substitutes the given arguments.
    package static func format(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: t(key), arguments: arguments)
    }
}
