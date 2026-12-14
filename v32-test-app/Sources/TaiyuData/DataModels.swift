import Foundation
import CryptoKit

public struct WordEntry: Codable, Identifiable, Equatable, Sendable {
    public var id: String { "\(k):\(t)" }
    public let t: String
    public let r: String
    public let z: String
    public let k: Int
    public let e: [String]?
}

public struct WordsPackFile: Codable, Sendable {
    public let version: String
    public let total: Int
    public let items: [WordEntry]
}

public struct DataPackManifest: Codable, Sendable {
    public let version: String
    public let url: String
    public let sha256: String
    public let sizeBytes: Int?
}

public enum DataPackError: Error {
    case invalidManifest
    case checksumMismatch
}

/// 纯数据更新器：仅下载结构化数据包并做 SHA-256 校验与原子切换，绝不下代码、绝不动态执行
public final class DataPackUpdater {
    private let fileManager = FileManager.default
    private let activeURL: URL

    public init(appSupportDir: URL) {
        self.activeURL = appSupportDir.appendingPathComponent("active_words_pack.json")
    }

    public func loadBundledOrActivePack() -> WordsPackFile? {
        if let data = try? Data(contentsOf: activeURL),
           let decoded = try? JSONDecoder().decode(WordsPackFile.self, from: data) {
            return decoded
        }
        if let bundleURL = Bundle.module.url(forResource: "words_pack", withExtension: "json"),
           let data = try? Data(contentsOf: bundleURL),
           let decoded = try? JSONDecoder().decode(WordsPackFile.self, from: data) {
            return decoded
        }
        return nil
    }

    public func applyDownloadedPack(_ rawData: Data, expectedSha256: String) throws -> WordsPackFile {
        let digest = SHA256.hash(data: rawData).map { String(format: "%02x", $0) }.joined()
        guard digest.lowercased() == expectedSha256.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else {
            throw DataPackError.checksumMismatch
        }
        let decoded = try JSONDecoder().decode(WordsPackFile.self, from: rawData)
        let tmpURL = activeURL.deletingLastPathComponent().appendingPathComponent("words_pack.tmp.json")
        try rawData.write(to: tmpURL, options: .atomic)
        if fileManager.fileExists(atPath: activeURL.path) {
            _ = try fileManager.replaceItemAt(activeURL, withItemAt: tmpURL)
        } else {
            try fileManager.moveItem(at: tmpURL, to: activeURL)
        }
        return decoded
    }
}
