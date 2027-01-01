import Foundation

public enum SRSPreset: String, Codable, Sendable, CaseIterable {
    case standard
    case cram
    case examDate
}

public enum SRSOutcome: String, Codable, Sendable, CaseIterable {
    case wrong
    case unmastered
    case fuzzy
    case mastered
}

/// Exact Swift port of `scheduleNextReview` in `app.js`.
public enum SRSScheduler {
    public static let dayMs: Double = 24 * 60 * 60 * 1000

    public static func normalizeExamDate(_ raw: String?, timeZone: TimeZone = .current) -> String {
        guard let raw else { return "" }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = trimmed.split(separator: "-")
        guard parts.count == 3,
              parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              let year = Int(parts[0]),
              let month = Int(parts[1]),
              let day = Int(parts[2]) else {
            return ""
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)) else {
            return ""
        }
        let roundTrip = calendar.dateComponents([.year, .month, .day], from: date)
        guard roundTrip.year == year, roundTrip.month == month, roundTrip.day == day else {
            return ""
        }
        return trimmed
    }

    public static func daysUntilExam(
        examDate: String?,
        nowMs: Double,
        timeZone: TimeZone = .current
    ) -> Int? {
        let clean = normalizeExamDate(examDate, timeZone: timeZone)
        guard !clean.isEmpty else { return nil }
        let parts = clean.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard let examDay = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else {
            return nil
        }
        let today = Date(timeIntervalSince1970: nowMs / 1000.0)
        let todayStart = calendar.startOfDay(for: today)
        let diffDays = (examDay.timeIntervalSince1970 - todayStart.timeIntervalSince1970) * 1000.0 / dayMs
        return Int(diffDays.rounded())
    }

    public static func scheduleNextReview(
        record: inout StudyRecord,
        outcome: SRSOutcome,
        preset: SRSPreset = .standard,
        examDate: String? = nil,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0,
        timeZone: TimeZone = .current
    ) {
        record.lastReviewedAt = nowMs
        switch outcome {
        case .wrong, .unmastered:
            record.correctStreak = 0
            record.intervalDays = 0
            record.nextReviewAt = nowMs
            record.wrongResolved = false
            record.examCompressed = false
        case .fuzzy:
            record.correctStreak = 0
            record.intervalDays = 1
            record.nextReviewAt = nowMs + dayMs
            record.wrongResolved = false
            record.examCompressed = false
        case .mastered:
            record.correctStreak += 1
            let baseIntervals = preset == .cram ? [1, 3, 5, 10] : [3, 7, 14, 30]
            let streakIdx = min(max(0, record.correctStreak - 1), baseIntervals.count - 1)
            let baseDays = baseIntervals[streakIdx]
            var days = baseDays
            var compressed = false

            if let untilExam = daysUntilExam(examDate: examDate, nowMs: nowMs, timeZone: timeZone),
               untilExam >= 1 {
                let maxBeforeExam = max(1, untilExam - 1)
                if preset == .examDate {
                    let ratios = [0.3, 0.55, 0.8, 1.0]
                    let scaled = max(1, Int((Double(maxBeforeExam) * ratios[streakIdx]).rounded()))
                    days = min(baseDays, maxBeforeExam, scaled)
                } else {
                    days = min(baseDays, maxBeforeExam)
                }
                days = max(1, days)
                compressed = days < baseDays
            }

            record.intervalDays = Double(days)
            record.nextReviewAt = nowMs + Double(days) * dayMs
            record.examCompressed = compressed
        }
    }
}
