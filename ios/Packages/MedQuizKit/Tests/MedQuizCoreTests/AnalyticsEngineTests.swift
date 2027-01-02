import Foundation
import Testing
@testable import MedQuizCore

@Suite("AnalyticsEngine")
struct AnalyticsEngineTests {
    private func makeQ(_ id: String, chapter: Int) -> Question {
        Question(
            id: id,
            chapter: chapter,
            type: "mcq",
            subType: "A1",
            num: 1,
            stem: id,
            stemEn: nil,
            options: nil,
            optionsEn: nil,
            answer: nil,
            answerEn: nil,
            explanation: nil,
            explanationEn: nil,
            groupId: nil,
            groupPrompt: nil,
            subtopic: nil,
            page: nil,
            answerRecovered: nil,
            images: nil
        )
    }

    @Test("Weak chapters sort by error rate descending then weak count descending")
    func weakChapters() {
        let chapters = [
            ChapterInfo(chapter: 1, part: 1, partTitle: nil, title: "第一章", counts: nil, subtopics: nil),
            ChapterInfo(chapter: 2, part: 1, partTitle: nil, title: "第二章", counts: nil, subtopics: nil),
            ChapterInfo(chapter: 3, part: 1, partTitle: nil, title: "第三章", counts: nil, subtopics: nil),
        ]
        let questions = [
            makeQ("c1-1", chapter: 1),
            makeQ("c1-2", chapter: 1),
            makeQ("c2-1", chapter: 2),
            makeQ("c2-2", chapter: 2),
            makeQ("c3-1", chapter: 3),
        ]
        let records: [String: StudyRecord] = [
            "c1-1": StudyRecord(status: "wrong"),
            "c1-2": StudyRecord(status: "mastered"),
            "c2-1": StudyRecord(status: "wrong"),
            "c2-2": StudyRecord(status: "fuzzy"),
            "c3-1": StudyRecord(status: "mastered"),
        ]
        let weak = AnalyticsEngine.computeWeakChapters(
            courseID: .biochem,
            chapters: chapters,
            questions: questions,
            records: records,
            limit: 5
        )
        #expect(weak.map(\.chapter) == [2, 1])
        #expect(weak[0].errorRate == 1.0)
        #expect(weak[1].errorRate == 0.5)
    }

    @Test("Daily activity and SRS forecast bucket records accurately across days")
    func dailyAndForecast() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = cal.date(from: DateComponents(year: 2027, month: 1, day: 10, hour: 12))!
        let yesterday = cal.date(byAdding: .day, value: -1, to: now)!
        let tomorrow = cal.date(byAdding: .day, value: 1, to: now)!
        let plusThree = cal.date(byAdding: .day, value: 3, to: now)!

        let recs: [StudyRecord] = [
            StudyRecord(status: "mastered", lastReviewedAt: now.timeIntervalSince1970 * 1000, nextReviewAt: now.timeIntervalSince1970 * 1000),
            StudyRecord(status: "wrong", lastReviewedAt: yesterday.timeIntervalSince1970 * 1000, nextReviewAt: yesterday.timeIntervalSince1970 * 1000),
            StudyRecord(status: "fuzzy", lastReviewedAt: now.timeIntervalSince1970 * 1000, nextReviewAt: tomorrow.timeIntervalSince1970 * 1000),
            StudyRecord(status: "mastered", lastReviewedAt: now.timeIntervalSince1970 * 1000, nextReviewAt: plusThree.timeIntervalSince1970 * 1000),
        ]

        let daily = AnalyticsEngine.computeDailyActivity(allRecords: recs, days: 14, now: now, calendar: cal)
        #expect(daily.count == 14)
        #expect(daily.last?.count == 3)
        #expect(daily[12].count == 1)

        let forecast = AnalyticsEngine.computeSRSForecast(allRecords: recs, days: 7, now: now, calendar: cal)
        #expect(forecast.count == 7)
        #expect(forecast[0].label == "今日")
        #expect(forecast[0].count == 2)
        #expect(forecast[1].count == 1)
        #expect(forecast[3].count == 1)
    }

    @Test("Exam trend extraction skips unscored entries and sorts chronologically")
    func examTrends() {
        let entries: [CourseID: [ExamHistoryEntry]] = [
            .biochem: [
                ExamHistoryEntry(fields: ["date": .number(3_000), "score": .number(90), "total": .number(20), "scopeLabel": .string("二")]),
                ExamHistoryEntry(fields: ["date": .number(2_000), "score": .null, "total": .number(5)]),
                ExamHistoryEntry(fields: ["date": .number(1_000), "score": .number(75), "total": .number(20), "scopeLabel": .string("一")]),
            ],
        ]
        let points = AnalyticsEngine.extractExamTrends(entriesByCourse: entries, limit: 10)
        #expect(points.map(\.score) == [75, 90])
        #expect(points.map(\.scopeLabel) == ["一", "二"])
    }
}
