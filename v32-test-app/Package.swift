// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TaiyuCardsTestApp",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "TaiyuUI", targets: ["TaiyuUI"]),
    ],
    targets: [
        .target(name: "TaiyuEngine"),
        .target(name: "TaiyuData", dependencies: ["TaiyuEngine"], resources: [.process("Resources")]),
        .target(name: "TaiyuAudio"),
        .target(name: "TaiyuNetworking"),
        .target(name: "TaiyuUI", dependencies: ["TaiyuEngine", "TaiyuData", "TaiyuAudio", "TaiyuNetworking"]),
        .target(name: "TaiyuApp", dependencies: ["TaiyuUI", "TaiyuData"]),
        .testTarget(name: "TaiyuEngineTests", dependencies: ["TaiyuEngine", "TaiyuData"]),
    ]
)
