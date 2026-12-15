import CryptoKit
import Foundation
import Network

/// 正式 manifest 热更新检查 + 下载落地（吃正式 app-content 清单）。
/// 清单格式：{ "contentVersion": "20261214-49", "minShellVersion": "1.0.23",
///   "files": [ { "path": "index.html", "sha256": "<hex>", "size": 123 } ] }
/// 文件地址按 app-content/<contentVersion>/<path> 拼。
/// 状态回调对齐网页 __taiyuUpdateStatus 已登记字段：
///   {state: downloading|upToDate|readyToApply|shellTooOld|failed|deferredCellular,
///    progress: 0…1, currentVersion: String, lastCheck: ISO8601}
/// 下载到 taiyu-content/<version>/，逐文件 sha256 校验全过才切 current.txt，
/// 失败保留旧版；新版下次启动生效（readyToApply），不热替换正在跑的页面。
@MainActor
public final class ManifestUpdater {
    public var onStatus: ((_ payload: [String: Any]) -> Void)?
    private var checking = false
    private var lastCheckAt: Date?
    private var retryMonitor: NWPathMonitor?

    private struct Manifest: Decodable {
        struct FileEntry: Decodable {
            let path: String
            let url: String?
            let sha256: String?
            let size: Int64?
        }
        let contentVersion: String
        let minShellVersion: String?
        let files: [FileEntry]
    }

    /// force=true 为用户手动点「检查更新」，不受节流限制；
    /// 自动检查（页面加载、回前台、网络恢复）10 分钟内只跑一次，避免反复拉清单。
    public func checkAndDownload(force: Bool = false) {
        guard !checking else { return }
        if !force, let last = lastCheckAt, Date().timeIntervalSince(last) < 600 {
            return
        }
        checking = true
        lastCheckAt = Date()
        Task { [weak self] in
            await self?.run()
            self?.checking = false
        }
    }

    /// 蜂窝/低数据被推迟后，监听网络变化：切到非计费网络自动重试一次，
    /// 不再只能等下次冷启动（2026-12-15 机制修复）。
    private func scheduleRetryWhenUnmetered() {
        retryMonitor?.cancel()
        let monitor = NWPathMonitor()
        retryMonitor = monitor
        monitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied, !path.isExpensive else { return }
            Task { @MainActor [weak self] in
                guard let self, self.retryMonitor === monitor else { return }
                self.retryMonitor?.cancel()
                self.retryMonitor = nil
                self.checkAndDownload(force: true)
            }
        }
        monitor.start(queue: DispatchQueue(label: "taiyu.path-retry"))
    }

    private func report(_ state: String, progress: Double = 0) {
        onStatus?([
            "state": state,
            "progress": progress.isFinite ? min(1, max(0, progress)) : 0,
            "currentVersion": TaiyuTestEnvConfig.effectiveContentVersion,
            "lastCheck": ISO8601DateFormatter().string(from: Date()),
            "env": "production",
        ])
    }

    private func run() async {
        guard let manifestURL = URL(string: TaiyuTestEnvConfig.offlineManifestUrl) else {
            report("failed"); return
        }
        do {
            var req = URLRequest(url: manifestURL)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                report("failed"); return
            }
            let manifest = try JSONDecoder().decode(Manifest.self, from: data)
            // version 会拼进本地目录名，先验安全字符集防路径穿越。
            guard TaiyuTestEnvConfig.isSafeContentVersion(manifest.contentVersion),
                  !manifest.files.isEmpty else {
                report("failed"); return
            }
            if let minShell = manifest.minShellVersion,
               TaiyuTestEnvConfig.shellVersion.compare(minShell, options: .numeric) == .orderedAscending {
                report("shellTooOld"); return
            }
            // 不降级：清单版本不比当前生效版新就是最新（包内 Z58 时旧清单不回退）。
            guard TaiyuTestEnvConfig.isVersion(
                manifest.contentVersion,
                newerThan: TaiyuTestEnvConfig.effectiveContentVersion) else {
                report("upToDate"); return
            }
            // 增量：哈希未变的文件从已下载版/包内版复用，只下变了的
            // （常态 index/engine 约 1.3MB），蜂窝 5MB 门槛按实际下载量算，
            // 不再每版全量 20.9MB 永远过不了门槛（2026-12-15 机制修复）。
            let reuse = await planReuse(manifest)
            let downloadBytes = manifest.files
                .filter { reuse[$0.path] == nil }
                .reduce(Int64(0)) { $0 + ($1.size ?? 0) }
            if downloadBytes > 5 * 1024 * 1024, await isExpensivePath() {
                report("deferredCellular")
                scheduleRetryWhenUnmetered()
                return
            }
            try await download(manifest, reuse: reuse)
            report("readyToApply", progress: 1)
        } catch {
            report("failed")
        }
    }

    /// 逐文件找可复用本地副本：先已下载版、后包内版，sha256 与清单一致才复用。
    private func planReuse(_ manifest: Manifest) async -> [String: URL] {
        var reuse: [String: URL] = [:]
        let roots = [TaiyuTestEnvConfig.currentContentDir,
                     TaiyuTestEnvConfig.bundledContentDir].compactMap { $0 }
        for entry in manifest.files {
            guard let expected = entry.sha256?.lowercased(), expected.count == 64 else { continue }
            let components = entry.path.split(separator: "/", omittingEmptySubsequences: false)
            guard !entry.path.hasPrefix("/"),
                  components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
            else { continue }
            for root in roots {
                let candidate = root.appendingPathComponent(entry.path)
                guard FileManager.default.fileExists(atPath: candidate.path),
                      let digest = try? await Self.sha256Hex(of: candidate),
                      digest == expected
                else { continue }
                reuse[entry.path] = candidate
                break
            }
        }
        return reuse
    }

    private func download(_ manifest: Manifest, reuse: [String: URL]) async throws {
        let fm = FileManager.default
        let staging = TaiyuTestEnvConfig.contentRoot
            .appendingPathComponent("staging-\(manifest.contentVersion)", isDirectory: true)
        let dest = TaiyuTestEnvConfig.contentRoot
            .appendingPathComponent(manifest.contentVersion, isDirectory: true)
        do {
            try? fm.removeItem(at: staging)
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            let totalBytes = manifest.files.reduce(Int64(0)) { $0 + ($1.size ?? 0) }
            var doneBytes: Int64 = 0
            for entry in manifest.files {
                // 防路径穿越：path 逐段验，不许空段/"."/".."，不许绝对路径；
                // 热更新内容等同代码，下载地址只许 https，sha256 必填且须是 64 位 hex。
                let components = entry.path.split(separator: "/", omittingEmptySubsequences: false)
                guard !entry.path.hasPrefix("/"),
                      !components.isEmpty,
                      components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }),
                      let fileURL = URL(string: entry.url ?? "https://taiyu-cards.pages.dev/app-content/\(manifest.contentVersion)/\(entry.path)"), fileURL.scheme == "https",
                      let expected = entry.sha256?.lowercased(), expected.count == 64,
                      expected.allSatisfy({ $0.isHexDigit })
                else { throw URLError(.badURL) }
                let target = staging.appendingPathComponent(entry.path)
                try fm.createDirectory(at: target.deletingLastPathComponent(),
                                       withIntermediateDirectories: true)
                // 增量复用：本地副本哈希已在 planReuse 验过，直接拷贝不下载。
                if let local = reuse[entry.path] {
                    try? fm.removeItem(at: target)
                    try fm.copyItem(at: local, to: target)
                    doneBytes += entry.size ?? 0
                    report("downloading",
                           progress: totalBytes > 0 ? Double(doneBytes) / Double(totalBytes) : 0)
                    continue
                }
                let (tmp, response) = try await URLSession.shared.download(from: fileURL)
                defer { try? fm.removeItem(at: tmp) } // move 成功后路径不存在，无副作用
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                    throw URLError(.badServerResponse)
                }
                // 哈希在 nonisolated async 里算，不在 MainActor 上同步读大文件卡 UI。
                let digest = try await Self.sha256Hex(of: tmp)
                guard digest == expected else { throw URLError(.cannotDecodeContentData) }
                let actualSize = (try? fm.attributesOfItem(atPath: tmp.path)[.size] as? NSNumber)?
                    .int64Value ?? entry.size ?? 0
                try? fm.removeItem(at: target)
                try fm.moveItem(at: tmp, to: target)
                doneBytes += actualSize
                report("downloading",
                       progress: totalBytes > 0 ? Double(doneBytes) / Double(totalBytes) : 0)
            }
            guard fm.fileExists(atPath: staging.appendingPathComponent("index.html").path) else {
                throw URLError(.fileDoesNotExist)
            }
            try? fm.removeItem(at: dest)
            try fm.moveItem(at: staging, to: dest)
            try manifest.contentVersion.write(
                to: TaiyuTestEnvConfig.contentRoot.appendingPathComponent("current.txt"),
                atomically: true, encoding: .utf8)
        } catch {
            try? fm.removeItem(at: staging) // 失败不留半截 staging，旧版 current 不动
            throw error
        }
    }

    private nonisolated static func sha256Hex(of url: URL) async throws -> String {
        SHA256.hash(data: try Data(contentsOf: url))
            .map { String(format: "%02x", $0) }.joined()
    }

    private func isExpensivePath() async -> Bool {
        // 只 resume 一次的闸门：handler 可能在 monitor 队列上多次触发，
        // 用锁盒而不是捕获 var（并发闭包捕获可变变量 Swift 6 报错）。
        final class ResumeGate: @unchecked Sendable {
            private let lock = NSLock()
            private var resumed = false
            func claim() -> Bool {
                lock.lock(); defer { lock.unlock() }
                if resumed { return false }
                resumed = true
                return true
            }
        }
        let gate = ResumeGate()
        return await withCheckedContinuation { continuation in
            let monitor = NWPathMonitor()
            monitor.pathUpdateHandler = { path in
                guard gate.claim() else { return }
                monitor.pathUpdateHandler = nil // 断开 monitor↔handler 引用环
                monitor.cancel()
                continuation.resume(returning: path.isExpensive)
            }
            monitor.start(queue: DispatchQueue(label: "taiyu.path-monitor"))
        }
    }
}
