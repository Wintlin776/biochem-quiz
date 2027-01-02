import MedQuizCore
import SwiftUI

struct VocabTabView: View {
    @Environment(AppModel.self) private var appModel
    @State private var searchText = ""

    var body: some View {
        NavigationStack {
            List {
                if let manifest = appModel.vocabManifest {
                    Section {
                        LabeledContent("总词条数") {
                            Text(manifest.entryCount.formatted())
                                .monospacedDigit()
                        }
                        if let tiers = manifest.countsByTier {
                            LabeledContent("核心 / 辨识 / 拓展") {
                                Text("\((tiers["core"] ?? 0).formatted()) / \((tiers["recog"] ?? 0).formatted()) / \((tiers["ext"] ?? 0).formatted())")
                                    .monospacedDigit()
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    Section("分科词表") {
                        ForEach(filteredSubjects(manifest), id: \.key) { key, title in
                            NavigationLink {
                                VocabSubjectListView(subjectKey: key, title: title)
                            } label: {
                                HStack {
                                    Text(title)
                                    Spacer()
                                    Text((manifest.countsBySubject[key] ?? 0).formatted())
                                        .foregroundStyle(.secondary)
                                        .monospacedDigit()
                                }
                            }
                        }
                    }
                } else {
                    ContentUnavailableView("暂无词库数据", systemImage: "character.book.closed")
                }
            }
            .searchable(text: $searchText, prompt: "筛选学科词表")
            .navigationTitle("医学词库")
        }
    }

    private func filteredSubjects(_ manifest: VocabManifest) -> [(key: String, value: String)] {
        let sorted = manifest.subjects.sorted { $0.value < $1.value }
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return sorted }
        return sorted.filter {
            $0.value.localizedCaseInsensitiveContains(query)
                || $0.key.localizedCaseInsensitiveContains(query)
        }
    }
}

private struct VocabSubjectListView: View {
    @Environment(AppModel.self) private var appModel
    @Environment(\.questionTypography) private var typography
    let subjectKey: String
    let title: String

    @State private var entries: [VocabEntry] = []
    @State private var query = ""

    private var filtered: [VocabEntry] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return entries }
        return entries.filter {
            $0.w.localizedCaseInsensitiveContains(trimmed)
                || ($0.zh ?? "").localizedCaseInsensitiveContains(trimmed)
                || ($0.remark ?? "").localizedCaseInsensitiveContains(trimmed)
        }
    }

    var body: some View {
        List(filtered) { entry in
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(entry.w)
                        .font(typography.font(size: 18, isBold: true, script: .english))
                    if let pos = entry.pos, !pos.isEmpty {
                        Text(pos)
                            .font(typography.font(size: 12.5, isItalic: true, script: .english))
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if let tier = entry.tier {
                        Text(tierLabel(tier))
                            .font(.caption2.weight(.medium))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color(.tertiarySystemGroupedBackground), in: Capsule())
                            .foregroundStyle(.secondary)
                    }
                }
                if let zh = entry.zh, !zh.isEmpty {
                    Text(zh)
                        .font(typography.font(size: 15, script: .chinese))
                        .foregroundStyle(.primary)
                }
                if let remark = entry.remark, !remark.isEmpty {
                    Text(remark)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
            .padding(.vertical, 3)
        }
        .searchable(text: $query, prompt: "搜索英文词条或中文释义")
        .navigationTitle(title)
        .task {
            entries = (try? appModel.repository.loadVocabEntries(subject: subjectKey)) ?? []
        }
    }

    private func tierLabel(_ tier: String) -> String {
        switch tier {
        case "core": "核心"
        case "recog": "辨识"
        case "ext": "拓展"
        default: tier
        }
    }
}
