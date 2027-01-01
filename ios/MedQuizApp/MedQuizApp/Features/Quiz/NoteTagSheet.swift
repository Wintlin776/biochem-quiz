import MedQuizCore
import SwiftUI

struct NoteTagSheet: View {
    @Environment(\.dismiss) private var dismiss
    let question: Question
    let viewModel: QuizSessionViewModel

    @State private var noteText = ""
    @State private var customTag = ""

    private let quickTags = ["高频", "易错", "易混", "必背"]

    private var currentRecord: StudyRecord {
        viewModel.record(for: question.id)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("快捷标签") {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(quickTags, id: \.self) { tag in
                                let active = currentRecord.tags.contains(tag)
                                Button {
                                    viewModel.setTag(tag, active: !active, for: question)
                                } label: {
                                    Text(tag)
                                        .font(.subheadline.weight(active ? .semibold : .regular))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .background(active ? AppTheme.brandTint.opacity(0.18) : Color(.tertiarySystemGroupedBackground), in: Capsule())
                                        .foregroundStyle(active ? AppTheme.brandTint : .primary)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.vertical, 2)
                    }

                    HStack {
                        TextField("添加自定义标签（最多 24 字）", text: $customTag)
                        Button("添加") {
                            let clean = SyncMerge.normalizeTagName(customTag)
                            guard !clean.isEmpty else { return }
                            viewModel.setTag(clean, active: true, for: question)
                            customTag = ""
                        }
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
                                                .font(.caption2)
                                        }
                                        .font(.caption)
                                        .padding(.horizontal, 9)
                                        .padding(.vertical, 5)
                                        .background(Color(.tertiarySystemGroupedBackground), in: Capsule())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }

                Section("个人笔记") {
                    TextEditor(text: $noteText)
                        .frame(minHeight: 160)
                }
            }
            .navigationTitle("笔记与标签")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        viewModel.saveNote(noteText, for: question)
                        dismiss()
                    }
                }
            }
            .onAppear {
                noteText = currentRecord.note
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
    }
}
