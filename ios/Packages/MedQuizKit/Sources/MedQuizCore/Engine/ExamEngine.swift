import Foundation

public enum ExamAnswerMode: String, CaseIterable, Codable, Sendable, Identifiable {
    case afterSubmit
    case perQuestion

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .afterSubmit: "交卷后统一显示答案"
        case .perQuestion: "做完每题即时核对"
        }
    }

    public var shortLabel: String {
        switch self {
        case .afterSubmit: "交卷后显示"
        case .perQuestion: "即时核对"
        }
    }
}

public enum ExamScope: Sendable, Equatable, Hashable {
    case all
    case part(Int, String)
    case chapters(Set<Int>)
    case wrongOnly
    case weakChapters

    public var displayLabel: String {
        switch self {
        case .all:
            "全书范围"
        case .part(_, let title):
            title
        case .chapters(let set):
            set.isEmpty ? "未选章节" : "自选 \(set.count) 个章节"
        case .wrongOnly:
            "错题本专项重测"
        case .weakChapters:
            "薄弱章节专项"
        }
    }
}

public struct ExamBlueprint: Sendable, Equatable {
    public var scope: ExamScope
    public var selectedTypes: Set<String>
    public var questionCount: Int
    public var timeLimitMinutes: Int
    public var answerMode: ExamAnswerMode
    public var autoNextOnCorrect: Bool
    public var excludeOutOfScope: Bool

    public init(
        scope: ExamScope = .all,
        selectedTypes: Set<String> = [],
        questionCount: Int = 20,
        timeLimitMinutes: Int = 0,
        answerMode: ExamAnswerMode = .afterSubmit,
        autoNextOnCorrect: Bool = false,
        excludeOutOfScope: Bool = true
    ) {
        self.scope = scope
        self.selectedTypes = selectedTypes
        self.questionCount = questionCount
        self.timeLimitMinutes = timeLimitMinutes
        self.answerMode = answerMode
        self.autoNextOnCorrect = autoNextOnCorrect
        self.excludeOutOfScope = excludeOutOfScope
    }
}

public struct ExamChapterBreakdown: Sendable, Equatable, Identifiable {
    public var id: Int { chapter }
    public let chapter: Int
    public let title: String
    public let total: Int
    public let correct: Int
    public let wrong: Int
    public let fuzzy: Int
    public let blank: Int
    public let pending: Int

    public init(
        chapter: Int,
        title: String,
        total: Int,
        correct: Int,
        wrong: Int,
        fuzzy: Int,
        blank: Int,
        pending: Int
    ) {
        self.chapter = chapter
        self.title = title
        self.total = total
        self.correct = correct
        self.wrong = wrong
        self.fuzzy = fuzzy
        self.blank = blank
        self.pending = pending
    }

    public var gradedCount: Int {
        total - pending
    }

    public var accuracy: Double {
        guard gradedCount > 0 else { return 0 }
        return Double(correct) / Double(gradedCount)
    }
}

public struct ExamReport: Sendable, Equatable {
    public let entry: ExamHistoryEntry
    public let score: Int?
    public let total: Int
    public let correct: Int
    public let wrong: Int
    public let fuzzy: Int
    public let blank: Int
    public let pendingSelfGrade: Int
    public let objectiveTotal: Int
    public let objectiveCorrect: Int
    public let subjectiveTotal: Int
    public let subjectiveGraded: Int
    public let elapsedSec: Int
    public let missedIDs: [String]
    public let chapterBreakdowns: [ExamChapterBreakdown]

    public init(
        entry: ExamHistoryEntry,
        score: Int?,
        total: Int,
        correct: Int,
        wrong: Int,
        fuzzy: Int,
        blank: Int,
        pendingSelfGrade: Int,
        objectiveTotal: Int,
        objectiveCorrect: Int,
        subjectiveTotal: Int,
        subjectiveGraded: Int,
        elapsedSec: Int,
        missedIDs: [String],
        chapterBreakdowns: [ExamChapterBreakdown]
    ) {
        self.entry = entry
        self.score = score
        self.total = total
        self.correct = correct
        self.wrong = wrong
        self.fuzzy = fuzzy
        self.blank = blank
        self.pendingSelfGrade = pendingSelfGrade
        self.objectiveTotal = objectiveTotal
        self.objectiveCorrect = objectiveCorrect
        self.subjectiveTotal = subjectiveTotal
        self.subjectiveGraded = subjectiveGraded
        self.elapsedSec = elapsedSec
        self.missedIDs = missedIDs
        self.chapterBreakdowns = chapterBreakdowns
    }
}

public enum ExamItemClassification: String, Sendable, Equatable {
    case correct
    case wrong
    case fuzzy
    case blank
    case pending
}

private struct SplitMix64: RandomNumberGenerator {
    private var state: UInt64

    init(seed: UInt64) {
        self.state = seed
    }

    mutating func next() -> UInt64 {
        state &+= 0x9e3779b97f4a7c15
        var z = state
        z = (z ^ (z >> 30)) &* 0xbf58476d1ce4e5b9
        z = (z ^ (z >> 27)) &* 0x94d049bb133111eb
        return z ^ (z >> 31)
    }
}

public enum ExamEngine {
    public static func defaultObjectiveTypes(in questions: [Question]) -> Set<String> {
        var matchedByKey: [String: (total: Int, allMcq: Bool)] = [:]
        for q in questions {
            let keys: [String]
            if let st = q.subType, !st.isEmpty {
                keys = [st]
            } else {
                keys = [q.type]
            }
            for key in keys {
                var cur = matchedByKey[key] ?? (0, true)
                cur.total += 1
                if q.type != "mcq" { cur.allMcq = false }
                matchedByKey[key] = cur
            }
        }
        let defaults = Set(matchedByKey.compactMap { key, info in
            (info.total > 0 && info.allMcq) ? key : nil
        })
        return defaults.isEmpty ? ["mcq"] : defaults
    }

    public static func matchesTypes(_ question: Question, selectedTypes: Set<String>) -> Bool {
        if selectedTypes.isEmpty { return true }
        if selectedTypes.contains(question.type) { return true }
        if let st = question.subType, selectedTypes.contains(st) { return true }
        return false
    }

    public static func buildPool(
        questions: [Question],
        chapters: [ChapterInfo],
        records: [String: StudyRecord],
        blueprint: ExamBlueprint,
        weakChapterNumbers: Set<Int> = []
    ) -> [Question] {
        let defaultRec = StudyRecord()
        var pool = questions.filter { q in
            guard matchesTypes(q, selectedTypes: blueprint.selectedTypes) else { return false }
            let rec = records[q.id] ?? defaultRec
            if blueprint.excludeOutOfScope && (rec.outOfScope || rec.poop) {
                return false
            }
            return true
        }

        switch blueprint.scope {
        case .all:
            break
        case .part(let partNum, _):
            let partChapters = Set(chapters.filter { ($0.part ?? 1) == partNum }.map(\.chapter))
            pool = pool.filter { partChapters.contains($0.chapter) }
        case .chapters(let selected):
            guard !selected.isEmpty else { return [] }
            pool = pool.filter { selected.contains($0.chapter) }
        case .wrongOnly:
            pool = pool.filter { q in
                QuizEngine.isActiveWrong(records[q.id] ?? defaultRec)
            }
        case .weakChapters:
            guard !weakChapterNumbers.isEmpty else { return [] }
            pool = pool.filter { weakChapterNumbers.contains($0.chapter) }
        }
        return pool
    }

    /// Ports `sampleAtomicExamQuestions` from `app.js`: keeps questions sharing `(chapter, groupId)`
    /// together as atomic units sorted by `(num, id)`.
    public static func sampleAtomicQuestions(
        pool: [Question],
        targetSize: Int,
        seed: UInt64? = nil
    ) -> [Question] {
        guard !pool.isEmpty, targetSize > 0 else { return [] }

        var units: [[Question]] = []
        var groupIndices: [String: Int] = [:]

        for q in pool {
            if let groupId = q.groupId, !groupId.isEmpty {
                let key = "\(q.chapter)::\(groupId)"
                if let idx = groupIndices[key] {
                    units[idx].append(q)
                } else {
                    groupIndices[key] = units.count
                    units.append([q])
                }
            } else {
                units.append([q])
            }
        }

        for idx in units.indices where units[idx].count > 1 {
            units[idx].sort { lhs, rhs in
                let ln = lhs.num ?? Int.max
                let rn = rhs.num ?? Int.max
                if ln != rn { return ln < rn }
                return lhs.id < rhs.id
            }
        }

        if let seed {
            var rng = SplitMix64(seed: seed)
            shuffle(&units, using: &rng)
        } else {
            var rng = SystemRandomNumberGenerator()
            shuffle(&units, using: &rng)
        }

        var picked: [Question] = []
        picked.reserveCapacity(min(targetSize, pool.count))
        for unit in units {
            if picked.count + unit.count <= targetSize {
                picked.append(contentsOf: unit)
                if picked.count == targetSize { break }
            }
        }

        if picked.isEmpty, let smallest = units.min(by: { $0.count < $1.count }) {
            picked = smallest
        }
        return picked
    }

    public static func classifyItem(
        question: Question,
        answers: [String: String],
        selfGrades: [String: SRSOutcome]
    ) -> ExamItemClassification {
        if QuizEngine.kind(for: question) == .subjective {
            guard let grade = selfGrades[question.id] else { return .pending }
            switch grade {
            case .mastered: return .correct
            case .unmastered, .wrong: return .wrong
            case .fuzzy: return .fuzzy
            }
        }
        guard let rawChoice = answers[question.id], !rawChoice.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .blank
        }
        let isCorrect = isObjectiveChoiceCorrect(question: question, choice: rawChoice)
        return isCorrect ? .correct : .wrong
    }

    public static func isObjectiveChoiceCorrect(question: Question, choice: String) -> Bool {
        if QuizEngine.kind(for: question) == .multiChoice {
            let keys = Set(QuizEngine.normalizeMultiAnswer(choice).map(String.init))
            return QuizEngine.gradeMultiChoice(question: question, selectedKeys: keys)
        }
        return QuizEngine.gradeSingleChoice(question: question, selectedKey: choice)
    }

    /// Ports `computeExamSummary` from `app.js` and produces a Web/D1-compatible `ExamHistoryEntry`.
    public static func gradeExam(
        questions: [Question],
        chapters: [ChapterInfo],
        answers: [String: String],
        selfGrades: [String: SRSOutcome],
        elapsedSec: Int,
        scopeLabel: String,
        types: [String],
        dateMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) -> ExamReport {
        var correct = 0
        var wrong = 0
        var fuzzy = 0
        var blank = 0
        var pendingSelfGrade = 0
        var objectiveTotal = 0
        var objectiveCorrect = 0
        var subjectiveTotal = 0
        var subjectiveGraded = 0
        var missedIDs: [String] = []

        struct MutableStats {
            var total = 0
            var correct = 0
            var wrong = 0
            var fuzzy = 0
            var blank = 0
            var pending = 0
        }
        var chapterStats: [Int: MutableStats] = [:]
        var chapterOrder: [Int] = []

        for q in questions {
            if chapterStats[q.chapter] == nil {
                chapterStats[q.chapter] = MutableStats()
                chapterOrder.append(q.chapter)
            }
            var cs = chapterStats[q.chapter]!
            cs.total += 1

            let kind = QuizEngine.kind(for: q)
            if kind == .subjective {
                subjectiveTotal += 1
                if let grade = selfGrades[q.id] {
                    subjectiveGraded += 1
                    switch grade {
                    case .mastered:
                        correct += 1
                        cs.correct += 1
                    case .unmastered, .wrong:
                        wrong += 1
                        cs.wrong += 1
                        missedIDs.append(q.id)
                    case .fuzzy:
                        fuzzy += 1
                        cs.fuzzy += 1
                        missedIDs.append(q.id)
                    }
                } else {
                    pendingSelfGrade += 1
                    cs.pending += 1
                }
            } else {
                objectiveTotal += 1
                let rawChoice = answers[q.id] ?? ""
                if rawChoice.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    blank += 1
                    cs.blank += 1
                    missedIDs.append(q.id)
                } else if isObjectiveChoiceCorrect(question: q, choice: rawChoice) {
                    correct += 1
                    objectiveCorrect += 1
                    cs.correct += 1
                } else {
                    wrong += 1
                    cs.wrong += 1
                    missedIDs.append(q.id)
                }
            }
            chapterStats[q.chapter] = cs
        }

        let total = questions.count
        let graded = total - pendingSelfGrade
        let score: Int? = graded > 0 ? Int((Double(correct) / Double(graded) * 100.0).rounded()) : nil

        let cleanScope = scopeLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let boundedScope = String((cleanScope.isEmpty ? "模拟试卷" : cleanScope).prefix(60))
        let cleanTypes = Array(types.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.prefix(12))

        let titleMap = Dictionary(uniqueKeysWithValues: chapters.map { ($0.chapter, $0.title) })
        let sortedChapters = chapterOrder.sorted()
        var jsonChapterStats: [String: JSONValue] = [:]
        var breakdowns: [ExamChapterBreakdown] = []

        for ch in sortedChapters {
            guard let s = chapterStats[ch] else { continue }
            jsonChapterStats[String(ch)] = .object([
                "total": .number(Double(s.total)),
                "correct": .number(Double(s.correct)),
                "wrong": .number(Double(s.wrong)),
                "blank": .number(Double(s.blank)),
                "fuzzy": .number(Double(s.fuzzy)),
                "pending": .number(Double(s.pending)),
            ])
            breakdowns.append(ExamChapterBreakdown(
                chapter: ch,
                title: titleMap[ch] ?? "第 \(ch) 章",
                total: s.total,
                correct: s.correct,
                wrong: s.wrong,
                fuzzy: s.fuzzy,
                blank: s.blank,
                pending: s.pending
            ))
        }

        let entryFields: [String: JSONValue] = [
            "date": .number(dateMs),
            "scopeLabel": .string(boundedScope),
            "types": .array(cleanTypes.map(JSONValue.string)),
            "total": .number(Double(total)),
            "correct": .number(Double(correct)),
            "wrong": .number(Double(wrong)),
            "fuzzy": .number(Double(fuzzy)),
            "blank": .number(Double(blank)),
            "pendingSelfGrade": .number(Double(pendingSelfGrade)),
            "objectiveTotal": .number(Double(objectiveTotal)),
            "objectiveCorrect": .number(Double(objectiveCorrect)),
            "subjectiveTotal": .number(Double(subjectiveTotal)),
            "subjectiveGraded": .number(Double(subjectiveGraded)),
            "score": score.map { .number(Double($0)) } ?? .null,
            "elapsedSec": .number(Double(max(0, elapsedSec))),
            "missedIds": .array(missedIDs.map(JSONValue.string)),
            "chapterStats": .object(jsonChapterStats),
        ]

        return ExamReport(
            entry: ExamHistoryEntry(fields: entryFields),
            score: score,
            total: total,
            correct: correct,
            wrong: wrong,
            fuzzy: fuzzy,
            blank: blank,
            pendingSelfGrade: pendingSelfGrade,
            objectiveTotal: objectiveTotal,
            objectiveCorrect: objectiveCorrect,
            subjectiveTotal: subjectiveTotal,
            subjectiveGraded: subjectiveGraded,
            elapsedSec: max(0, elapsedSec),
            missedIDs: missedIDs,
            chapterBreakdowns: breakdowns
        )
    }

    public static func buildStudyRecordUpdates(
        questions: [Question],
        existingRecords: [String: StudyRecord],
        answers: [String: String],
        selfGrades: [String: SRSOutcome],
        preset: SRSPreset,
        examDate: String?,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0,
        timeZone: TimeZone = .current
    ) -> [String: StudyRecord] {
        var updates: [String: StudyRecord] = [:]
        for q in questions {
            let kind = QuizEngine.kind(for: q)
            if kind == .subjective {
                guard let outcome = selfGrades[q.id] else { continue }
                var rec = existingRecords[q.id] ?? StudyRecord()
                QuizEngine.applySubjectiveOutcome(
                    record: &rec,
                    outcome: outcome,
                    preset: preset,
                    examDate: examDate,
                    nowMs: nowMs,
                    timeZone: timeZone
                )
                updates[q.id] = rec
            } else {
                guard let rawChoice = answers[q.id], !rawChoice.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    continue
                }
                let normalizedChoice = kind == .multiChoice
                    ? QuizEngine.normalizeMultiAnswer(rawChoice)
                    : rawChoice.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                let isCorrect = isObjectiveChoiceCorrect(question: q, choice: normalizedChoice)
                var rec = existingRecords[q.id] ?? StudyRecord()
                QuizEngine.applyObjectiveAnswer(
                    record: &rec,
                    choice: normalizedChoice,
                    isCorrect: isCorrect,
                    preset: preset,
                    examDate: examDate,
                    nowMs: nowMs,
                    timeZone: timeZone
                )
                updates[q.id] = rec
            }
        }
        return updates
    }

    public static func buildChapterBreakdowns(
        from entry: ExamHistoryEntry,
        chapters: [ChapterInfo]
    ) -> [ExamChapterBreakdown] {
        guard let rawStats = entry.fields["chapterStats"]?.objectValue else { return [] }
        let titleMap = Dictionary(uniqueKeysWithValues: chapters.map { ($0.chapter, $0.title) })
        let items: [ExamChapterBreakdown] = rawStats.compactMap { key, val in
            guard let ch = Int(key), let obj = val.objectValue else { return nil }
            return ExamChapterBreakdown(
                chapter: ch,
                title: titleMap[ch] ?? "第 \(ch) 章",
                total: obj["total"]?.intValue ?? 0,
                correct: obj["correct"]?.intValue ?? 0,
                wrong: obj["wrong"]?.intValue ?? 0,
                fuzzy: obj["fuzzy"]?.intValue ?? 0,
                blank: obj["blank"]?.intValue ?? 0,
                pending: obj["pending"]?.intValue ?? 0
            )
        }
        return items.sorted { $0.chapter < $1.chapter }
    }

    public static func formatDuration(_ sec: Int) -> String {
        let clamped = max(0, sec)
        let m = clamped / 60
        let s = clamped % 60
        return String(format: "%02d:%02d", m, s)
    }

    private static func shuffle<T, R: RandomNumberGenerator>(_ array: inout [T], using rng: inout R) {
        guard array.count > 1 else { return }
        for i in stride(from: array.count - 1, through: 1, by: -1) {
            let j = Int.random(in: 0...i, using: &rng)
            if i != j {
                array.swapAt(i, j)
            }
        }
    }
}
