import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

/// 灵动岛 / Live Activity 占位实现（诚实标注：未真机验证）。
/// 能写的是 Activity 的启动/更新/结束与属性定义；真正显示还需要：
///   1) 独立 Widget Extension target（SPM library 里放不了，须在 Xcode 工程里加；
///      届时本属性类型要移到 App 与 Extension 共享的模块）；
///   2) Info.plist NSSupportsLiveActivities = YES；
///   3) iPhone 14 Pro 及以上真机 + 系统设置允许实时活动。
/// 网页桥：taiyuLiveActivity {action:"start"|"update"|"end", title, detail, progress}
/// 回报走 __taiyuUpdateStatus {live_activity: "started"|"updated"|"ended"|"unsupported"|"error"}。
/// 注意 ActivityContent 版 request/update/end 是 iOS 16.2 API，guard 必须写 16.2
/// （写 16.1 在部署目标 16.0 下编译不过）。
#if canImport(ActivityKit)
@available(iOS 16.2, *)
struct TaiyuStudyActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var detail: String
        var progress: Double // 0…1，今日目标完成度
    }
    var title: String
}
#endif

@MainActor
public final class LiveActivityManager {
    public var onStatus: ((_ payload: [String: Any]) -> Void)?

    public func handle(action: String, title: String, detail: String, progress: Double) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else {
            onStatus?(["live_activity": "unsupported"]); return
        }
        // progress 来自网页，NaN/Infinity/越界先收敛再进 ContentState。
        let clamped = progress.isFinite ? min(1, max(0, progress)) : 0
        switch action {
        case "start": start(title: title, detail: detail, progress: clamped)
        case "update": update(detail: detail, progress: clamped)
        case "end": end()
        default: onStatus?(["live_activity": "error", "message": "unknown action"])
        }
        #else
        onStatus?(["live_activity": "unsupported"])
        #endif
    }

    #if canImport(ActivityKit)
    @available(iOS 16.2, *)
    private func start(title: String, detail: String, progress: Double) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            onStatus?(["live_activity": "unsupported"]); return
        }
        Task { [weak self] in
            guard let self else { return }
            // 已有活动就更新它，不重复 request 堆出多个灵动岛活动。
            if let existing = Activity<TaiyuStudyActivityAttributes>.activities.first {
                await existing.update(.init(state: .init(detail: detail, progress: progress),
                                            staleDate: nil))
                self.onStatus?(["live_activity": "updated"])
                return
            }
            do {
                _ = try Activity.request(
                    attributes: TaiyuStudyActivityAttributes(title: title),
                    content: .init(state: .init(detail: detail, progress: progress), staleDate: nil))
                self.onStatus?(["live_activity": "started"])
            } catch {
                self.onStatus?(["live_activity": "error", "message": error.localizedDescription])
            }
        }
    }

    @available(iOS 16.2, *)
    private func update(detail: String, progress: Double) {
        Task { [weak self] in
            guard let self else { return }
            let activities = Activity<TaiyuStudyActivityAttributes>.activities
            guard !activities.isEmpty else {
                self.onStatus?(["live_activity": "error", "message": "no_activity"]); return
            }
            for activity in activities {
                await activity.update(.init(state: .init(detail: detail, progress: progress),
                                            staleDate: nil))
            }
            self.onStatus?(["live_activity": "updated"])
        }
    }

    @available(iOS 16.2, *)
    private func end() {
        Task { [weak self] in
            guard let self else { return }
            let activities = Activity<TaiyuStudyActivityAttributes>.activities
            guard !activities.isEmpty else {
                self.onStatus?(["live_activity": "error", "message": "no_activity"]); return
            }
            for activity in activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            self.onStatus?(["live_activity": "ended"])
        }
    }
    #endif
}
