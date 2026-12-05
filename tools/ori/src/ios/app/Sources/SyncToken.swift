import Security
import SwiftUI

/// The phone's own R2 token, which Tide signs its bucket requests with. It arrives once as an `ori://sync-token?account=…&key=…&secret=…` link, pasted or opened from the QR code `bun run ios:token` prints on my-pc, and lives in the Keychain. Until it is set, the app signs with the shared key the build writes to `Generated/Secrets.swift` (a stopgap; tools/ori/todos/take-the-shared-r2-key-out-of-the-ios-app).
struct SyncToken: Equatable {
    let account: String
    let accessKeyId: String
    let secretAccessKey: String

    init?(link: String) {
        guard let parts = URLComponents(string: link.trimmingCharacters(in: .whitespacesAndNewlines)), parts.scheme == "ori", parts.host == "sync-token" else { return nil }
        let value = { (name: String) in parts.queryItems?.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 } }
        guard let account = value("account"), let key = value("key"), let secret = value("secret") else { return nil }
        (self.account, accessKeyId, secretAccessKey) = (account, key, secret)
    }

    private init(account: String, accessKeyId: String, secretAccessKey: String) {
        (self.account, self.accessKeyId, self.secretAccessKey) = (account, accessKeyId, secretAccessKey)
    }

    static let shared = SyncToken(account: Secrets.r2AccountId, accessKeyId: Secrets.r2AccessKeyId, secretAccessKey: Secrets.r2SecretAccessKey)

    /// What Tide signs with: this phone's token, else the shared key.
    static var current: SyncToken { stored ?? shared }

    private var link: String {
        var parts = URLComponents()
        parts.scheme = "ori"
        parts.host = "sync-token"
        parts.queryItems = [URLQueryItem(name: "account", value: account), URLQueryItem(name: "key", value: accessKeyId), URLQueryItem(name: "secret", value: secretAccessKey)]
        return parts.string ?? ""
    }

    /// Readable after the first unlock, so background refresh can sync while the phone is locked.
    private static let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "org.taylormitchell.ori.sync-token", kSecAttrAccount as String: "r2"]

    static var stored: SyncToken? {
        var result: AnyObject?
        guard SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return SyncToken(link: String(decoding: data, as: UTF8.self))
    }

    func save() -> Bool {
        Self.remove()
        let item = Self.query.merging([kSecValueData as String: Data(link.utf8), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func remove() {
        SecItemDelete(query as CFDictionary)
    }
}

/// Sync setup: paste the token link, or scan the QR code with the Camera app, which opens the same link here.
struct SyncSetupSheet: View {
    @EnvironmentObject private var workspace: Workspace
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("ori://sync-token?…", text: $text, axis: .vertical)
                        .lineLimit(3...6)
                        .font(.footnote.monospaced())
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("sync-token-field")
                    PasteButton(payloadType: String.self) { strings in text = strings.first ?? "" }
                } footer: {
                    Text("Run `bun run ios:token` in tools/ori on my-pc. Scan its QR code with the Camera app, or paste the link it prints here. The token stays in this iPhone's Keychain.")
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
                if workspace.tokenSet {
                    Section {
                        Button("Remove Token", role: .destructive) {
                            workspace.removeToken()
                            dismiss()
                        }
                    } footer: {
                        Text("Sync stops until a token is set again.")
                    }
                }
            }
            .navigationTitle(workspace.tokenSet ? "Sync Token" : "Set Up Sync")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if workspace.setToken(link: text) { dismiss() } else { error = "That is not a sync token link. It starts with ori://sync-token." }
                    }
                    .fontWeight(.semibold)
                    .disabled(text.isEmpty)
                }
            }
        }
    }
}
