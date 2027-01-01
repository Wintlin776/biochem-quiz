import Foundation

public struct ChapterWeaknessItem: Sendable, Equatable, Identifiable {
    public var id: String { "\(courseID.rawValue)-\(chapter)" }
    public let courseID: CourseID
    public let chapter: Int
    public let title: String
    public let total: Int
    public let done: Int
    public let mastered: Int
    public let wrong: Int
    public let fuzzy: Int
    public let accuracy: Double
    public let errorRate: Double

    public init(
        courseID: CourseID,
        chapter: Int,
        title: String,
        total: Int,
        done: Int,
        mastered: Int,
        wrong: Int,
        fuzzy: Int,
        accuracy: Double,
        errorRate: Double
    ) {
        self.courseID = courseID
        self.chapter = chapter
        self.title = title
        self.total = total
        self.done = done
        self.mastered = mastered
        self.wrong = wrong
        self.fuzzy = fuzzy
        self.accuracy = accuracy
        self.errorRate = errorRate
    }
}

public struct DailyActivityPoint: Sendable, Equatable, Identifiable {
    public let id: String
    public let date: Date
    public let dayLabel: String
    public let count: Int

    public init(id: String, date: Date, dayLabel: String, count: Int) {
        self.id = id
        self.date = date
        self.dayLabel = dayLabel
        self.count = count
    }
}

public struct SRSForecastPoint: Sendable, Equatable, Identifiable {
    public var id: Int { dayOffset }
    public let dayOffset: Int
    public let label: String
    public let count: Int

    public init(dayOffset: Int, label: String, count: Int) {
        self.dayOffset = dayOffset
        self.label = label
        self.count = count
    }
}

public struct ExamScorePoint: Sendable, Equatable, Identifiable {
    public var id: String { "\(courseID.rawValue)-\(Int64(dateMs))" }
    public let courseID: CourseID
    public let date: Date
    public let dateMs: Double
    public let score: Int
    public let total: Int
    public let scopeLabel: String
    public let entry: ExamHistoryEntry

    public init(
        courseID: CourseID,
        date: Date,
        dateMs: Double,
        score: Int,
        total: Int,
        scopeLabel: String,
        entry: ExamHistoryEntry
    ) {
        self.courseID = courseID
        self.date = date
        self.dateMs = dateMs
        self.score = score
        self.total = total
        self.scopeLabel = scopeLabel
        self.entry = entry
    }
}

public struct CourseMasteryBar: Sendable, Equatable, Identifiable {
    public var id: CourseID { courseID }
    public let courseID: CourseID
    public let shortName: String
    public let total: Int
    public let done: Int
    public let mastered: Int
    public let wrong: Int
    public let completionRate: Double
    public let accuracyRate: Double

    public init(
        courseID: CourseID,
        shortName: String,
        total: Int,
        done: Int,
        mastered: Int,
        wrong: Int,
        completionRate: Double,
        accuracyRate: Double
    ) {
        self.courseID = courseID
        self.shortName = shortName
        self.total = total
        self.done = done
        self.mastered = mastered
        self.wrong = wrong
        self.completionRate = completionRate
        self.accuracyRate = accuracyRate
    }
}

public enum AnalyticsEngine {
    public static func computeWeakChapters(
        courseID: CourseID,
        chapters: [ChapterInfo],
        questions: [Question],
        records: [String: StudyRecord],
        limit: Int = 5
    ) -> [ChapterWeaknessItem] {
        let grouped = Dictionary(grouping: questions, by: \.chapter)
        let titleMap = Dictionary(uniqueKeysWithValues: chapters.map { ($0.chapter, $0.title) })
        var items: [ChapterWeaknessItem] = []

        for (ch, chQs) in grouped {
            var done = 0
            var mastered = 0
            var wrong = 0
            var fuzzy = 0
            for q in chQs {
                guard let rec = records[q.id] else { continue }
                if QuizEngine.isDone(rec) { done += 1 }
                if QuizEngine.isMastered(rec) { mastered += 1 }
                if QuizEngine.isBad(rec) { wrong += 1 }
                if QuizEngine.isFuzzy(rec) { fuzzy += 1 }
            }
            let weakCount = wrong + fuzzy
            guard weakCount > 0, done > 0 else { continue }
            let errorRate = Double(weakCount) / Double(done)
            let accuracy = Double(mastered) / Double(done)
            items.append(ChapterWeaknessItem(
                courseID: courseID,
                chapter: ch,
                title: titleMap[ch] ?? "第 \(ch) 章",
                total: chQs.count,
                done: done,
                mastered: mastered,
                wrong: wrong,
                fuzzy: fuzzy,
                accuracy: accuracy,
                errorRate: errorRate
            ))
        }

        items.sort { lhs, rhs in
            if lhs.errorRate != rhs.errorRate { return lhs.errorRate > rhs.errorRate }
            let lw = lhs.wrong + lhs.fuzzy
            let rw = rhs.wrong + rhs.fuzzy
            if lw != rw { return lw > rw }
            return lhs.chapter < rhs.chapter
        }
        return limit > 0 ? Array(items.prefix(limit)) : items
    }

    public static func computeDailyActivity(
        allRecords: [StudyRecord],
        days: Int = 14,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> [DailyActivityPoint] {
        guard days > 0 else { return [] }
        let todayStart = calendar.startOfDay(for: now)
        var dayBuckets: [Date: Int] = [:]

        for rec in allRecords {
            let ts = rec.lastReviewedAt > 0 ? rec.lastReviewedAt : rec.updatedAt
            guard ts > 0, QuizEngine.isDone(rec) else { continue }
            let d = calendar.startOfDay(for: Date(timeIntervalSince1970: ts / 1000.0))
            dayBuckets[d, default: 0] += 1
        }

        var points: [DailyActivityPoint] = []
        points.reserveCapacity(days)
        for offset in stride(from: days - 1, through: 0, by: -1) {
            guard let dayDate = calendar.date(byAdding: .day, value: -offset, to: todayStart) else { continue }
            let comps = calendar.dateComponents([.year, .month, .day], from: dayDate)
            let id = String(format: "%04d-%02d-%02d", comps.year ?? 0, comps.month ?? 0, comps.day ?? 0)
            let label = String(format: "%d/%d", comps.month ?? 0, comps.day ?? 0)
            points.append(DailyActivityPoint(
                id: id,
                date: dayDate,
                dayLabel: label,
                count: dayBuckets[dayDate] ?? 0
            ))
        }
        return points
    }

    public static func computeSRSForecast(
        allRecords: [StudyRecord],
        days: Int = 7,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> [SRSForecastPoint] {
        guard days > 0 else { return [] }
        let todayStart = calendar.startOfDay(for: now)
        guard let tomorrowStart = calendar.date(byAdding: .day, value: 1, to: todayStart) else { return [] }

        var counts = Array(repeating: 0, count: days)
        for rec in allRecords {
            guard rec.status != "unseen", rec.nextReviewAt > 0 else { continue }
            let dueDate = Date(timeIntervalSince1970: rec.nextReviewAt / 1000.0)
            if dueDate < tomorrowStart {
                counts[0] += 1
            } else {
                let dueDayStart = calendar.startOfDay(for: dueDate)
                let diff = calendar.dateComponents([.day], from: todayStart, to: dueDayStart).day ?? -1
                if diff >= 1 && diff < days {
                    counts[diff] += 1
                }
            }
        }

        return (0..<days).map { offset in
            let label = offset == 0 ? "今日" : "+\(offset)天"
            return SRSForecastPoint(dayOffset: offset, label: label, count: counts[offset])
        }
    }

    public static func extractExamTrends(
        entriesByCourse: [CourseID: [ExamHistoryEntry]],
        limit: Int = 15
    ) -> [ExamScorePoint] {
        var all: [ExamScorePoint] = []
        for (courseID, entries) in entriesByCourse {
            for entry in entries {
                guard let rawScore = entry.fields["score"], case .number(let scoreVal) = rawScore else {
                    continue
                }
                let dateMs = entry.date
                guard dateMs > 0 else { continue }
                let total = entry.fields["total"]?.intValue ?? 0
                let scopeLabel = entry.fields["scopeLabel"]?.stringValue ?? "模拟试卷"
                all.append(ExamScorePoint(
                    courseID: courseID,
                    date: Date(timeIntervalSince1970: dateMs / 1000.0),
                    dateMs: dateMs,
                    score: Int(scoreVal.rounded()),
                    total: total,
                    scopeLabel: scopeLabel,
                    entry: entry
                ))
            }
        }
        all.sort { $0.dateMs < $1.dateMs }
        if limit > 0 && all.count > limit {
            return Array(all.suffix(limit))
        }
        return all
    }
}
