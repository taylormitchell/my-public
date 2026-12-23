import Foundation
import os

/// Timestamps for the chain from foregrounding to fresh rows (`xcrun simctl spawn booted log stream --predicate 'category == "fresh"'`).
enum Fresh {
    private static let log = Logger(subsystem: "org.taylormitchell.ori", category: "fresh")

    static func mark(_ event: String) {
        if event != "poll answered changed=false" { ReadTrace.shared.note(String(event.prefix { $0 != "{" })) }
        log.notice("\(Date().timeIntervalSince1970, format: .fixed(precision: 3), privacy: .public) \(event, privacy: .public)")
    }
}
