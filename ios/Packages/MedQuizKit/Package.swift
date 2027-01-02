// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MedQuizKit",
    defaultLocalization: "zh-Hans",
    platforms: [
        .iOS("27.0"),
        .macOS("15.0"),
    ],
    products: [
        .library(
            name: "MedQuizCore",
            targets: ["MedQuizCore"]
        ),
        .library(
            name: "MedQuizMath",
            targets: ["MedQuizMath"]
        ),
    ],
    dependencies: [
        .package(url: "https://github.com/mgriebling/SwiftMath.git", from: "1.8.1"),
    ],
    targets: [
        .target(
            name: "MedQuizCore",
            dependencies: []
        ),
        .target(
            name: "MedQuizMath",
            dependencies: [
                "MedQuizCore",
                .product(name: "SwiftMath", package: "SwiftMath"),
            ]
        ),
        .testTarget(
            name: "MedQuizCoreTests",
            dependencies: ["MedQuizCore"],
            resources: [
                .copy("Fixtures"),
            ]
        ),
        .testTarget(
            name: "MedQuizMathTests",
            dependencies: ["MedQuizMath", "MedQuizCore"]
        ),
    ]
)
