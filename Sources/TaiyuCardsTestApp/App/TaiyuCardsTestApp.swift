import SwiftUI
import UIKit

/// AppDelegate 只做 SwiftUI 拿不到的事：APNs device token 回调转发给 PushManager。
/// bridge 由 App 持有并注入，AppDelegate 经静态弱引用拿到同一实例。
// UIApplicationDelegate 在现行 SDK 是 @MainActor 协议；类标 @MainActor 后
// static weak bridge 也受 MainActor 隔离，避免非隔离可变全局的并发诊断。
@MainActor
public final class TaiyuAppDelegate: NSObject, UIApplicationDelegate {
    public static weak var bridge: NativeBridge?

    public func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Self.bridge?.push.didRegister(deviceToken: deviceToken)
    }

    public func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Self.bridge?.push.didFailToRegister(error: error)
    }
}

@main
public struct TaiyuCardsTestApp: App {
    @UIApplicationDelegateAdaptor(TaiyuAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var bridge: NativeBridge

    public init() {
        let bridge = NativeBridge()
        _bridge = StateObject(wrappedValue: bridge)
        TaiyuAppDelegate.bridge = bridge
    }

    public var body: some Scene {
        WindowGroup {
            // 不忽略底部安全区：最后一张卡/页脚不被 Home 条遮挡（交付前必查底部留白）。
            // 安全区背景与状态栏外观跟随网页手动选择/系统外观。
            WebViewContainer(bridge: bridge)
                .background(bridge.chromeSwiftUIColor.ignoresSafeArea())
                .preferredColorScheme(bridge.preferredColorScheme)
                // 回前台也查一次热更新（节流 10 分钟），不再只靠冷加载页面触发；
                // App 挂起切回来不重载页面时也能发现新版（2026-12-15 机制修复）。
                .onChange(of: scenePhase) { phase in
                    if phase == .active {
                        bridge.updater.checkAndDownload()
                    }
                }
        }
    }
}
