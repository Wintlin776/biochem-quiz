import MedQuizCore
import PhotosUI
import SwiftUI

struct AITutorSheet: View {
    @Environment(AppModel.self) private var appModel

    let course: CourseIndexEntry
    let question: Question
    let chapterTitle: String?
    let record: StudyRecord
    let isAnswerRevealed: Bool

    @State private var viewModel: AITutorViewModel?
    @State private var importingImage = false
    @State private var pickingPhoto = false
    @State private var selectedPhotoItems: [PhotosPickerItem] = []
    @FocusState private var composerFocused: Bool

    var body: some View {
        Group {
            if let vm = viewModel {
                tutorBody(vm)
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(ClinicalTheme.railColor)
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
            if appModel.isSignedIn {
                // Compact model & mode control bar (hidden when signed out)
                HStack(spacing: 8) {
                    HStack(spacing: 5) {
                        Image(systemName: vm.spoilerFree ? "eye.slash" : "sparkles")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(vm.spoilerFree ? ClinicalTheme.fuzzyColor : ClinicalTheme.accentColor)
                        Text(vm.spoilerFree ? "防剧透" : "深度解析")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    }

                    Spacer()

                    FlatDropdownMenuButton(
                        title: vm.selectedModel.shortLabel,
                        items: AIModelOption.allCases.map { option in
                            (title: option.displayName, selected: vm.selectedModel == option, action: { vm.selectModel(option) })
                        },
                        railStyle: true,
                        fontSize: 11.5
                    )
                    .fixedSize()

                    if !vm.messages.isEmpty {
                        Button {
                            vm.clearConversation()
                        } label: {
                            Image(systemName: "trash")
                                .font(.system(size: 11.5))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain)
                        .help("清空对话")
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)

                ClinicalHairline()
            }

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
                                }
                                .buttonStyle(ClinicalButtonStyle(variant: .primary, compact: true))
                            }

                            if let err = vm.errorMessage {
                                Text(err)
                                    .font(.system(size: 12))
                                    .foregroundStyle(ClinicalTheme.wrongColor)
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(ClinicalTheme.wrongColor.opacity(0.08), in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                            }

                            Color.clear.frame(height: 1).id("bottom_anchor")
                        }
                        .padding(14)
                    }
                    .onChange(of: vm.messages.last?.text) { _, _ in
                        withAnimation(.easeOut(duration: 0.12)) {
                            proxy.scrollTo("bottom_anchor", anchor: .bottom)
                        }
                    }
                }

                ClinicalHairline()
                composerArea(vm, bindableVM: $bindableVM)
            }
        }
    }

    private var signInRequiredView: some View {
        VStack(spacing: 14) {
            Image(systemName: "key")
                .font(.system(size: 26, weight: .light))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
            Text("需要同步口令")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
            Button("绑定口令") {
                appModel.onRequestSettings?()
            }
            .buttonStyle(ClinicalButtonStyle(variant: .primary))
            .help("AI 助教复用与网页端一致的口令权限，绑定后即可结合当前题目与公式流式讲解。")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func emptyStateView(_ vm: AITutorViewModel) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(vm.quickPrompts, id: \.self) { prompt in
                TutorQuickPromptRow(prompt: prompt) {
                    vm.send(prompt: prompt)
                }
            }
        }
    }

    @ViewBuilder
    private func messageRow(_ msg: AIChatMessage) -> some View {
        if msg.role == .user {
            HStack {
                Spacer(minLength: 36)
                VStack(alignment: .trailing, spacing: 4) {
                    Text(msg.text)
                        .font(.system(size: 13))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        .textSelection(.enabled)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(ClinicalTheme.activePillColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    if msg.attachmentCount > 0 {
                        HStack(spacing: 3) {
                            Image(systemName: "paperclip")
                            Text("\(msg.attachmentCount)")
                        }
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    }
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(ClinicalTheme.accentColor)
                        .accessibilityLabel("AI 助教")
                    if let label = msg.modelLabel {
                        Text(label)
                            .font(.system(size: 11))
                            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    }
                    if msg.isStreaming {
                        ProgressView()
                            .controlSize(.mini)
                    }
                }
                if msg.text.isEmpty && msg.isStreaming {
                    Text("正在思考…")
                        .font(.system(size: 13))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                } else {
                    MarkdownMathView(msg.text, fontSize: 13.5)
                }
            }
            .padding(.vertical, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func composerArea(_ vm: AITutorViewModel, bindableVM: Bindable<AITutorViewModel>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !vm.pendingAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(vm.pendingAttachments) { item in
                            ZStack(alignment: .topTrailing) {
                                Image(quizImage: item.thumbnail)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 52, height: 52)
                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(ClinicalTheme.hairlineColor, lineWidth: 0.75))
                                Button {
                                    vm.removeAttachment(id: item.id)
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.system(size: 13))
                                        .foregroundStyle(.white, Color.black.opacity(0.7))
                                }
                                .buttonStyle(.plain)
                                .offset(x: 4, y: -4)
                            }
                        }
                    }
                }
            }

            let attachmentCount = vm.pendingAttachments.count
            let canSend = !vm.draftPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty

            HStack(alignment: .bottom, spacing: 6) {
                Menu {
                    Button("照片图库", systemImage: "photo.on.rectangle") { pickingPhoto = true }
                    Button("选择文件…", systemImage: "folder") { importingImage = true }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        .frame(width: 28, height: 28)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .disabled(attachmentCount >= 2 || vm.isStreaming)
                .help("添加图片")
                .photosPicker(isPresented: $pickingPhoto, selection: $selectedPhotoItems,
                              maxSelectionCount: max(1, 2 - attachmentCount), matching: .images)
                .fileImporter(isPresented: $importingImage, allowedContentTypes: [.image]) { result in
                    guard let url = try? result.get(), url.startAccessingSecurityScopedResource() else { return }
                    defer { url.stopAccessingSecurityScopedResource() }
                    if let data = try? Data(contentsOf: url, options: .mappedIfSafe) {
                        vm.addAttachment(data: data)
                    }
                }

                TextField("提问…", text: bindableVM.draftPrompt, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .lineLimit(1...5)
                    .focused($composerFocused)
                    .padding(.vertical, 5)
                    .onKeyPress(.return, phases: .down) { press in
                        if press.modifiers.contains(.command) {
                            vm.sendDraft()
                            return .handled
                        }
                        return .ignored
                    }

                if vm.isStreaming {
                    Button {
                        vm.stop()
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 9.5, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 26, height: 26)
                            .background(ClinicalTheme.wrongColor, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("停止生成")
                } else {
                    Button {
                        vm.sendDraft()
                    } label: {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(canSend ? ClinicalTheme.onPrimaryBtnColor : ClinicalTheme.inkTertiaryColor)
                            .frame(width: 26, height: 26)
                            .background(canSend ? ClinicalTheme.primaryBtnColor : ClinicalTheme.subtleColor, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!canSend)
                    .help("发送提问 (⌘↵)")
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(ClinicalTheme.paperColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(composerFocused ? ClinicalTheme.strongBorderColor : ClinicalTheme.hairlineColor, lineWidth: composerFocused ? 1.0 : 0.75)
            )
        }
        .padding(10)
    }
}

private struct TutorQuickPromptRow: View {
    let prompt: String
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            HStack {
                Text(prompt)
                    .font(.system(size: 12.5))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                Spacer()
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(isHovering ? ClinicalTheme.accentColor : ClinicalTheme.inkTertiaryColor)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(isHovering ? ClinicalTheme.activePillColor : .clear, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
    }
}
