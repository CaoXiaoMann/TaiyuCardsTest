// swift-tools-version: 5.9
import PackageDescription

// 注意：源码含 @main 入口，SPM 的 library product 只作源码组织/静态检查用，
// 不要把这个 library 链接进另一个 App target（会重复入口）；真 App 走 Xcode/project.yml。
let package = Package(
    name: "TaiyuCardsTestApp",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "TaiyuCardsTestApp", targets: ["TaiyuCardsTestApp"]),
    ],
    targets: [
        .target(
            name: "TaiyuCardsTestApp",
            path: "Sources/TaiyuCardsTestApp"
        ),
    ]
)
