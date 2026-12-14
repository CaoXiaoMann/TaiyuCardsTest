import Foundation
import UIKit
import UserNotifications

/// APNs 推送注册（测试环境）。
/// 流程：网页 taiyuPush {action:"register", token:<authToken>, remindHour:<0-23>}
///   → 请求通知权限 → registerForRemoteNotifications → AppDelegate 拿到 device token
///   → POST 测试后端 /api/push/register {device_token, platform:"ios", remind_hour}
/// 学习提醒默认关：只有网页显式发 register 才请求权限，不在启动时弹。
/// 卡点：需要 APNs 密钥注入测试后端（APNS_KEY_ID/TEAM_ID/PRIVATE_KEY）+ 真机 +
/// entitlements aps-environment=development，模拟器拿不到真实 token。
@MainActor
public final class PushManager: NSObject, UNUserNotificationCenterDelegate {
    public var onStatus: ((_ payload: [String: Any]) -> Void)?
    public var onNotificationTap: ((_ payload: [String: Any]) -> Void)?

    private var pendingAuthToken: String?
    private var pendingRemindHour = 20
    private var deviceTokenHex: String?

    public override init() {
        super.init()
        // delegate 必须尽早挂：冷启动点通知进来时若还没调过 register，
        // 晚挂会丢点击事件。挂 delegate 本身不弹权限，权限仍只在 register 时请求。
        UNUserNotificationCenter.current().delegate = self
    }

    public func requestAndRegister(authToken: String?, remindHour: Int?) {
        pendingAuthToken = authToken
        if let remindHour { pendingRemindHour = max(0, min(23, remindHour)) }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, error in
            let message = error?.localizedDescription
            Task { @MainActor in
                guard let self else { return }
                var payload: [String: Any] = ["push_granted": granted]
                if let message { payload["message"] = message }
                self.onStatus?(payload)
                if granted { UIApplication.shared.registerForRemoteNotifications() }
            }
        }
    }

    /// AppDelegate didRegisterForRemoteNotificationsWithDeviceToken 转发到这里。
    public func didRegister(deviceToken: Data) {
        deviceTokenHex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { await uploadTokenIfPossible() }
    }

    public func didFailToRegister(error: Error) {
        onStatus?(["push_registered": false, "message": error.localizedDescription])
    }

    private func uploadTokenIfPossible() async {
        guard let deviceTokenHex else { return }
        guard let token = pendingAuthToken, !token.isEmpty else {
            onStatus?(["push_registered": false, "reason": "needs_login"])
            return
        }
        guard let url = URL(string: TaiyuTestEnvConfig.apiBase + "/api/push/register") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let remindHour = pendingRemindHour // await 前取好，免得并发 register 改掉在途请求的值
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "device_token": deviceTokenHex, "platform": "ios", "remind_hour": remindHour,
        ])
        let ok = (try? await URLSession.shared.data(for: req)).map {
            (($0.1 as? HTTPURLResponse)?.statusCode ?? 0) / 100 == 2
        } ?? false
        onStatus?(["push_registered": ok])
    }

    // 前台也展示通知（学习提醒），点击后把 userInfo 交网页决定跳转。
    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        // 只把 Sendable 的 route 带过隔离域，payload 在 MainActor 上组装。
        let route = response.notification.request.content.userInfo["route"] as? String
        await MainActor.run {
            var payload: [String: Any] = ["push_tap": true]
            if let route { payload["route"] = route }
            self.onNotificationTap?(payload)
        }
    }
}
