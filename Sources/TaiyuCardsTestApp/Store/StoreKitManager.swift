import Foundation
import StoreKit

/// StoreKit 2 沙盒内购（月订阅 ¥5.99）。
/// 铁律：本地购买成功 ≠ 解锁。必须把 JWS 交测试后端 POST /api/pay/apple/verify
/// 服务端验签（x5c 链 + bundle/product + 退款拦截）通过后才回调 __taiyuProUnlocked。
/// 旧骨架购买成功直接解锁，已改掉。未登录（网页没传 auth token）时只把 JWS
/// 交回网页（__taiyuAppleTxJws），由网页登录后自行送验，不假装已解锁。
@MainActor
public final class StoreKitManager {
    public var onUnlocked: (() -> Void)?
    public var onJwsForWeb: ((_ jws: String) -> Void)?
    public var onStatus: ((_ payload: [String: Any]) -> Void)?

    /// 交易监听 Task 盒：deinit 是 nonisolated 的，不能直接碰 @MainActor 隔离
    /// 属性（Swift 6 报错）；task 只在 init 写入、盒子 deinit 时取消。
    private final class TaskBox {
        var task: Task<Void, Never>?
        deinit { task?.cancel() }
    }
    private let updatesBox = TaskBox()
    private var busy = false // buy/restore 并发闸，防网页连点弹两个购买框

    public init() {
        // 续订/退款/家庭共享等交易更新：只转发 JWS 给网页送验，不在本地判定权益。
        // 这里不 finish：网页侧没有「验签通过后通知原生 finish」的桥，finish 只能
        // 等 buy/restore 的服务端验签结果（见下）；未 finish 的交易每次启动会重投，
        // 网页送验须做幂等（卡点，见 README）。
        updatesBox.task = Task { [weak self] in
            for await update in Transaction.updates {
                if case .verified = update {
                    self?.onJwsForWeb?(update.jwsRepresentation)
                }
            }
        }
    }

    public func buy(authToken: String?) async {
        guard !busy else { onStatus?(["storekit": "busy"]); return }
        busy = true
        defer { busy = false }
        do {
            let products = try await Product.products(for: [TaiyuTestEnvConfig.productId])
            guard let product = products.first else {
                onStatus?(["storekit": "no_product"]); return
            }
            switch try await product.purchase() {
            case .success(let verification):
                let ok = await verifyOnServer(jws: verification.jwsRepresentation,
                                              authToken: authToken)
                // 服务端验签通过才 finish；未登录/验签失败不 finish，
                // 交易会经 Transaction.updates 重投，给网页留重试送验的机会。
                if ok, case .verified(let tx) = verification {
                    await tx.finish()
                }
            case .userCancelled:
                onStatus?(["storekit": "cancelled"])
            case .pending:
                onStatus?(["storekit": "pending"]) // 家长审批等，不解锁
            @unknown default:
                onStatus?(["storekit": "unknown"])
            }
        } catch {
            onStatus?(["storekit": "error", "message": error.localizedDescription])
        }
    }

    /// 恢复购买：AppStore.sync 后收集当前权益的 JWS，交后端 /api/pay/apple/restore 核验绑定。
    public func restore(authToken: String?) async {
        guard !busy else { onStatus?(["storekit": "busy"]); return }
        busy = true
        defer { busy = false }
        do {
            try await AppStore.sync()
            var jwsList: [String] = []
            var transactions: [Transaction] = []
            for await entitlement in Transaction.currentEntitlements {
                if case .verified(let tx) = entitlement,
                   tx.productID == TaiyuTestEnvConfig.productId,
                   tx.revocationDate == nil {
                    jwsList.append(entitlement.jwsRepresentation)
                    transactions.append(tx)
                }
            }
            guard !jwsList.isEmpty else { onStatus?(["storekit": "restore_empty"]); return }
            guard let authToken, !authToken.isEmpty else {
                jwsList.forEach { onJwsForWeb?($0) }
                onStatus?(["storekit": "restore_needs_login"]); return
            }
            let ok = await post(path: "/api/pay/apple/restore", token: authToken,
                                body: ["signed_transactions": Array(jwsList.prefix(10))])
            onStatus?(["storekit": ok ? "restored" : "restore_failed"])
            if ok {
                onUnlocked?()
                for tx in transactions { await tx.finish() }
            }
        } catch {
            onStatus?(["storekit": "error", "message": error.localizedDescription])
        }
    }

    /// 返回服务端是否验签通过（调用方据此决定 finish 与否）。
    private func verifyOnServer(jws: String, authToken: String?) async -> Bool {
        guard let authToken, !authToken.isEmpty else {
            onJwsForWeb?(jws)
            onStatus?(["storekit": "purchased_needs_login"])
            return false
        }
        let ok = await post(path: "/api/pay/apple/verify", token: authToken,
                            body: ["signed_transaction_info": jws])
        if ok {
            onUnlocked?()
            onStatus?(["storekit": "verified"])
        } else {
            onJwsForWeb?(jws) // 留给网页重试送验
            onStatus?(["storekit": "verify_failed"])
        }
        return ok
    }

    private func post(path: String, token: String, body: [String: Any]) async -> Bool {
        guard let url = URL(string: TaiyuTestEnvConfig.apiBase + path) else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, response) = try? await URLSession.shared.data(for: req),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return false }
        // is_pro 为准；verify 接口另认 ok:true（restore 只认 is_pro，避免空恢复误解锁）。
        return (obj["is_pro"] as? Bool) == true
            || ((obj["ok"] as? Bool) == true && path.hasSuffix("verify"))
    }
}
