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
    private var becomeActiveTask: Task<Void, Never>? /* Z106：回前台补报宽限期任务（450ms 内收到 willShow 即取消） */
    private var keyboardShownAfterBecomeActive = false /* Z106：本次回前台后是否又收到 keyboardWillShow */
    private var lastKeyboardHeight: Double = 0 /* Z106：最近一次 willShow 的键盘高度，随 probe 上报供网页判断悬浮键盘 */

    private func notifyHiddenOnce(probe: Bool = false) {
        guard !hideNotified else { return }
        hideNotified = true
        keyboardOpen = false
        if probe { onChange?(["visible": false, "keyboardHeight": lastKeyboardHeight, "probe": true]) } /* Z106：probe 只附带上次键盘高度（放 keyboardHeight，避免 height 语义冲突）供网页判悬浮键盘 */
        else { onChange?(["visible": false, "height": 0.0]) }
    }

    public init() {
        // Z84: 回前台补报当前键盘状态，防切后台错过 willHide/didHide 后 Tab 一直藏
        tokenBox.tokens.append(NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                /* Z105：条件改为看 keyboardOpen；Z106：回前台不立即补报——先等 450ms 宽限期。
                   iOS 恢复活跃还发生在通知中心/控制中心/切换器/系统弹窗关闭时，键盘可能根本没收到，
                   宽限期内若又来 willShow 就取消补报；期满仍以为开着才发 probe 补报，网页侧还会按
                   「输入框聚焦且键盘占屏」再判一次误报。去重仍由 hideNotified 保证。 */
                guard let self, self.keyboardOpen else { return }
                self.keyboardShownAfterBecomeActive = false
                self.becomeActiveTask?.cancel()
                self.becomeActiveTask = Task { @MainActor [weak self] in
                    try? await Task.sleep(nanoseconds: 450_000_000)
                    guard let self else { return }
                    if Task.isCancelled || !self.keyboardOpen || self.keyboardShownAfterBecomeActive { self.becomeActiveTask = nil; return }
                    self.becomeActiveTask = nil
                    self.hideFallbackTask?.cancel()
                    self.hideFallbackTask = nil
                    self.notifyHiddenOnce(probe: true)
                }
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
                self.becomeActiveTask?.cancel() /* Z106：宽限期内收到键盘显示通知，取消回前台补报 */
                self.becomeActiveTask = nil
                self.keyboardShownAfterBecomeActive = true
                self.hideNotified = false
                self.keyboardOpen = true
                self.lastKeyboardHeight = Double(frame?.height ?? 0)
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
