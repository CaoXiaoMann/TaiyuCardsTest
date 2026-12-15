import AVFoundation
import CryptoKit
import Foundation

/// 原生音频通道：真下载 + 磁盘缓存 + AVAudioEngine 保调变速。
/// 网页契约（测试版 index.html 已登记）：
///   网页 → 原生 taiyuAudio {action:"play", id:<number>, url:<string>, rate:<number>}
///                      {action:"stop"}
///   原生 → 网页 __taiyuNativeAudioEvent({type:"start"|"end"|"fail", id:<number>})
/// 注意 id 必须是数字，网页端 `typeof ev.id !== "number"` 直接丢弃（旧骨架发字符串是 bug）。
/// 慢速 0.65 / 例句 0.85 只调 timePitch.rate，pitch=0 不降调。
@MainActor
public final class NativeAudioPlayer {
    public var onEvent: ((_ type: String, _ id: Int) -> Void)?

    private let engine = AVAudioEngine()
    private let playerNode = AVAudioPlayerNode()
    private let timePitch = AVAudioUnitTimePitch()
    private var generation = 0          // 每次 play/stop 自增，旧回调按代次丢弃
    private var currentId: Int?
    private var downloadTask: Task<Void, Never>?

    public init() {
        // App 启动即设 .playback：静音开关打开时点播放也要出声（2026-12-16 Cao 真机反馈）。
        // 慢速走 WKWebView Web Audio、不经原生桥，靠这里的共享会话类别兜底；
        // .mixWithOthers 保留原 .ambient 的混音行为，只改静音开关这一项。
        // 不设 MPNowPlayingInfoCenter，不注册灵动岛/锁屏播控。
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.mixWithOthers])
        engine.attach(playerNode)
        engine.attach(timePitch)
        engine.connect(playerNode, to: timePitch, format: nil)
        engine.connect(timePitch, to: engine.mainMixerNode, format: nil)
        timePitch.pitch = 0
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
            Task { @MainActor in self?.stopInternal(notifyFail: true) }
        }
    }

    public func play(id: Int, urlString: String, rate: Double) {
        generation += 1
        let gen = generation
        currentId = id
        downloadTask?.cancel()
        playerNode.stop()
        guard let url = URL(string: urlString), url.scheme == "https" || url.scheme == "http" else {
            currentId = nil
            onEvent?("fail", id); return
        }
        // rate 可能来自网页的 NaN/Infinity，喂给 AVAudioUnitTimePitch 前先收敛到有限值。
        timePitch.rate = Float(rate.isFinite ? max(0.5, min(1.5, rate)) : 1.0)
        timePitch.pitch = 0
        downloadTask = Task { [weak self] in
            guard let self else { return }
            do {
                let fileURL = try await self.cachedFile(for: url)
                guard gen == self.generation, !Task.isCancelled else { return }
                try self.startPlayback(fileURL: fileURL, id: id, generation: gen)
            } catch {
                guard gen == self.generation else { return }
                self.currentId = nil
                self.onEvent?("fail", id)
            }
        }
    }

    public func stop() {
        generation += 1
        downloadTask?.cancel()
        playerNode.stop()
        currentId = nil
    }

    private func stopInternal(notifyFail: Bool) {
        let id = currentId
        stop()
        if notifyFail, let id { onEvent?("fail", id) }
    }

    private func startPlayback(fileURL: URL, id: Int, generation gen: Int) throws {
        // .playback 不受静音开关影响：开静音点播放也要出声（2026-12-16 Cao 定，
        // 推翻旧「静音不发音」）。旧 .ambient 正是 App 静音无声根因。
        try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.mixWithOthers])
        try AVAudioSession.sharedInstance().setActive(true)
        let file = try AVAudioFile(forReading: fileURL)
        if !engine.isRunning { try engine.start() }
        playerNode.scheduleFile(file, at: nil) { [weak self] in
            Task { @MainActor in
                guard let self, gen == self.generation else { return }
                self.currentId = nil
                self.onEvent?("end", id)
            }
        }
        playerNode.play()
        onEvent?("start", id)
    }

    /// 下载到 Caches/taiyu-audio/<sha256(url)>.<ext>，命中缓存直接播；先写临时文件再挪，避免半截文件入缓存。
    private func cachedFile(for url: URL) async throws -> URL {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("taiyu-audio", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let digest = SHA256.hash(data: Data(url.absoluteString.utf8))
            .map { String(format: "%02x", $0) }.joined()
        let rawExt = url.pathExtension.lowercased()
        let ext = (!rawExt.isEmpty && rawExt.count <= 8
                   && rawExt.allSatisfy { $0.isLetter || $0.isNumber }) ? rawExt : "mp3"
        let dest = dir.appendingPathComponent("\(digest).\(ext)")
        if FileManager.default.fileExists(atPath: dest.path) { return dest }
        let (tmp, response) = try await URLSession.shared.download(from: url)
        // 下载临时文件用完即清（move 成功后该路径已不存在，remove 无副作用）。
        defer { try? FileManager.default.removeItem(at: tmp) }
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
    }
}
