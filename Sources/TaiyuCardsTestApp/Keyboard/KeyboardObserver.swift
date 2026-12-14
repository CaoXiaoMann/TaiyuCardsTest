import Foundation
import UIKit

/// 键盘观察：把键盘高度/显隐报给网页（__taiyuKeyboard），供练字页顶部折叠等逻辑使用。
/// 壳侧不主动收键盘：点发音/慢速/切题键盘不收起、进汇总页才收，是网页焦点逻辑，
/// 原生只提供真实键盘 frame，避免网页靠猜。网页未登记该回调时静默无副作用。
@MainActor
public final class KeyboardObserver {
    public var onChange: ((_ payload: [String: Any]) -> Void)?

    /// 观察者 token 盒：deinit 是 nonisolated 的，不能直接碰 @MainActor 隔离的
    /// [NSObjectProtocol] 属性（Swift 6 报错）；token 只在 init 写入、盒子 deinit
    /// 时注销，不与其它访问并发。
    private final class TokenBox {
        var tokens: [NSObjectProtocol] = []
        deinit { tokens.forEach { NotificationCenter.default.removeObserver($0) } }
    }
    private let tokenBox = TokenBox()

    public init() {
        let center = NotificationCenter.default
        tokenBox.tokens.append(center.addObserver(
            forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main
        ) { [weak self] note in
            let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
            Task { @MainActor in
                self?.onChange?(["visible": true, "height": Double(frame?.height ?? 0)])
            }
        })
        tokenBox.tokens.append(center.addObserver(
            forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.onChange?(["visible": false, "height": 0.0]) }
        })
    }
}
