import Foundation

public struct MigratedRecords: Codable, Equatable, Sendable {
    public var knownWords: [String]
    public var wordbook: [WordEntry]
    public var typingTotalCount: Int
    public var gender: String
    public var theme: String
    public var migratedAt: String
}

/// 旧 旧版网页 localStorage 记录一次性迁移器：
/// - 迁移前保留原数据并生成 JSON 备份
/// - 只认「✓记住了」(thai-cards-known-v1)
/// - 迁移失败绝不清空旧数据
public final class RecordMigrator {
    public static let migrationDoneKey = "thai-cards-swift-migrated-v1"
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func migrateIfNeeded(fromLegacyMap legacy: [String: String]) -> Result<MigratedRecords, Error> {
        if defaults.bool(forKey: Self.migrationDoneKey),
           let existing = loadNativeRecords() {
            return .success(existing)
        }

        // 1. 迁移前先存完整原始快照备份
        if let backupData = try? JSONSerialization.data(withJSONObject: legacy, options: [.prettyPrinted]) {
            defaults.set(backupData, forKey: "thai-cards-legacy-backup-v1")
        }

        do {
            let knownRaw = legacy["thai-cards-known-v1"] ?? "[]"
            let knownList = (try? JSONDecoder().decode([String].self, from: Data(knownRaw.utf8))) ?? []

            let wbRaw = legacy["thai-cards-wordbook-v1"] ?? "[]"
            let wbList = (try? JSONDecoder().decode([WordEntry].self, from: Data(wbRaw.utf8))) ?? []

            let statsRaw = legacy["thai-cards-typing-stats-v1"] ?? "{}"
            let statsObj = (try? JSONSerialization.jsonObject(with: Data(statsRaw.utf8)) as? [String: Any]) ?? [:]
            let typingCount = (statsObj["total"] as? Int) ?? 0

            let gender = legacy["thai-cards-gender-v1"] ?? "male"
            let theme = legacy["thai-cards-theme-v1"] ?? "system"

            let migrated = MigratedRecords(
                knownWords: Array(Set(knownList)),
                wordbook: wbList,
                typingTotalCount: typingCount,
                gender: gender,
                theme: theme,
                migratedAt: ISO8601DateFormatter().string(from: Date())
            )
            let encoded = try JSONEncoder().encode(migrated)
            defaults.set(encoded, forKey: "thai-cards-native-records-v1")
            defaults.set(true, forKey: Self.migrationDoneKey)
            return .success(migrated)
        } catch {
            // 失败保留旧数据，不标记 migrated=true
            return .failure(error)
        }
    }

    public func loadNativeRecords() -> MigratedRecords? {
        guard let data = defaults.data(forKey: "thai-cards-native-records-v1") else { return nil }
        return try? JSONDecoder().decode(MigratedRecords.self, from: data)
    }

    public func exportBackupJSON() -> Data? {
        defaults.data(forKey: "thai-cards-native-records-v1") ?? defaults.data(forKey: "thai-cards-legacy-backup-v1")
    }
}
