import Foundation

public enum QuestionStatusFilter: String, CaseIterable, Codable, Sendable, Identifiable {
    case all
    case unseen
    case wrong
    case fuzzy
    case mastered
    case due
    case bookmarked

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .all: "全部"
        case .unseen: "未做"
        case .wrong: "错题"
        case .fuzzy: "模糊"
        case .mastered: "已掌握"
        case .due: "待复习"
        case .bookmarked: "收藏"
        }
    }
}

public struct CourseFilterMemory: Codable, Sendable, Equatable {
    public var statusFilter: QuestionStatusFilter
    public var typeFilter: String
    public var shuffleOrder: Bool

    public init(
        statusFilter: QuestionStatusFilter = .all,
        typeFilter: String = "mcq",
        shuffleOrder: Bool = false
    ) {
        self.statusFilter = statusFilter
        self.typeFilter = typeFilter
        self.shuffleOrder = shuffleOrder
    }
}

public struct QuestionFilterCriteria: Sendable, Equatable {
    public var chapter: Int?
    public var typeFilter: String?
    public var statusFilter: QuestionStatusFilter
    public var tagFilter: String?
    public var hideOutOfScope: Bool
    public var onlyOutOfScope: Bool

    public init(
        chapter: Int? = nil,
        typeFilter: String? = nil,
        statusFilter: QuestionStatusFilter = .all,
        tagFilter: String? = nil,
        hideOutOfScope: Bool = true,
        onlyOutOfScope: Bool = false
    ) {
        self.chapter = chapter
        self.typeFilter = typeFilter
        self.statusFilter = statusFilter
        self.tagFilter = tagFilter
        self.hideOutOfScope = hideOutOfScope
        self.onlyOutOfScope = onlyOutOfScope
    }
}

public struct CourseProgressStats: Sendable, Equatable {
    public let total: Int
    public let done: Int
    public let mastered: Int
    public let wrong: Int
    public let fuzzy: Int
    public let due: Int
    public let bookmarked: Int
    public let outOfScope: Int

    public init(
        total: Int = 0,
        done: Int = 0,
        mastered: Int = 0,
        wrong: Int = 0,
        fuzzy: Int = 0,
        due: Int = 0,
        bookmarked: Int = 0,
        outOfScope: Int = 0
    ) {
        self.total = total
        self.done = done
        self.mastered = mastered
        self.wrong = wrong
        self.fuzzy = fuzzy
        self.due = due
        self.bookmarked = bookmarked
        self.outOfScope = outOfScope
    }

    public var completionFraction: Double {
        guard total > 0 else { return 0 }
        return Double(done) / Double(total)
    }

    public var masteryFraction: Double {
        guard total > 0 else { return 0 }
        return Double(mastered) / Double(total)
    }
}

public enum QuestionFilterEngine {
    public static func matchesType(question: Question, typeFilter: String) -> Bool {
        if typeFilter.isEmpty || typeFilter == "all" { return true }
        if typeFilter == "mcq" { return question.type == "mcq" }
        return question.type == typeFilter || question.subType == typeFilter
    }

    public static func filter(
        questions: [Question],
        records: [String: StudyRecord],
        criteria: QuestionFilterCriteria,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) -> [Question] {
        let defaultRec = StudyRecord()
        return questions.filter { q in
            if let ch = criteria.chapter, q.chapter != ch {
                return false
            }
            if let tf = criteria.typeFilter, !tf.isEmpty, !matchesType(question: q, typeFilter: tf) {
                return false
            }

            let rec = records[q.id] ?? defaultRec
            if criteria.onlyOutOfScope {
                if !rec.outOfScope { return false }
            } else if criteria.hideOutOfScope && rec.outOfScope {
                return false
            }

            if let tag = criteria.tagFilter, !tag.isEmpty, !rec.tags.contains(tag) {
                return false
            }

            switch criteria.statusFilter {
            case .all:
                return true
            case .unseen:
                return rec.status == "unseen"
            case .wrong:
                return QuizEngine.isBad(rec)
            case .fuzzy:
                return QuizEngine.isFuzzy(rec)
            case .mastered:
                return QuizEngine.isMastered(rec)
            case .due:
                return QuizEngine.isDueForReview(rec, nowMs: nowMs)
            case .bookmarked:
                return rec.bookmarked
            }
        }
    }

    public static func computeStats(
        questions: [Question],
        records: [String: StudyRecord],
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) -> CourseProgressStats {
        var done = 0
        var mastered = 0
        var wrong = 0
        var fuzzy = 0
        var due = 0
        var bookmarked = 0
        var outOfScope = 0

        for q in questions {
            guard let rec = records[q.id] else { continue }
            if rec.outOfScope { outOfScope += 1 }
            if rec.bookmarked { bookmarked += 1 }
            if QuizEngine.isDone(rec) { done += 1 }
            if QuizEngine.isMastered(rec) { mastered += 1 }
            if QuizEngine.isBad(rec) { wrong += 1 }
            if QuizEngine.isFuzzy(rec) { fuzzy += 1 }
            if QuizEngine.isDueForReview(rec, nowMs: nowMs) { due += 1 }
        }

        return CourseProgressStats(
            total: questions.count,
            done: done,
            mastered: mastered,
            wrong: wrong,
            fuzzy: fuzzy,
            due: due,
            bookmarked: bookmarked,
            outOfScope: outOfScope
        )
    }
}
