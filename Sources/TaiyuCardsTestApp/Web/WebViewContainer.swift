import SwiftUI
import WebKit

/// WKWebView 容器：加载优先级 热更新目录 index.html → 包内 index.html → 诚实占位页。
/// 左滑返回（allowsBackForwardNavigationGestures）、深浅色跟随系统（网页 CSS 媒体查询）、
/// 安全区由 SwiftUI 容器处理，底部不 ignoresSafeArea 以免最后一张卡被遮（旧骨架忽略底部已改）。
public struct WebViewContainer: UIViewRepresentable {
    @ObservedObject var bridge: NativeBridge

    public init(bridge: NativeBridge) { self.bridge = bridge }

    public func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default() // 学习记录 localStorage 持久化

        let ucc = cfg.userContentController
        for name in NativeBridge.handlerNames {
            ucc.add(WeakScriptMessageHandler(bridge), name: name)
        }

        let webView = WKWebView(frame: .zero, configuration: cfg)
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        bridge.attach(webView: webView)
        loadContent(into: webView)
        return webView
    }

    public func updateUIView(_ uiView: WKWebView, context: Context) {}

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
        // 包内没放测试网页时如实占位，不假装已加载、不去拉正式站。
        webView.loadHTMLString("""
        <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        <body style="font-family:-apple-system;padding:48px 24px;line-height:1.7">
        <h2>测试版 Swift 壳</h2>
        <p>包内还没有放入测试版 index.html，也没有已下载的热更新内容。</p>
        <p>把测试版网页放进 App 包 Resources 后重新运行，或等测试 manifest 发布后走热更新下载。</p>
        </body>
        """, baseURL: nil)
    }
}
