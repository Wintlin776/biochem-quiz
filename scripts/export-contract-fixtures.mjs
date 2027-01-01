#!/usr/bin/env node
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const SyncMerge = require("../sync-merge.js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const FIXTURES_DIR = path.join(
  ROOT_DIR,
  "ios",
  "Packages",
  "MedQuizKit",
  "Tests",
  "MedQuizCoreTests",
  "Fixtures",
);

const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_SRS_PRESETS = new Set(["standard", "cram", "examDate"]);

function normalizeExamDateUtc(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return "";
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  return trimmed;
}

function getDaysUntilExamUtc(examDate, now) {
  const clean = normalizeExamDateUtc(examDate);
  if (!clean) return null;
  const [y, m, d] = clean.split("-").map(Number);
  const examMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0);
  const today = new Date(now);
  const todayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 0, 0, 0, 0);
  return Math.round((examMs - todayStart) / DAY_MS);
}

// Mirror of app.js scheduleNextReview (evaluated in UTC for deterministic cross-platform fixtures).
function scheduleNextReview(recInput, outcome, opts = {}) {
  const rec = structuredClone(recInput);
  const now = opts.now;
  rec.lastReviewedAt = now;
  if (outcome === "wrong" || outcome === "unmastered") {
    rec.correctStreak = 0;
    rec.intervalDays = 0;
    rec.nextReviewAt = now;
    rec.wrongResolved = false;
    rec.examCompressed = false;
    return rec;
  }
  if (outcome === "fuzzy") {
    rec.correctStreak = 0;
    rec.intervalDays = 1;
    rec.nextReviewAt = now + DAY_MS;
    rec.wrongResolved = false;
    rec.examCompressed = false;
    return rec;
  }
  rec.correctStreak = (rec.correctStreak || 0) + 1;
  const preset = VALID_SRS_PRESETS.has(opts.srsPreset) ? opts.srsPreset : "standard";
  const examDate = opts.examDate ?? "";
  const baseIntervals = preset === "cram" ? [1, 3, 5, 10] : [3, 7, 14, 30];
  const streakIdx = Math.min(Math.max(0, rec.correctStreak - 1), baseIntervals.length - 1);
  const baseDays = baseIntervals[streakIdx];
  let days = baseDays;
  let compressed = false;

  const daysUntilExam = getDaysUntilExamUtc(examDate, now);
  if (daysUntilExam !== null && daysUntilExam >= 1) {
    const maxBeforeExam = Math.max(1, daysUntilExam - 1);
    if (preset === "examDate") {
      const ratios = [0.3, 0.55, 0.8, 1.0];
      const scaled = Math.max(1, Math.round(maxBeforeExam * ratios[streakIdx]));
      days = Math.min(baseDays, maxBeforeExam, scaled);
    } else {
      days = Math.min(baseDays, maxBeforeExam);
    }
    days = Math.max(1, days);
    compressed = days < baseDays;
  }

  rec.intervalDays = days;
  rec.nextReviewAt = now + days * DAY_MS;
  rec.examCompressed = compressed;
  return rec;
}

function buildSyncMergeFixtures() {
  const mergeRecordCases = [
    {
      name: "newer_updatedAt_wins_and_counts_take_max",
      a: {
        status: "wrong",
        userChoice: "A",
        attempts: 3,
        wrongCount: 2,
        correctStreak: 0,
        intervalDays: 0,
        lastReviewedAt: 1000,
        updatedAt: 1000,
        nextReviewAt: 1000,
        bookmarked: true,
        note: "old note",
        wrongResolved: false,
        outOfScope: false,
        poop: false,
        tags: [],
        tagMeta: {},
      },
      b: {
        status: "mastered",
        userChoice: "C",
        attempts: 2,
        wrongCount: 1,
        correctStreak: 1,
        intervalDays: 3,
        lastReviewedAt: 2000,
        updatedAt: 2000,
        nextReviewAt: 2000 + 3 * DAY_MS,
        bookmarked: false,
        note: "updated note",
        wrongResolved: true,
        outOfScope: false,
        poop: false,
        tags: [],
        tagMeta: {},
      },
    },
    {
      name: "fallback_to_lastReviewedAt_when_updatedAt_missing",
      a: {
        status: "fuzzy",
        attempts: 1,
        wrongCount: 0,
        lastReviewedAt: 5000,
        note: "fuzzy memo",
      },
      b: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        lastReviewedAt: 4000,
        note: "older memo",
      },
    },
    {
      name: "preserve_non_empty_note_at_same_timestamp",
      a: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        updatedAt: 3000,
        note: "keep this note",
      },
      b: {
        status: "wrong",
        attempts: 2,
        wrongCount: 1,
        updatedAt: 3000,
        note: "   ",
      },
    },
    {
      name: "explicit_newer_clear_overwrites_note",
      a: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        updatedAt: 3000,
        note: "old note",
      },
      b: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        updatedAt: 4000,
        note: "",
      },
    },
    {
      name: "tag_tombstone_prevents_resurrection",
      a: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        updatedAt: 1000,
        tags: ["高频", "易错"],
        tagMeta: {
          "高频": { active: true, ts: 1000 },
          "易错": { active: true, ts: 1000 },
        },
      },
      b: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        updatedAt: 2000,
        tags: ["易错"],
        tagMeta: {
          "高频": { active: false, ts: 2000 },
          "易错": { active: true, ts: 1500 },
        },
      },
    },
    {
      name: "tag_tie_prefers_active_and_caps_at_ten",
      a: {
        status: "mastered",
        updatedAt: 100,
        tags: ["t01", "t02", "t03", "t04", "t05", "t06"],
        tagMeta: {
          t01: { active: true, ts: 10 },
          t02: { active: true, ts: 20 },
          t03: { active: true, ts: 30 },
          t04: { active: true, ts: 40 },
          t05: { active: true, ts: 50 },
          t06: { active: false, ts: 60 },
        },
      },
      b: {
        status: "mastered",
        updatedAt: 200,
        tags: ["t06", "t07", "t08", "t09", "t10", "t11", "t12"],
        tagMeta: {
          t06: { active: true, ts: 60 },
          t07: { active: true, ts: 60 },
          t08: { active: true, ts: 70 },
          t09: { active: true, ts: 80 },
          t10: { active: true, ts: 90 },
          t11: { active: true, ts: 100 },
          t12: { active: true, ts: 110 },
        },
      },
    },
    {
      name: "preserve_unknown_extra_fields",
      a: {
        status: "mastered",
        attempts: 1,
        wrongCount: 0,
        updatedAt: 1000,
        customWebField: "keep-me",
        nestedExtra: { flag: true },
      },
      b: {
        status: "wrong",
        attempts: 2,
        wrongCount: 1,
        updatedAt: 2000,
        newerExtra: 42,
      },
    },
  ].map(tc => ({
    ...tc,
    expected: SyncMerge.mergeRecord(tc.a, tc.b),
  }));

  const existingExams = Array.from({ length: 15 }, (_, i) => ({
    date: 1000 + i * 100,
    score: 80 + (i % 10),
    pendingSelfGrade: i === 5 ? 2 : 0,
  }));
  const incomingExams = [
    { date: 1500, score: 95, pendingSelfGrade: 0 }, // supersedes date 1500 with fewer pending
    ...Array.from({ length: 10 }, (_, i) => ({
      date: 3000 + i * 100,
      score: 70 + i,
      pendingSelfGrade: 0,
    })),
  ];

  const mergeExamHistoryCases = [
    {
      name: "dedup_prefer_fewer_pending_sort_desc_cap_20",
      existing: existingExams,
      incoming: incomingExams,
      expected: SyncMerge.mergeExamHistory(existingExams, incomingExams, 20),
    },
  ];

  const mergeMemoriesCases = [
    {
      name: "independent_global_and_course_prefs_timestamps",
      existing: {
        version: 1,
        updatedAt: 1000,
        prefsUpdatedAt: 1000,
        globalPrefsUpdatedAt: 5000,
        coursePrefsUpdatedAt: 2000,
        sessionUpdatedAt: 3000,
        records: {
          "ch01-a1-001": { status: "wrong", attempts: 2, wrongCount: 1, updatedAt: 1000 },
        },
        prefs: {
          theme: "dark",
          fontSize: "lg",
          autoNext: true,
          lang: "en",
          srsPreset: "standard",
        },
        lastSession: { chapter: 3, questionId: "ch03-a1-002" },
        examHistory: [{ date: 1000, score: 85, pendingSelfGrade: 0 }],
      },
      incoming: {
        version: 1,
        updatedAt: 4000,
        prefsUpdatedAt: 4000,
        globalPrefsUpdatedAt: 2000,
        coursePrefsUpdatedAt: 6000,
        sessionUpdatedAt: 1500,
        records: {
          "ch01-a1-001": { status: "mastered", attempts: 1, wrongCount: 0, updatedAt: 4000 },
          "ch02-a1-001": { status: "fuzzy", attempts: 1, wrongCount: 0, updatedAt: 4000 },
        },
        prefs: {
          theme: "light",
          fontSize: "md",
          lang: "zh",
          srsPreset: "cram",
        },
        lastSession: { chapter: 1, questionId: "ch01-a1-001" },
        examHistory: [{ date: 2000, score: 92, pendingSelfGrade: 0 }],
      },
      minUpdatedAt: 9000,
    },
    {
      name: "legacy_prefsUpdatedAt_fallback_without_scoped_fields",
      existing: {
        version: 1,
        updatedAt: 1000,
        prefsUpdatedAt: 3000,
        sessionUpdatedAt: 1000,
        records: {},
        prefs: { theme: "dark", lang: "en" },
        lastSession: { chapter: 1 },
        examHistory: [],
      },
      incoming: {
        version: 1,
        updatedAt: 2000,
        prefsUpdatedAt: 4000,
        sessionUpdatedAt: 2000,
        records: {},
        prefs: { theme: "light", autoNext: false, lang: "zh" },
        lastSession: { chapter: 2 },
        examHistory: [],
      },
      minUpdatedAt: 0,
    },
  ].map(tc => ({
    ...tc,
    expected: SyncMerge.mergeMemories(tc.existing, tc.incoming, { minUpdatedAt: tc.minUpdatedAt }),
  }));

  return {
    schemaVersion: 1,
    globalPrefKeys: SyncMerge.GLOBAL_PREF_KEYS,
    maxTagsPerQuestion: SyncMerge.MAX_TAGS_PER_QUESTION,
    maxTagLength: SyncMerge.MAX_TAG_LENGTH,
    mergeRecordCases,
    mergeExamHistoryCases,
    mergeMemoriesCases,
  };
}

function buildSRSSchedulerFixtures() {
  const now = Date.UTC(2027, 0, 10, 12, 0, 0, 0); // 2027-01-10T12:00:00Z
  const cases = [];

  for (const outcome of ["wrong", "unmastered", "fuzzy"]) {
    const input = {
      correctStreak: 3,
      intervalDays: 14,
      lastReviewedAt: 1000,
      nextReviewAt: 2000,
      wrongResolved: true,
      examCompressed: true,
    };
    cases.push({
      name: `outcome_${outcome}_resets_streak`,
      input,
      outcome,
      srsPreset: "standard",
      examDate: "2027-01-20",
      now,
      expected: scheduleNextReview(input, outcome, { now, srsPreset: "standard", examDate: "2027-01-20" }),
    });
  }

  const scenarios = [
    { label: "standard_no_exam", srsPreset: "standard", examDate: "" },
    { label: "cram_no_exam", srsPreset: "cram", examDate: "" },
    { label: "standard_exam_5d", srsPreset: "standard", examDate: "2027-01-15" },
    { label: "standard_exam_100d", srsPreset: "standard", examDate: "2027-04-20" },
    { label: "examDate_10d", srsPreset: "examDate", examDate: "2027-01-20" },
    { label: "examDate_2d", srsPreset: "examDate", examDate: "2027-01-12" },
    { label: "examDate_past", srsPreset: "examDate", examDate: "2027-01-01" },
    { label: "examDate_invalid", srsPreset: "examDate", examDate: "2027-02-30" },
  ];

  for (const s of scenarios) {
    for (let streak = 0; streak <= 4; streak += 1) {
      const input = {
        correctStreak: streak,
        intervalDays: 0,
        lastReviewedAt: 0,
        nextReviewAt: 0,
        wrongResolved: false,
        examCompressed: false,
      };
      cases.push({
        name: `mastered_${s.label}_from_streak_${streak}`,
        input,
        outcome: "mastered",
        srsPreset: s.srsPreset,
        examDate: s.examDate,
        now,
        expected: scheduleNextReview(input, "mastered", {
          now,
          srsPreset: s.srsPreset,
          examDate: s.examDate,
        }),
      });
    }
  }

  return {
    schemaVersion: 1,
    timeZone: "UTC",
    cases,
  };
}

mkdirSync(FIXTURES_DIR, { recursive: true });

const syncFixtures = buildSyncMergeFixtures();
const srsFixtures = buildSRSSchedulerFixtures();

writeFileSync(
  path.join(FIXTURES_DIR, "sync-merge-fixtures.json"),
  JSON.stringify(syncFixtures, null, 2) + "\n",
  "utf8",
);
writeFileSync(
  path.join(FIXTURES_DIR, "srs-scheduler-fixtures.json"),
  JSON.stringify(srsFixtures, null, 2) + "\n",
  "utf8",
);

console.log(
  `OK: exported ${syncFixtures.mergeRecordCases.length} record / ${syncFixtures.mergeExamHistoryCases.length} exam / ${syncFixtures.mergeMemoriesCases.length} memory sync fixtures and ${srsFixtures.cases.length} SRS fixtures -> ${FIXTURES_DIR}`,
);
