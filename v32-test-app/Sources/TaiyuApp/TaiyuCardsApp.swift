#if os(iOS)
import SwiftUI
import TaiyuUI

public enum AppConfig {
    public static let appName = "Thai Cards Test"
    public static let bundleId = "com.xiaoman.taiyu.cards.test"
    public static let apiBase = "https://taiyu-cards-api-test.wangdelei1997.workers.dev"
    public static let isTestEnv = true
    public static let scenarioSegmentLimit = 35
}

@main
public struct TaiyuCardsApp: App {
    @StateObject private var store = AppStore(
        apiBase: AppConfig.apiBase,
        isTestEnv: AppConfig.isTestEnv,
        scenarioSegmentLimit: AppConfig.scenarioSegmentLimit
    )

    public init() {}

    public var body: some Scene {
        WindowGroup {
            RootTabView(store: store)
        }
    }
}

#endif
