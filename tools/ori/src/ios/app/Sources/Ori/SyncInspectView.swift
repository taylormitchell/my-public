import SwiftUI

/// Settings > Sync and diagnostics: what sync is doing and has done, drawn from the same `SyncActivity` that feeds telemetry. Copy all puts it on the clipboard as text for an agent.
struct SyncInspectView: View {
    @EnvironmentObject private var workspace: Workspace
    @ObservedObject var activity: SyncActivity
    @ObservedObject var status: SyncStatus
    @State private var copied = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let sections = activity.sections(status: status, workspace: workspace.root, device: Workspace.device)
            Form {
                ForEach(sections) { section in
                    Section(section.title) {
                        if section.rows.isEmpty {
                            Text("Nothing yet").foregroundStyle(.secondary)
                        }
                        ForEach(Array(section.rows.enumerated()), id: \.offset) { _, row in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.label).font(.footnote).foregroundStyle(.secondary)
                                Text(row.value).font(.callout.monospacedDigit()).textSelection(.enabled)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("Sync and diagnostics")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button(copied ? "Copied" : "Copy all") {
                    UIPasteboard.general.string = activity.report(status: status, workspace: workspace.root, device: Workspace.device)
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(2)); copied = false }
                }
                .accessibilityIdentifier("sync-inspect-copy")
            }
        }
    }
}
