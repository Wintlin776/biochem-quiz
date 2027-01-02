// Shared deterministic sync merge helpers for browser (classic script) and
// Node / Cloudflare Pages Functions (CommonJS / ESM default import).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  } else if (root && typeof root === "object") {
    root.SyncMerge = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MAX_TAGS_PER_QUESTION = 10;
  const MAX_TAG_LENGTH = 24;

  function tsOf(obj) {
    if (!obj || typeof obj !== "object") return 0;
    return Number(obj.updatedAt || obj.lastReviewedAt || 0) || 0;
  }

  function normalizeTagName(raw) {
    if (typeof raw !== "string") return "";
    const cleaned = raw.trim().replace(/\s+/g, " ").slice(0, MAX_TAG_LENGTH);
    if (!cleaned || Object.hasOwn(Object.prototype, cleaned)) return "";
    return cleaned;
  }

  function extractTagMeta(rec) {
    const out = Object.create(null);
    if (!rec || typeof rec !== "object") return out;
    const fallbackTs = tsOf(rec);
    if (rec.tagMeta && typeof rec.tagMeta === "object" && !Array.isArray(rec.tagMeta)) {
      for (const [rawKey, val] of Object.entries(rec.tagMeta)) {
        const tag = normalizeTagName(rawKey);
        if (!tag || !val || typeof val !== "object") continue;
        const ts = Number(val.ts) || 0;
        const active = Boolean(val.active);
        const prev = out[tag];
        if (!prev || ts > prev.ts || (ts === prev.ts && active && !prev.active)) {
          out[tag] = { active, ts };
        }
      }
    }
    if (Array.isArray(rec.tags)) {
      for (const rawTag of rec.tags) {
        const tag = normalizeTagName(rawTag);
        if (!tag) continue;
        if (!out[tag]) {
          out[tag] = { active: true, ts: fallbackTs };
        }
      }
    }
    return out;
  }

  function mergeTagMeta(a, b) {
    const ma = extractTagMeta(a);
    const mb = extractTagMeta(b);
    const keys = new Set([...Object.keys(ma), ...Object.keys(mb)]);
    if (!keys.size) return { tags: null, tagMeta: null, maxTs: 0 };

    const mergedMeta = Object.create(null);
    let maxTs = 0;
    for (const tag of [...keys].sort()) {
      const ea = ma[tag];
      const eb = mb[tag];
      let chosen;
      if (!ea) chosen = eb;
      else if (!eb) chosen = ea;
      else if (eb.ts > ea.ts) chosen = eb;
      else if (ea.ts > eb.ts) chosen = ea;
      else chosen = { active: Boolean(ea.active || eb.active), ts: ea.ts };
      mergedMeta[tag] = { active: Boolean(chosen.active), ts: Number(chosen.ts) || 0 };
      if (mergedMeta[tag].ts > maxTs) maxTs = mergedMeta[tag].ts;
    }

    let activeEntries = Object.entries(mergedMeta).filter(([, v]) => v.active);
    if (activeEntries.length > MAX_TAGS_PER_QUESTION) {
      activeEntries.sort((x, y) => (y[1].ts - x[1].ts) || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
      const keep = new Set(activeEntries.slice(0, MAX_TAGS_PER_QUESTION).map(([k]) => k));
      for (const [k, v] of activeEntries) {
        if (!keep.has(k)) mergedMeta[k] = { active: false, ts: v.ts };
      }
      activeEntries = activeEntries.filter(([k]) => keep.has(k));
    }

    const tags = activeEntries.map(([k]) => k).sort();
    const plainMeta = {};
    for (const k of Object.keys(mergedMeta).sort()) {
      plainMeta[k] = mergedMeta[k];
    }
    return { tags, tagMeta: plainMeta, maxTs };
  }

  function mergeRecord(a, b) {
    if (!a) return b;
    if (!b) return a;
    const ta = tsOf(a);
    const tb = tsOf(b);
    const newer = tb >= ta ? b : a;
    const older = tb >= ta ? a : b;
    const merged = Object.assign({}, older, newer);

    // Preserve non-empty note if only one side has one and timestamps don't show an explicit newer clear
    const newerNote = typeof newer.note === "string" ? newer.note : "";
    const olderNote = typeof older.note === "string" ? older.note : "";
    if (!newerNote.trim() && olderNote.trim() && (!newer.updatedAt || older.updatedAt === newer.updatedAt || tb === ta)) {
      merged.note = olderNote;
    }

    // Deterministic per-tag LWW set merging (preserves tombstones to prevent tag resurrection)
    const tagMerged = mergeTagMeta(a, b);
    if (tagMerged.tagMeta) {
      merged.tags = tagMerged.tags;
      merged.tagMeta = tagMerged.tagMeta;
    }

    // Keep highest attempts / wrongCount defensively when merging concurrent offline edits
    merged.attempts = Math.max(Number(a.attempts) || 0, Number(b.attempts) || 0);
    merged.wrongCount = Math.max(Number(a.wrongCount) || 0, Number(b.wrongCount) || 0);
    merged.updatedAt = Math.max(ta, tb, tagMerged.maxTs);
    return merged;
  }

  function mergeRecords(existingRecords, incomingRecords) {
    const a = existingRecords && typeof existingRecords === "object" && !Array.isArray(existingRecords)
      ? existingRecords
      : {};
    const b = incomingRecords && typeof incomingRecords === "object" && !Array.isArray(incomingRecords)
      ? incomingRecords
      : {};
    const merged = Object.create(null);
    const allIds = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const id of allIds) {
      merged[id] = mergeRecord(a[id], b[id]);
    }
    return merged;
  }

  function mergeExamHistory(existingExams, incomingExams, limit = 20) {
    const examMap = new Map();
    const listA = Array.isArray(existingExams) ? existingExams : [];
    const listB = Array.isArray(incomingExams) ? incomingExams : [];
    for (const item of [...listA, ...listB]) {
      if (item && typeof item === "object" && item.date) {
        const prev = examMap.get(item.date);
        if (!prev) {
          examMap.set(item.date, item);
        } else {
          const prevPending = Number(prev.pendingSelfGrade) || 0;
          const nextPending = Number(item.pendingSelfGrade) || 0;
          examMap.set(item.date, nextPending <= prevPending ? { ...prev, ...item } : { ...item, ...prev });
        }
      }
    }
    return Array.from(examMap.values())
      .sort((x, y) => (Number(y.date) || 0) - (Number(x.date) || 0))
      .slice(0, limit);
  }

  const GLOBAL_PREF_KEYS = [
    "theme",
    "fontSize",
    "autoNext",
    "autoNextDelayMs",
    "shuffleQuestions",
    "shuffleOptions",
    "keyboardShortcuts",
  ];

  function resolveScopedPrefsTs(raw, field, legacyTs) {
    if (raw && Object.prototype.hasOwnProperty.call(raw, field) && raw[field] !== undefined && raw[field] !== null) {
      return Number(raw[field]) || 0;
    }
    return legacyTs;
  }

  function mergePrefsObjects(existingPrefs, incomingPrefs, useIncomingGlobal, useIncomingCourse) {
    const baseCourse = useIncomingCourse ? incomingPrefs : existingPrefs;
    const baseGlobal = useIncomingGlobal ? incomingPrefs : existingPrefs;
    const merged = Object.assign({}, baseCourse);
    if (useIncomingGlobal !== useIncomingCourse) {
      for (const key of GLOBAL_PREF_KEYS) {
        if (Object.prototype.hasOwnProperty.call(baseGlobal, key)) {
          merged[key] = baseGlobal[key];
        } else {
          delete merged[key];
        }
      }
    }
    return merged;
  }

  function mergeMemories(existingRaw, incomingRaw, options = {}) {
    const existing = existingRaw && typeof existingRaw === "object" ? existingRaw : {};
    const incoming = incomingRaw && typeof incomingRaw === "object" ? incomingRaw : {};
    const existingUpdatedAt = Number(existing.updatedAt) || 0;
    const incomingUpdatedAt = Number(incoming.updatedAt) || 0;
    const existingPrefsUpdatedAt = Number(existing.prefsUpdatedAt) || 0;
    const incomingPrefsUpdatedAt = Number(incoming.prefsUpdatedAt) || 0;
    const existingGlobalPrefsUpdatedAt = resolveScopedPrefsTs(existing, "globalPrefsUpdatedAt", existingPrefsUpdatedAt);
    const incomingGlobalPrefsUpdatedAt = resolveScopedPrefsTs(incoming, "globalPrefsUpdatedAt", incomingPrefsUpdatedAt);
    const existingCoursePrefsUpdatedAt = resolveScopedPrefsTs(existing, "coursePrefsUpdatedAt", existingPrefsUpdatedAt);
    const incomingCoursePrefsUpdatedAt = resolveScopedPrefsTs(incoming, "coursePrefsUpdatedAt", incomingPrefsUpdatedAt);
    const existingSessionUpdatedAt = Number(existing.sessionUpdatedAt) || 0;
    const incomingSessionUpdatedAt = Number(incoming.sessionUpdatedAt) || 0;
    const minUpdatedAt = Number(options.minUpdatedAt) || 0;

    const useIncomingGlobalPrefs = incomingGlobalPrefsUpdatedAt > existingGlobalPrefsUpdatedAt;
    const useIncomingCoursePrefs = incomingCoursePrefsUpdatedAt > existingCoursePrefsUpdatedAt;
    const useIncomingSession = incomingSessionUpdatedAt > existingSessionUpdatedAt;

    const existingPrefs = existing.prefs && typeof existing.prefs === "object" && !Array.isArray(existing.prefs)
      ? existing.prefs
      : {};
    const incomingPrefs = incoming.prefs && typeof incoming.prefs === "object" && !Array.isArray(incoming.prefs)
      ? incoming.prefs
      : {};

    const mergedGlobalPrefsUpdatedAt = Math.max(existingGlobalPrefsUpdatedAt, incomingGlobalPrefsUpdatedAt);
    const mergedCoursePrefsUpdatedAt = Math.max(existingCoursePrefsUpdatedAt, incomingCoursePrefsUpdatedAt);
    const mergedPrefsUpdatedAt = Math.max(
      existingPrefsUpdatedAt,
      incomingPrefsUpdatedAt,
      mergedGlobalPrefsUpdatedAt,
      mergedCoursePrefsUpdatedAt
    );

    return {
      version: 1,
      updatedAt: Math.max(minUpdatedAt, existingUpdatedAt, incomingUpdatedAt),
      prefsUpdatedAt: mergedPrefsUpdatedAt,
      globalPrefsUpdatedAt: mergedGlobalPrefsUpdatedAt,
      coursePrefsUpdatedAt: mergedCoursePrefsUpdatedAt,
      sessionUpdatedAt: Math.max(existingSessionUpdatedAt, incomingSessionUpdatedAt),
      records: mergeRecords(existing.records, incoming.records),
      prefs: mergePrefsObjects(existingPrefs, incomingPrefs, useIncomingGlobalPrefs, useIncomingCoursePrefs),
      lastSession: useIncomingSession
        ? (incoming.lastSession && typeof incoming.lastSession === "object" && !Array.isArray(incoming.lastSession) ? incoming.lastSession : {})
        : (existing.lastSession && typeof existing.lastSession === "object" && !Array.isArray(existing.lastSession) ? existing.lastSession : {}),
      examHistory: mergeExamHistory(existing.examHistory, incoming.examHistory),
    };
  }

  return {
    MAX_TAGS_PER_QUESTION,
    MAX_TAG_LENGTH,
    GLOBAL_PREF_KEYS,
    tsOf,
    normalizeTagName,
    extractTagMeta,
    mergeTagMeta,
    mergeRecord,
    mergeRecords,
    mergeExamHistory,
    mergeMemories,
  };
});
