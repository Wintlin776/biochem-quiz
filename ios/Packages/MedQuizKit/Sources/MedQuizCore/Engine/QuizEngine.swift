import Foundation

public enum QuestionKind: String, Sendable, Equatable {
    case singleChoice
    case multiChoice
    case subjective
}

public enum QuestionLanguageMode: String, CaseIterable, Codable, Sendable, Identifiable {
    case zh
    case en
    case bilingual

    public var id: String { rawValue }

    public var shortLabel: String {
        switch self {
        case .zh: "中"
        case .en: "英"
        case .bilingual: "双"
        }
    }

    public var displayName: String {
        switch self {
        case .zh: "中文"
        case .en: "English"
        case .bilingual: "双语对照"
        }
    }
}

public enum QuizEngine {
    public static func kind(for question: Question) -> QuestionKind {
        if question.type == "mcq" {
            if question.subType == "X" {
                return .multiChoice
            }
            return .singleChoice
        }
        return .subjective
    }

    public static func normalizeMultiAnswer(_ raw: String) -> String {
        let letters = raw
            .uppercased()
            .unicodeScalars
            .filter { $0.value >= 65 && $0.value <= 90 }
            .map(String.init)
        return Set(letters).sorted().joined()
    }

    public static func gradeSingleChoice(question: Question, selectedKey: String) -> Bool {
        let expected = (question.answer ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let actual = selectedKey.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return !expected.isEmpty && expected == actual
    }

    public static func gradeMultiChoice(question: Question, selectedKeys: Set<String>) -> Bool {
        let expected = normalizeMultiAnswer(question.answer ?? "")
        let actual = normalizeMultiAnswer(selectedKeys.joined())
        return !expected.isEmpty && expected == actual
    }

    public static func isMastered(_ record: StudyRecord) -> Bool {
        record.status == "correct" || record.status == "mastered"
    }

    public static func isBad(_ record: StudyRecord) -> Bool {
        record.status == "wrong" || record.status == "unmastered"
    }

    public static func isFuzzy(_ record: StudyRecord) -> Bool {
        record.status == "fuzzy"
    }

    public static func isDone(_ record: StudyRecord) -> Bool {
        record.status != "unseen"
    }

    public static func isDueForReview(_ record: StudyRecord, nowMs: Double) -> Bool {
        guard record.status != "unseen" else { return false }
        return record.nextReviewAt > 0 && record.nextReviewAt <= nowMs
    }

    public static func isActiveWrong(_ record: StudyRecord) -> Bool {
        (isBad(record) || isFuzzy(record)) && !record.wrongResolved
    }

    public static func applyObjectiveAnswer(
        record: inout StudyRecord,
        choice: String,
        isCorrect: Bool,
        preset: SRSPreset = .standard,
        examDate: String? = nil,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0,
        timeZone: TimeZone = .current
    ) {
        record.attempts += 1
        if !isCorrect {
            record.wrongCount += 1
        }
        record.userChoice = .string(choice)
        record.status = isCorrect ? "mastered" : "wrong"
        record.updatedAt = nowMs
        SRSScheduler.scheduleNextReview(
            record: &record,
            outcome: isCorrect ? .mastered : .wrong,
            preset: preset,
            examDate: examDate,
            nowMs: nowMs,
            timeZone: timeZone
        )
        if isCorrect {
            record.wrongResolved = true
        }
    }

    public static func applySubjectiveOutcome(
        record: inout StudyRecord,
        outcome: SRSOutcome,
        preset: SRSPreset = .standard,
        examDate: String? = nil,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0,
        timeZone: TimeZone = .current
    ) {
        record.attempts += 1
        if outcome == .unmastered || outcome == .wrong {
            record.wrongCount += 1
        }
        record.status = outcome.rawValue
        record.updatedAt = nowMs
        SRSScheduler.scheduleNextReview(
            record: &record,
            outcome: outcome,
            preset: preset,
            examDate: examDate,
            nowMs: nowMs,
            timeZone: timeZone
        )
        if outcome == .mastered {
            record.wrongResolved = true
        }
    }

    public static func setTag(
        record: inout StudyRecord,
        tag rawTag: String,
        active: Bool,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) {
        let tag = SyncMerge.normalizeTagName(rawTag)
        guard !tag.isEmpty else { return }
        record.tagMeta[tag] = TagMetaEntry(active: active, ts: nowMs)

        var activeEntries = record.tagMeta.filter { $0.value.active }
        if activeEntries.count > SyncMerge.maxTagsPerQuestion {
            let sorted = activeEntries.sorted { lhs, rhs in
                if lhs.value.ts != rhs.value.ts {
                    return lhs.value.ts > rhs.value.ts
                }
                return lhs.key < rhs.key
            }
            let keep = Set(sorted.prefix(SyncMerge.maxTagsPerQuestion).map(\.key))
            for (k, v) in activeEntries where !keep.contains(k) {
                record.tagMeta[k] = TagMetaEntry(active: false, ts: v.ts)
            }
            activeEntries = record.tagMeta.filter { $0.value.active }
        }
        record.tags = activeEntries.keys.sorted()
        record.updatedAt = nowMs
    }

    public static func setNote(
        record: inout StudyRecord,
        note: String,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) {
        record.note = note
        record.updatedAt = nowMs
    }

    public static func toggleBookmark(
        record: inout StudyRecord,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) {
        record.bookmarked.toggle()
        record.updatedAt = nowMs
    }

    public static func toggleOutOfScope(
        record: inout StudyRecord,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) {
        record.outOfScope.toggle()
        record.updatedAt = nowMs
    }

    public static func resetQuestion(
        record: inout StudyRecord,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) {
        record.status = "unseen"
        record.userChoice = nil
        record.correctStreak = 0
        record.intervalDays = 0
        record.nextReviewAt = 0
        record.wrongResolved = false
        record.examCompressed = false
        record.updatedAt = nowMs
    }

    public static func formatRelativeReview(
        record: StudyRecord,
        examDate: String? = nil,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0,
        timeZone: TimeZone = .current
    ) -> String {
        guard record.nextReviewAt > 0 else { return "" }
        let diff = record.nextReviewAt - nowMs
        if diff <= 0 {
            return "已纳入今日待复习队列（建议立即巩固）"
        }
        let days = Int(ceil(diff / SRSScheduler.dayMs))
        let untilExam = SRSScheduler.daysUntilExam(examDate: examDate, nowMs: nowMs, timeZone: timeZone)
        if record.examCompressed == true, let untilExam, untilExam >= 1 {
            return "已按考期压缩：\(days) 天后复习（考前完成）"
        }
        if let untilExam, untilExam >= 1, days <= untilExam {
            return "约 \(days) 天后复习（考前完成 · 连续掌握 \(record.correctStreak) 次）"
        }
        return "约 \(days) 天后复习（连续掌握 \(record.correctStreak) 次）"
    }
}
