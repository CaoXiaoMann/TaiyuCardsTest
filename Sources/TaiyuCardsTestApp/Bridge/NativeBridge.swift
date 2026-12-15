import Foundation
import UIKit
import WebKit

/// 网页 → 原生消息分发。处理器名与网页已登记契约一致，新增 taiyuLiveActivity。
///   taiyuAudio        {action:"play", id:number, url, rate} / {action:"stop"}
///   taiyuAudioDiag    {} → __taiyuNativeAudioDiag({ok:true, source:"swift_shell", …})
///   taiyuPurchase     {action:"buy"|"restore", token?:authToken}
///   taiyuUpdate       {action:"check"} → __taiyuUpdateStatus({state,…})
///   taiyuPush         {action:"register", token?:authToken, remindHour?:number}
///   taiyuLiveActivity {action:"start"|"update"|"end", title?, detail?, progress?}
/// 原生 → 网页只用已登记全局：__taiyuNativeAudioEvent / __taiyuNativeAudioDiag /
/// __taiyuUpdateStatus / __taiyuAppleTxJws / __taiyuProUnlocked，
/// 新增 __taiyuKeyboard（键盘 frame，网页未登记时静默）。
@MainActor
public final class NativeBridge: NSObject, ObservableObject, WKScriptMessageHandler {
    public static let handlerNames = [
        "taiyuAudio", "taiyuAudioDiag", "taiyuPurchase",
        "taiyuUpdate", "taiyuPush", "taiyuLiveActivity", "taiyuHaptic",
    ]

    public let js = JSBridge()
    public let audio = NativeAudioPlayer()
    public let store = StoreKitManager()
    public let push = PushManager()
    public let updater = ManifestUpdater()
    public let keyboard = KeyboardObserver()
    public let liveActivity = LiveActivityManager()

    public override init() {
        super.init()
        audio.onEvent = { [weak self] type, id in
            self?.js.call("__taiyuNativeAudioEvent", ["type": type, "id": id])
        }
        store.onUnlocked = { [weak self] in self?.js.call("__taiyuProUnlocked", [:]) }
        store.onJwsForWeb = { [weak self] jws in self?.js.setString("__taiyuAppleTxJws", jws) }
        store.onStatus = { [weak self] payload in self?.js.call("__taiyuUpdateStatus", payload) }
        push.onStatus = { [weak self] payload in self?.js.call("__taiyuUpdateStatus", payload) }
        push.onNotificationTap = { [weak self] payload in self?.js.call("__taiyuUpdateStatus", payload) }
        updater.onStatus = { [weak self] payload in self?.js.call("__taiyuUpdateStatus", payload) }
        keyboard.onChange = { [weak self] payload in self?.js.call("__taiyuKeyboard", payload) }
        liveActivity.onStatus = { [weak self] payload in self?.js.call("__taiyuUpdateStatus", payload) }
    }

    public func attach(webView: WKWebView) { js.webView = webView }

    public func userContentController(_ userContentController: WKUserContentController,
                                      didReceive message: WKScriptMessage) {
        let body = message.body as? [String: Any] ?? [:]
        switch message.name {
        case "taiyuAudio":
            if (body["action"] as? String) == "stop" {
                audio.stop()
            } else if let id = (body["id"] as? NSNumber)?.intValue,
                      let url = body["url"] as? String {
                audio.play(id: id, urlString: url,
                           rate: (body["rate"] as? NSNumber)?.doubleValue ?? 1.0)
            } else if let id = (body["id"] as? NSNumber)?.intValue {
                // 有 id 没 url 也要回报 fail，否则网页一直等这个 id 的事件。
                js.call("__taiyuNativeAudioEvent", ["type": "fail", "id": id])
            }
        case "taiyuAudioDiag":
            js.call("__taiyuNativeAudioDiag", [
                "ok": true, "source": "swift_shell",
                "env": "production", "shellVersion": TaiyuTestEnvConfig.shellVersion,
                "contentVersion": TaiyuTestEnvConfig.effectiveContentVersion,
            ])
        case "taiyuPurchase":
            // 先把 Sendable 值取出来再进 Task，不把 [String: Any] 的 body 捕获进并发闭包。
            let token = body["token"] as? String
            let isRestore = (body["action"] as? String) == "restore"
            Task {
                if isRestore {
                    await store.restore(authToken: token)
                } else {
                    await store.buy(authToken: token)
                }
            }
        case "taiyuUpdate":
            // 手动点「检查更新」force 不受节流；页面加载 status 走自动节流。
            updater.checkAndDownload(force: (body["action"] as? String) == "check")
        case "taiyuHaptic":
            // 练字打错轻震：网页现行发字符串 "light"，旧版发 {type:"typing_err"}，
            // 双协议都认（2026-12-15 补齐，Swift 壳此前根本没注册此处理器）。
            let kind = (message.body as? String)
                ?? (body["type"] as? String)
                ?? (body["kind"] as? String)
                ?? ""
            if kind == "light" || kind == "typing_err" {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
        case "taiyuPush":
            push.requestAndRegister(
                authToken: body["token"] as? String,
                remindHour: (body["remindHour"] as? NSNumber)?.intValue)
        case "taiyuLiveActivity":
            liveActivity.handle(
                action: body["action"] as? String ?? "",
                title: body["title"] as? String ?? "泰语单词卡",
                detail: body["detail"] as? String ?? "",
                progress: (body["progress"] as? NSNumber)?.doubleValue ?? 0)
        default:
            break
        }
    }
}
