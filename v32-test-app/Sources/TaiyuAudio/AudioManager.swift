import Foundation
import AVFoundation

@MainActor
public final class AudioManager: ObservableObject {
    @Published public private(set) var isPlaying = false
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let timePitch = AVAudioUnitTimePitch()

    public init() {
        engine.attach(player)
        engine.attach(timePitch)
        engine.connect(player, to: timePitch, format: nil)
        engine.connect(timePitch, to: engine.mainMixerNode, format: nil)
    }

    /// 慢速保调：只调整播放速率（慢速 0.65 / 例句 0.85），pitch 固定 0 cents 不降调
    public func playAudio(url: URL, rate: Double = 1.0) async {
        stop()
        isPlaying = true
        defer { isPlaying = false }
        timePitch.rate = Float(max(0.5, min(1.5, rate)))
        timePitch.pitch = 0
        do {
            let (localURL, _) = try await URLSession.shared.download(from: url)
            let file = try AVAudioFile(forReading: localURL)
            if !engine.isRunning { try engine.start() }
            await withCheckedContinuation { cont in
                player.scheduleFile(file, at: nil) {
                    cont.resume()
                }
                player.play()
            }
        } catch {
            // 静音或离线失败时熄灭动效
        }
    }

    public func stop() {
        player.stop()
        isPlaying = false
    }
}
