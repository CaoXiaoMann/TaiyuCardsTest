import Foundation
import SwiftUI
import UIKit
import WebKit

/// 网页 → 原生消息分发。处理器名与网页已登记契约一致，新增 taiyuLiveActivity / taiyuTheme / taiyuTab。
///   taiyuAudio        {action:"play", id:number, url, rate} / {action:"stop"}
///   taiyuAudioDiag    {} → __taiyuNativeAudioDiag({ok:true, source:"swift_shell", …})
///   taiyuPurchase     {action:"buy"|"restore", token?:authToken}
///   taiyuUpdate       {action:"check"} → __taiyuUpdateStatus({state,…})
///   taiyuPush         {action:"register", token?:authToken, remindHour?:number}
///   taiyuLiveActivity {action:"start"|"update"|"end", title?, detail?, progress?}
///   taiyuTheme        {theme:"light"|"dark"|"system", dark:Bool, chrome:String}
///   taiyuTab          {action:"hello"|"sync", tab:String?, visible:Bool, badge:Int}
/// 原生 → 网页：__taiyuNativeAudioEvent / __taiyuNativeAudioDiag /
/// __taiyuUpdateStatus / __taiyuAppleTxJws / __taiyuProUnlocked /
/// __taiyuKeyboard / __taiyuNativeTabReady / __taiyuSelectTab。
@MainActor
public final class NativeBridge: NSObject, ObservableObject, WKScriptMessageHandler {
    public static let handlerNames = [
        "taiyuAudio", "taiyuAudioDiag", "taiyuPurchase",
        "taiyuUpdate", "taiyuPush", "taiyuLiveActivity", "taiyuHaptic",
        "taiyuTheme", "taiyuTab",
    ]

    private static let themeDefaultsKey = "taiyu.themeSel.v1"
    private static let lightChromeUIColor = UIColor(red: 251.0 / 255.0, green: 248.0 / 255.0, blue: 241.0 / 255.0, alpha: 1.0) // #FBF8F1

    @Published public var themeSel: String
    @Published public var chromeDark: Bool

    // Z69 原生 Tab 握手与双向同步状态：只有收到网页 hello/sync 后才接管显示，防双 Tab / 缺 Tab
    @Published public var nativeTabActive: Bool = false
    @Published public var activeTab: String = "learn"
    @Published public var tabVisible: Bool = false
    @Published public var bookBadgeCount: Int = 0

    // z88 卡顿候选：applyAppearance 去重缓存。updateUIView 在任一 @Published
    // 变化时都会被调用，未变时重设 window/webView 外观会制造转场同帧重算。
    private var lastAppearanceKey: String?
    private weak var lastAppearanceWebView: WKWebView?

    public let js = JSBridge()
    public let audio = NativeAudioPlayer()
    public let store = StoreKitManager()
    public let push = PushManager()
    public let updater = ManifestUpdater()
    public let keyboard = KeyboardObserver()
    public let liveActivity = LiveActivityManager()
    private let selectionHaptic = UISelectionFeedbackGenerator()
    private let lightImpactHaptic = UIImpactFeedbackGenerator(style: .light)

    public override init() {
        let saved = UserDefaults.standard.string(forKey: Self.themeDefaultsKey)
        let initialSel = (saved == "light" || saved == "dark") ? saved! : "system"
        self.themeSel = initialSel
        if initialSel == "dark" {
            self.chromeDark = true
        } else if initialSel == "light" {
            self.chromeDark = false
        } else {
            self.chromeDark = UIScreen.main.traitCollection.userInterfaceStyle == .dark
        }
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

    public var preferredColorScheme: ColorScheme? {
        switch themeSel {
        case "dark": return .dark
        case "light": return .light
        default: return nil
        }
    }

    public var chromeUIColor: UIColor {
        switch themeSel {
        case "dark":
            return .black
        case "light":
            return Self.lightChromeUIColor
        default:
            return UIColor { tc in
                tc.userInterfaceStyle == .dark ? .black : Self.lightChromeUIColor
            }
        }
    }

    public var chromeSwiftUIColor: Color {
        Color(uiColor: chromeUIColor)
    }

    public func applyAppearance(to webView: WKWebView?) {
        let style: UIUserInterfaceStyle = themeSel == "dark" ? .dark : (themeSel == "light" ? .light : .unspecified)
        let bg = chromeUIColor
        let key = "\(themeSel)|\(chromeDark)|\(webView?.window != nil)"
        if key == lastAppearanceKey, lastAppearanceWebView === webView, webView != nil {
            return
        }
        lastAppearanceKey = key
        lastAppearanceWebView = webView
        if let win = webView?.window {
            win.overrideUserInterfaceStyle = style
            win.backgroundColor = bg
        }
        webView?.overrideUserInterfaceStyle = style
        // Z86 页面重影候选：左滑返回时 WKWebView 用历史快照垫在当前页下，
        // 透明 WebView 的快照不带页面底色、半透明玻璃卡直接压在 WebKit 黑色
        // 衬底上，整页发黑发灰约 0.4 秒。改不透明并以主题底色（浅 #FBF8F1 /
        // 深黑，与网页 --bg 一致）作 WebView/滚动/页下底色，快照衬底同色；
        // 网页 body 环境光渐变本身不透明，盖住 WebView 框内区域，框外安全区
        // 仍由 SwiftUI NativeAmbientBackground 绘制，顶底衔接不变。
        webView?.isOpaque = true
        webView?.backgroundColor = bg
        webView?.scrollView.backgroundColor = bg
        if #available(iOS 15.0, *) {
            webView?.underPageBackgroundColor = bg
        }
    }

    public func attach(webView: WKWebView) {
        js.webView = webView
        applyAppearance(to: webView)
    }

    public func selectTabFromNative(_ tab: String) {
        if activeTab != tab { activeTab = tab }
        js.call("__taiyuSelectTab", ["tab": tab])
    }

    public func prepareSelectionHaptic() {
        selectionHaptic.prepare()
    }

    public func triggerSelectionHaptic() {
        selectionHaptic.selectionChanged()
        selectionHaptic.prepare()
    }

    public func userContentController(_ userContentController: WKUserContentController,
                                      didReceive message: WKScriptMessage) {
        let body = (message.body as? [String: Any]) ?? [:]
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
            updater.checkAndDownload(force: (body["action"] as? String) == "check")
        case "taiyuHaptic":
            let kind = (message.body as? String)
                ?? (body["type"] as? String)
                ?? (body["kind"] as? String)
                ?? ""
            if kind == "light" || kind == "typing_err" {
                lightImpactHaptic.impactOccurred()
                lightImpactHaptic.prepare()
            }
        case "taiyuTheme":
            let rawSel = body["theme"] as? String ?? "system"
            let sel = (rawSel == "light" || rawSel == "dark") ? rawSel : "system"
            let dark = (body["dark"] as? NSNumber)?.boolValue ?? (sel == "dark")
            if sel != themeSel || dark != chromeDark {
                if sel == "system" {
                    UserDefaults.standard.removeObject(forKey: Self.themeDefaultsKey)
                } else {
                    UserDefaults.standard.set(sel, forKey: Self.themeDefaultsKey)
                }
                themeSel = sel
                chromeDark = dark
                applyAppearance(to: js.webView)
            }
        case "taiyuTab":
            let action = body["action"] as? String ?? "sync"
            // z88：@Published 赋值前等值守卫，避免同值消息触发整棵 SwiftUI 树重算
            if let tab = body["tab"] as? String, !tab.isEmpty, tab != activeTab {
                activeTab = tab
            }
            if let vis = (body["visible"] as? NSNumber)?.boolValue, vis != tabVisible {
                tabVisible = vis
            }
            if let badge = (body["badge"] as? NSNumber)?.intValue {
                let nextBadge = max(0, badge)
                if nextBadge != bookBadgeCount { bookBadgeCount = nextBadge }
            }
            if !nativeTabActive || action == "hello" {
                nativeTabActive = true
                js.call("__taiyuNativeTabReady", ["ready": true])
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
