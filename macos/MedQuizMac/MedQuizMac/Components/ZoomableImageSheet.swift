import SwiftUI

struct ZoomableImageItem: Identifiable {
    let id = UUID()
    let url: URL
    let title: String
}

struct ZoomableImageSheet: View {
    @Environment(\.dismiss) private var dismiss
    let imageURL: URL
    let title: String

    @State private var scale: CGFloat = 1.0
    @State private var lastScale: CGFloat = 1.0
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold, design: .monospaced))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                Spacer()

                HStack(spacing: 4) {
                    Button { adjustScale(to: max(0.5, scale - 0.25)) } label: {
                        Image(systemName: "minus")
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                    .help("缩小")

                    Text("\(Int((scale * 100).rounded()))%")
                        .font(.system(size: 12, weight: .medium).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        .frame(width: 44)

                    Button { adjustScale(to: min(4.0, scale + 0.25)) } label: {
                        Image(systemName: "plus")
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                    .help("放大")

                    Button("适应窗口") {
                        adjustScale(to: 1.0)
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                }

                Button("关闭") { dismiss() }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(ClinicalTheme.canvasColor)

            ClinicalHairline()

            GeometryReader { geo in
                ZStack {
                    Color(nsColor: .hex(0x0E1214))
                    if let img = QuizImage(contentsOfFile: imageURL.path) {
                        Image(quizImage: img)
                            .resizable()
                            .scaledToFit()
                            .frame(width: max(0, geo.size.width - 24), height: max(0, geo.size.height - 24))
                            .scaleEffect(scale)
                            .offset(offset)
                            .gesture(
                                MagnifyGesture()
                                    .onChanged { value in
                                        scale = max(0.5, min(lastScale * value.magnification, 4.0))
                                    }
                                    .onEnded { _ in
                                        lastScale = scale
                                        if scale <= 1.01 { resetPosition() }
                                    }
                            )
                            .simultaneousGesture(
                                DragGesture()
                                    .onChanged { value in
                                        guard scale > 1.01 else { return }
                                        offset = CGSize(
                                            width: lastOffset.width + value.translation.width,
                                            height: lastOffset.height + value.translation.height
                                        )
                                    }
                                    .onEnded { _ in lastOffset = offset }
                            )
                            .onTapGesture(count: 2) {
                                withAnimation(.easeOut(duration: 0.16)) {
                                    if scale > 1.01 {
                                        adjustScale(to: 1.0)
                                    } else {
                                        scale = 2.2
                                        lastScale = 2.2
                                    }
                                }
                            }
                    } else {
                        Text("无法读取配图")
                            .font(.system(size: 13))
                            .foregroundStyle(.secondary)
                    }
                }
                .clipped()
            }
        }
        .frame(minWidth: 720, idealWidth: 920, minHeight: 540, idealHeight: 680)
    }

    private func adjustScale(to next: CGFloat) {
        withAnimation(.easeOut(duration: 0.14)) {
            scale = next
            lastScale = next
            if next <= 1.01 {
                offset = .zero
                lastOffset = .zero
            }
        }
    }

    private func resetPosition() {
        withAnimation(.easeOut(duration: 0.14)) {
            scale = 1.0
            lastScale = 1.0
            offset = .zero
            lastOffset = .zero
        }
    }
}
