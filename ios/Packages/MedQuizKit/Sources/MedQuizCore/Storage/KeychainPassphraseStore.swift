import Foundation
import Security

public enum PassphraseHelpers {
    public static let minLength = 6
    public static let maxLength = 128
    private static let unmistakableAlphabet = Array("abcdefghjkmnpqrstuvwxyz23456789")

    public static func normalized(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func isValidLength(_ raw: String) -> Bool {
        let count = normalized(raw).count
        return count >= minLength && count <= maxLength
    }

    public static func mask(_ raw: String) -> String {
        let s = normalized(raw)
        guard !s.isEmpty else { return "****" }
        if s.count >= 8 {
            return "\(s.prefix(2))****\(s.suffix(2))"
        }
        return "****\(s.suffix(2))"
    }

    public static func generateReadable() -> String {
        var bytes = [UInt8](repeating: 0, count: 12)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let chars = bytes.map { unmistakableAlphabet[Int($0) % unmistakableAlphabet.count] }
        let p1 = String(chars[0..<4])
        let p2 = String(chars[4..<8])
        let p3 = String(chars[8..<12])
        return "med-\(p1)-\(p2)-\(p3)"
    }
}

public enum KeychainPassphraseError: Error, LocalizedError, Sendable {
    case unexpectedStatus(OSStatus)

    public var errorDescription: String? {
        switch self {
        case .unexpectedStatus(let status):
            return "钥匙串操作失败（状态码 \(status)）"
        }
    }
}

/// Stores the unified shared passphrase exclusively in the system Keychain —
/// never in UserDefaults, SQLite, or logs.
public struct KeychainPassphraseStore: Sendable {
    public let service: String
    public let account: String

    public init(
        service: String = "com.wintlin.medquiz.passphrase",
        account: String = "shared_sync_key"
    ) {
        self.service = service
        self.account = account
    }

    public func load() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    public func save(_ rawPassphrase: String) throws {
        let clean = PassphraseHelpers.normalized(rawPassphrase)
        let data = Data(clean.utf8)

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]

        let updateStatus = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }
        if updateStatus != errSecItemNotFound {
            throw KeychainPassphraseError.unexpectedStatus(updateStatus)
        }

        var addQuery = query
        for (k, v) in attributes {
            addQuery[k] = v
        }
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            throw KeychainPassphraseError.unexpectedStatus(addStatus)
        }
    }

    public func delete() throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainPassphraseError.unexpectedStatus(status)
        }
    }
}
