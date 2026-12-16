import SwiftUI
import WebKit

/// WKWebView 容器：加载优先级 热更新目录 index.html → 包内 index.html → 诚实占位页。
/// 左滑返回（allowsBackForwardNavigationGestures）、全屏背景由底层原生 SwiftUI 渐变层绘制，
/// 安全区由 SwiftUI 容器处理，底部不 ignoresSafeArea 以免最后一张卡被遮。
public struct WebViewContainer: UIViewRepresentable {
    @ObservedObject var bridge: NativeBridge

    public init(bridge: NativeBridge) {
        self.bridge = bridge
    }

    public func makeUIView(context: Context) -> WKWebView {
        let ucc = WKUserContentController()
        for name in NativeBridge.handlerNames {
            ucc.add(WeakScriptMessageHandler(bridge), name: name) /* 弱引用防 WKUserContentController 强持有 bridge 成环 */
        }
        // 注入原生能力标志，网页仅在收到 __taiyuNativeTabReady 握手后才隐藏网页 Tab
        let capScript = WKUserScript(
            source: "window.__taiyuNativeApp = true; window.__taiyuNativeTabCapable = true;",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        ucc.addUserScript(capScript)

        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.websiteDataStore = .default() // 学习记录 localStorage 持久化（Gemini 版删了这一行，恢复）
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []

        let webView = WKWebView(frame: .zero, configuration: cfg)
        webView.allowsBackForwardNavigationGestures = true
        // Z86 页面重影候选：不透明 + 主题底色，防左滑返回快照黑底（详见
        // NativeBridge.applyAppearance）；attach 时 applyAppearance 再按当前
        // 主题校准一次，深浅切换走同一入口。
        webView.isOpaque = true
        webView.backgroundColor = bridge.chromeUIColor
        webView.scrollView.backgroundColor = bridge.chromeUIColor
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        if #available(iOS 15.0, *) {
            webView.underPageBackgroundColor = bridge.chromeUIColor
        }
        bridge.attach(webView: webView)

        loadContent(into: webView)
        return webView
    }

    public func updateUIView(_ uiView: WKWebView, context: Context) {
        bridge.applyAppearance(to: uiView)
    }

    public static func dismantleUIView(_ uiView: WKWebView, coordinator: ()) {
        for name in NativeBridge.handlerNames {
            uiView.configuration.userContentController.removeScriptMessageHandler(forName: name)
        }
    }
    private func loadContent(into webView: WKWebView) {
        if let dir = TaiyuTestEnvConfig.currentContentDir {
            let index = dir.appendingPathComponent("index.html")
            webView.loadFileURL(index, allowingReadAccessTo: dir)
            return
        }
        if let bundled = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(bundled, allowingReadAccessTo: bundled.deletingLastPathComponent())
            return
        }
        // 包内没放网页时如实占位，不假装已加载。
        webView.loadHTMLString("""
        <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        <body style="font-family:-apple-system;padding:48px 24px;line-height:1.7">
        <h2>泰语单词卡</h2>
        <p>包内还没有放入 index.html，也没有已下载的热更新内容。</p>
        <p>请重新安装完整安装包，或联网后重启 App 走热更新下载。</p>
        </body>
        """, baseURL: nil)
    }
}
