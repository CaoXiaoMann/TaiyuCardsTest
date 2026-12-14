import Foundation
import WebKit

/// 原生 → 网页回调统一出口。
/// 旧骨架用字符串拼接 JS（JWS 直接拼进单引号，有注入/转义风险）；这里一律
/// JSONSerialization 编码成 JSON 字面量再调用网页已登记的 __taiyu* 全局函数。
@MainActor
public final class JSBridge {
    public weak var webView: WKWebView?

    public init() {}

    /// 调用 window.<functionName>(<jsonObject>)，函数不存在时静默（网页旧版兼容）。
    public func call(_ functionName: String, _ payload: [String: Any]) {
        // 函数名拼进 JS 字符串，只许标识符字符，防将来动态传名时注入。
        guard Self.isSafeIdentifier(functionName),
              JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript(
            "window.\(functionName) && window.\(functionName)(\(json))",
            completionHandler: nil)
    }

    /// 给 window.<name> 赋字符串值（如 __taiyuAppleTxJws），同样走 JSON 编码防转义问题。
    public func setString(_ name: String, _ value: String) {
        guard Self.isSafeIdentifier(name),
              let data = try? JSONSerialization.data(withJSONObject: [value]),
              let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.\(name) = \(json)[0]", completionHandler: nil)
    }

    private static func isSafeIdentifier(_ name: String) -> Bool {
        !name.isEmpty && name.allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "$" }
    }
}

/// WKUserContentController 会强引用 handler；用弱代理避免 WebView ↔ Bridge 循环引用。
/// WKScriptMessageHandler 在现行 SDK 是 @MainActor 协议，代理同样标 @MainActor，
/// 转发调用才不跨隔离域（旧 SDK 下 Swift 5 语言模式仅警告）。
@MainActor
public final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?
    public init(_ target: WKScriptMessageHandler) { self.target = target }
    public func userContentController(_ userContentController: WKUserContentController,
                                      didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}
