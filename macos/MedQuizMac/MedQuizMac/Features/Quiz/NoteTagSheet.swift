import MedQuizCore
import SwiftUI

struct NoteTagSheet: View {
    let question: Question
    let viewModel: QuizSessionViewModel

    @State private var noteText = ""
    @State private var customTag = ""
    @State private var savedHint = ""

    private let quickTags = ["高频", "易错", "易混", "必背"]

    private var currentRecord: StudyRecord {
        viewModel.record(for: question.id)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                Text("快捷标签")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)

                HStack(spacing: 6) {
                    ForEach(quickTags, id: \.self) { tag in
                        let active = currentRecord.tags.contains(tag)
                        ClinicalChip(title: tag, active: active) {
                            viewModel.setTag(tag, active: !active, for: question)
                        }
                    }
                }

                HStack(spacing: 6) {
                    TextField("自定义标签（最多 24 字）", text: $customTag)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12.5))
                        .padding(.horizontal, 9)
                        .padding(.vertical, 6)
                        .background(ClinicalTheme.paperColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.8), lineWidth: 0.5))
                        .onSubmit(addCustomTag)

                    Button("添加", action: addCustomTag)
                        .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
                        .disabled(SyncMerge.normalizeTagName(customTag).isEmpty)
                }

                if !currentRecord.tags.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(currentRecord.tags, id: \.self) { tag in
                                Button {
                                    viewModel.setTag(tag, active: false, for: question)
                                } label: {
                                    HStack(spacing: 4) {
                                        Text(tag)
                                        Image(systemName: "xmark")
                                            .font(.system(size: 9, weight: .bold))
                                    }
                                    .font(.system(size: 11.5, weight: .medium))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .foregroundStyle(ClinicalTheme.accentColor)
                                    .background(ClinicalTheme.accentSoftColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("个人笔记")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    Spacer()
                    if !savedHint.isEmpty {
                        Text(savedHint)
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    }
                }

                TextEditor(text: $noteText)
                    .font(.system(size: 13))
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(ClinicalTheme.paperColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.8), lineWidth: 0.5))
            }
        }
        .padding(14)
        .background(ClinicalTheme.railColor)
        .task(id: noteText) {
            guard noteText != currentRecord.note else { return }
            savedHint = "编辑中…"
            try? await Task.sleep(for: .milliseconds(350))
            if !Task.isCancelled {
                viewModel.saveNote(noteText, for: question)
                savedHint = "已自动保存 · " + Date().formatted(date: .omitted, time: .shortened)
            }
        }
        .onDisappear {
            if noteText != currentRecord.note {
                viewModel.saveNote(noteText, for: question)
            }
        }
        .onAppear {
            noteText = currentRecord.note
            savedHint = currentRecord.note.isEmpty ? "" : "自动保存已开启"
        }
    }

    private func addCustomTag() {
        let clean = SyncMerge.normalizeTagName(customTag)
        guard !clean.isEmpty else { return }
        viewModel.setTag(clean, active: true, for: question)
        customTag = ""
    }
}
