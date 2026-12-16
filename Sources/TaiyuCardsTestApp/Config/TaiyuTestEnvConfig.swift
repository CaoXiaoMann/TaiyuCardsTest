import Foundation

/// 正式环境配置（2026-12-14 Cao 定：Swift 壳直接覆盖正式 App）。
/// 正式包吃正式 manifest / 正式同地址后端，App 名「泰语单词卡」、正式 bundle。
public enum TaiyuTestEnvConfig {
    public static let bundleId = "com.xiaoman.taiyu.cards"
    public static let productId = "com.xiaoman.taiyu.cards.pro.monthly" // ¥5.99/月，¥5.99/月
    public static let apiBase = "https://taiyu-cards.pages.dev"
    public static let offlineManifestUrl = "https://taiyu-cards.pages.dev/app-content/manifest.json"
    public static let isSandbox = false
    /// 包内正式内容版本（Z106，与网页正式版一致）；manifest 同版时不重复下载。
    public static let bundledContentVersion = "20261216-106"

    /// 壳自身版本，manifest 的 minShellVersion 与它比较；低于要求回报 shellTooOld。
    public static var shellVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.36"
    }

    /// 热更新内容落地目录：Application Support/taiyu-content/
    /// current.txt 记录当前生效版本目录名，下载校验通过后才切换（原子替换指针）。
    public static var contentRoot: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("taiyu-content", isDirectory: true)
    }

    /// 内容版本号只能是单个安全目录名（防 manifest / current.txt 路径穿越，如 "../"）。
    public static func isSafeContentVersion(_ version: String) -> Bool {
        !version.isEmpty && version != "." && version != ".."
            && version.allSatisfy { $0.isLetter || $0.isNumber || $0 == "." || $0 == "_" || $0 == "-" }
    }

    /// 版本号按数字段比较（20261215-58 > 20261214-49）。
    public static func isVersion(_ a: String, newerThan b: String) -> Bool {
        a.compare(b, options: .numeric) == .orderedDescending
    }

    /// 已下载热更新目录。只认比包内版更新的下载版：
    /// 旧包升级后 current.txt 若还指向旧下载版（如 Z49），不能盖住新包内 Z59，
    /// 直接清指针回落包内版（2026-12-15 App 功能比网页少根因修复）。
    public static var currentContentDir: URL? {
        let pointer = contentRoot.appendingPathComponent("current.txt")
        guard let raw = try? String(contentsOf: pointer, encoding: .utf8) else { return nil }
        let version = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isSafeContentVersion(version) else { return nil }
        guard isVersion(version, newerThan: bundledContentVersion) else {
            try? FileManager.default.removeItem(at: pointer)
            return nil
        }
        let dir = contentRoot.appendingPathComponent(version, isDirectory: true)
        return FileManager.default.fileExists(atPath: dir.appendingPathComponent("index.html").path) ? dir : nil
    }

    public static var currentContentVersion: String? {
        currentContentDir?.lastPathComponent
    }

    /// 实际生效内容版本：有更新的下载版用下载版，否则包内版。
    public static var effectiveContentVersion: String {
        currentContentVersion ?? bundledContentVersion
    }

    /// 包内内容根目录（增量热更新复用未变文件时按相对路径取）。
    public static var bundledContentDir: URL? {
        Bundle.main.resourceURL
    }
}
