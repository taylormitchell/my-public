// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "Panes",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "PanesCore"),
        .executableTarget(name: "Panes", dependencies: ["PanesCore"]),
        .testTarget(name: "PanesCoreTests", dependencies: ["PanesCore"]),
    ]
)
