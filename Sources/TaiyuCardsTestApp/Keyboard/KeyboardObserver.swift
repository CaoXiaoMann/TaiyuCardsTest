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
    /// 合入补：兜底改可取消 Task（MainActor 内睡眠），不用 DispatchWorkItem 闭包
    /// 跨隔离碰 MainActor 属性；hideNotified 去重，兜底与 didHide 只报一次 hidden。
    private var hideFallbackTask: Task<Void, Never>?
    private var hideNotified = false /* 初值 false：观察者中途创建时首次 hidden 也要报 */
    private var keyboardOpen = false /* Z105：真实键盘状态（willShow 置真、确认隐藏置假）；回前台补报看它，不看 hideNotified */

    private func notifyHiddenOnce() {
        guard !hideNotified else { return }
        hideNotified = true
        keyboardOpen = false
        onChange?(["visible": false, "height": 0.0])
    }

    public init() {
        // Z84: 回前台补报当前键盘状态，防切后台错过 willHide/didHide 后 Tab 一直藏
        tokenBox.tokens.append(NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                /* Z105 修复：旧条件 guard hideNotified 取反了（键盘开着时 hideNotified==false，
                   正是需要补报的情形；旧代码命中不到 = 死代码）。改为看 keyboardOpen：
                   若以为键盘还开着而回前台，取消兜底并确认隐藏一次，网页随后恢复 Tab。 */
                guard let self, self.keyboardOpen else { return }
                self.hideFallbackTask?.cancel()
                self.hideFallbackTask = nil
                self.notifyHiddenOnce()
            }
        })
        let center = NotificationCenter.default
        tokenBox.tokens.append(center.addObserver(
            forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main
        ) { [weak self] note in
            let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
            Task { @MainActor in
                guard let self else { return }
                self.hideFallbackTask?.cancel()
                self.hideFallbackTask = nil
                self.hideNotified = false
                self.keyboardOpen = true
                self.onChange?(["visible": true, "height": Double(frame?.height ?? 0)])
            }
        })
        tokenBox.tokens.append(center.addObserver(
            forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main
        ) { [weak self] note in
            let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0.25
            Task { @MainActor in
                guard let self else { return }
                self.hideFallbackTask?.cancel()
                // Z84: willHide 立即报 hiding，网页随即归位 Tab，淡入与键盘下落同步，
                // 不再等 didHide 后才开始恢复（旧链路合计延迟 0.45-1.55s 的主因）
                self.onChange?(["visible": false, "hiding": true, "height": 0.0, "duration": duration])
                // didHide/兜底仍报 hidden 做最终确认（去重只报一次）
                self.hideFallbackTask = Task { @MainActor [weak self] in
                    let delay = max(duration, 0.20) + 0.02 /* Z84: 兜底不再多等 80ms */
                    try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
                    guard !Task.isCancelled, let self else { return }
                    self.hideFallbackTask = nil
                    self.notifyHiddenOnce()
                }
            }
        })
        tokenBox.tokens.append(center.addObserver(
            forName: UIResponder.keyboardDidHideNotification, object: nil, queue: .main
        ) { [weak self] note in
            let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
            let screenH = UIScreen.main.bounds.height
            Task { @MainActor in
                guard let self else { return }
                // 交互下滑取消收起时 endFrame 仍在屏幕内，只确认真正离屏才通知隐藏完成；
                // 未离屏时不取消兜底（willShow 会取消并重置），避免漏报或误报。
                if let frame, frame.height > 1, frame.minY < screenH - 4 {
                    return
                }
                self.hideFallbackTask?.cancel()
                self.hideFallbackTask = nil
                self.notifyHiddenOnce()
            }
        })
    }
}
