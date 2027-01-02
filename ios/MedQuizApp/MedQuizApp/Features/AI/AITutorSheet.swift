import MedQuizCore
import PhotosUI
import SwiftUI

struct AITutorSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var appModel

    let course: CourseIndexEntry
    let question: Question
    let chapterTitle: String?
    let record: StudyRecord
    let isAnswerRevealed: Bool

    @State private var viewModel: AITutorViewModel?
    @State private var selectedPhotoItems: [PhotosPickerItem] = []
    @State private var sheetDetent: PresentationDetent = .large

    private var tint: Color { AppTheme.style(for: course.id).tint }

    var body: some View {
        NavigationStack {
            Group {
                if let vm = viewModel {
                    tutorBody(vm)
                } else {
                    ProgressView()
                }
            }
            .background(Color(.systemBackground))
            .navigationTitle("AI 助教")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") {
                        viewModel?.stop()
                        dismiss()
                    }
                }
                if let vm = viewModel {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        Menu {
                            ForEach(AIModelOption.allCases) { option in
                                Button {
                                    vm.selectModel(option)
                                } label: {
                                    if vm.selectedModel == option {
                                        Label(option.displayName, systemImage: "checkmark")
                                    } else {
                                        Text(option.displayName)
                                    }
                                }
                            }
                        } label: {
                            Text(vm.selectedModel.shortLabel)
                                .font(.caption.weight(.semibold))
                        }

                        if !vm.messages.isEmpty {
                            Button {
                                vm.clearConversation()
                            } label: {
                                Image(systemName: "trash")
                            }
                            .accessibilityLabel("清空对话")
                        }
                    }
                }
            }
        }
        .presentationDetents([.fraction(0.72), .large], selection: $sheetDetent)
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
        .onAppear {
            if viewModel == nil {
                viewModel = AITutorViewModel(
                    course: course,
                    question: question,
                    chapterTitle: chapterTitle,
                    record: record,
                    isAnswerRevealed: isAnswerRevealed,
                    appModel: appModel
                )
            }
        }
        .onDisappear {
            viewModel?.stop()
        }
        .onChange(of: selectedPhotoItems) { _, newItems in
            guard let vm = viewModel, !newItems.isEmpty else { return }
            Task {
                for item in newItems.prefix(2) {
                    if let data = try? await item.loadTransferable(type: Data.self) {
                        vm.addAttachment(data: data)
                    }
                }
                selectedPhotoItems.removeAll()
            }
        }
    }

    @ViewBuilder
    private func tutorBody(_ vm: AITutorViewModel) -> some View {
        @Bindable var bindableVM = vm

        VStack(spacing: 0) {
            modeStatusBar(vm)

            Divider()

            if !appModel.isSignedIn {
                signInRequiredView
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if vm.messages.isEmpty {
                                emptyStateView(vm)
                            } else {
                                ForEach(vm.messages) { msg in
                                    messageRow(msg)
                                        .id(msg.id)
                                }
                            }

                            if vm.isTruncated && !vm.isStreaming {
                                Button {
                                    vm.continueTruncated()
                                } label: {
                                    Label("回答未完，继续生成", systemImage: "arrow.down.circle")
                                        .font(.subheadline.weight(.semibold))
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 8)
                                }
                                .buttonStyle(.borderedProminent)
                                .buttonBorderShape(.capsule)
                                .tint(tint)
                            }

                            if let err = vm.errorMessage {
                                Text(err)
                                    .font(.footnote)
                                    .foregroundStyle(AppTheme.wrongColor)
                                    .padding(.vertical, 4)
                            }

                            Color.clear
                                .frame(height: 1)
                                .id("bottom_anchor")
                        }
                        .padding(16)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .contentMargins(.bottom, 12, for: .scrollContent)
                    .onChange(of: vm.messages.last?.text) { _, _ in
                        withAnimation(.easeOut(duration: 0.12)) {
                            proxy.scrollTo("bottom_anchor", anchor: .bottom)
                        }
                    }
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        composerArea(vm, bindableVM: $bindableVM)
                    }
                }
            }
        }
    }

    private func modeStatusBar(_ vm: AITutorViewModel) -> some View {
        HStack(spacing: 8) {
            Image(systemName: vm.spoilerFree ? "eye.slash" : "sparkles")
                .font(.caption.weight(.semibold))
                .foregroundStyle(vm.spoilerFree ? AppTheme.fuzzyColor : tint)
            Text(vm.spoilerFree ? "防剧透模式 · 不会直接揭晓答案" : "深度解析模式 · 结合答案与机制讲解")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private var signInRequiredView: some View {
        VStack(spacing: 14) {
            Image(systemName: "key.fill")
                .font(.largeTitle)
                .foregroundStyle(tint)
            Text("请先绑定统一同步口令")
                .font(.headline)
            Text("AI 助教复用与网页端一致的口令权限，绑定后即可结合当前题目、公式与配图流式讲解。")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)
            Button("前往设置绑定口令") {
                dismiss()
                appModel.selectedTab = .settings
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .tint(tint)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func emptyStateView(_ vm: AITutorViewModel) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("可以这样问我")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)

            ForEach(vm.quickPrompts, id: \.self) { prompt in
                Button {
                    vm.send(prompt: prompt)
                } label: {
                    HStack {
                        Text(prompt)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                        Spacer()
                        Image(systemName: "arrow.up.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(tint)
                    }
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                Divider()
            }
        }
        .padding(.top, 8)
    }

    @ViewBuilder
    private func messageRow(_ msg: AIChatMessage) -> some View {
        if msg.role == .user {
            HStack {
                Spacer(minLength: 40)
                VStack(alignment: .trailing, spacing: 4) {
                    Text(msg.text)
                        .font(.subheadline)
                        .foregroundStyle(.white)
                        .textSelection(.enabled)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(tint, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    if msg.attachmentCount > 0 {
                        Text("已附带 \(msg.attachmentCount) 张图片")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Text("AI 助教")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(tint)
                    if let label = msg.modelLabel {
                        Text(label)
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                    }
                    if msg.isStreaming {
                        ProgressView()
                            .scaleEffect(0.7)
                    }
                }
                if msg.text.isEmpty && msg.isStreaming {
                    Text("正在思考…")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else {
                    MarkdownMathView(msg.text, fontSize: 15)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
        }
    }

    private func composerArea(_ vm: AITutorViewModel, bindableVM: Bindable<AITutorViewModel>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !vm.pendingAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(vm.pendingAttachments) { item in
                            ZStack(alignment: .topTrailing) {
                                Image(uiImage: item.thumbnail)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 56, height: 56)
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                Button {
                                    vm.removeAttachment(id: item.id)
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.caption)
                                        .foregroundStyle(.white, .black.opacity(0.65))
                                }
                                .offset(x: 4, y: -4)
                            }
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 6)
                }
            }

            GlassEffectContainer(spacing: 10) {
                HStack(alignment: .bottom, spacing: 10) {
                    let attachmentCount = vm.pendingAttachments.count
                    PhotosPicker(
                        selection: $selectedPhotoItems,
                        maxSelectionCount: max(0, 2 - attachmentCount),
                        matching: .images
                    ) {
                        Image(systemName: "plus")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(attachmentCount >= 2 ? Color.secondary.opacity(0.45) : .primary)
                            .frame(width: 40, height: 40)
                    }
                    .disabled(attachmentCount >= 2 || vm.isStreaming)
                    .glassEffect(.regular.interactive(), in: Circle())
                    .accessibilityLabel("添加图片")

                    HStack(alignment: .bottom, spacing: 6) {
                        TextField("向 AI 助教提问…", text: bindableVM.draftPrompt, axis: .vertical)
                            .font(.body)
                            .lineLimit(1...5)
                            .padding(.leading, 14)
                            .padding(.vertical, 9)

                        if vm.isStreaming {
                            Button {
                                vm.stop()
                            } label: {
                                Image(systemName: "stop.fill")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(.white)
                                    .frame(width: 30, height: 30)
                                    .background(AppTheme.wrongColor, in: Circle())
                            }
                            .padding(.trailing, 5)
                            .padding(.bottom, 5)
                            .accessibilityLabel("停止生成")
                        } else {
                            let canSend = !vm.draftPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            Button {
                                vm.sendDraft()
                            } label: {
                                Image(systemName: "arrow.up")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(.white)
                                    .frame(width: 30, height: 30)
                                    .background(canSend ? tint : Color.secondary.opacity(0.32), in: Circle())
                            }
                            .disabled(!canSend)
                            .padding(.trailing, 5)
                            .padding(.bottom, 5)
                            .accessibilityLabel("发送提问")
                        }
                    }
                    .frame(minHeight: 40)
                    .glassEffect(.regular.interactive(), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 6)
            .padding(.bottom, 8)
        }
    }
}
