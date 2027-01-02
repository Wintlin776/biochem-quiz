/* Shared progress backup, validation, and timestamp-aware merge helpers.
 * Loaded by index.html, all five course pages, and histology/microscopy/index.html.
 * Runs 100% client-side with full offline file:// compatibility.
 */
(function (root) {
  "use strict";

  const BUNDLE_VERSION = 2;
  const MAX_TAGS_PER_QUESTION = 10;
  const MAX_TAG_LENGTH = 24;
  const DEFAULT_COURSE_KEYS = ["biochem", "histology", "immunology", "mayuan", "anatomy"];
  const MICROSCOPY_KEYS = Object.freeze({
    light: "histology-light-microscope-v1",
    electron: "histology-em-microscope-v1",
  });
  const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function isSafeKey(key) {
    return typeof key === "string" && key.length > 0 && !FORBIDDEN_KEYS.has(key) && !Object.hasOwn(Object.prototype, key);
  }

  function getKnownCourseKeys(courses) {
    const map = isPlainObject(courses)
      ? courses
      : (root && isPlainObject(root.QuizCourses) ? root.QuizCourses : null);
    if (map) {
      const keys = Object.keys(map).filter(isSafeKey);
      if (keys.length) return keys;
    }
    return DEFAULT_COURSE_KEYS.slice();
  }

  function defaultMemory() {
    return {
      version: 1,
      updatedAt: 0,
      prefsUpdatedAt: 0,
      sessionUpdatedAt: 0,
      records: {},
      prefs: {
        theme: "dark",
        showEnglish: true,
        autoNext: false,
        keyboardShortcuts: true,
        chapterTags: {},
      },
      lastSession: {
        mode: "practice",
        chapter: 1,
        typeFilter: "all",
        statusFilter: "all",
        questionId: null,
      },
      examHistory: [],
    };
  }

  // Merge helpers matching functions/_lib/sync.js
  function recTs(obj) {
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
    const fallbackTs = recTs(rec);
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
    const ta = recTs(a);
    const tb = recTs(b);
    const newer = tb >= ta ? b : a;
    const older = tb >= ta ? a : b;
    const merged = Object.assign({}, older, newer);
    const newerNote = typeof newer.note === "string" ? newer.note : "";
    const olderNote = typeof older.note === "string" ? older.note : "";
    if (!newerNote.trim() && olderNote.trim() && (!newer.updatedAt || older.updatedAt === newer.updatedAt || tb === ta)) {
      merged.note = olderNote;
    }
    const tagMerged = mergeTagMeta(a, b);
    if (tagMerged.tagMeta) {
      merged.tags = tagMerged.tags;
      merged.tagMeta = tagMerged.tagMeta;
    }
    merged.attempts = Math.max(Number(a.attempts) || 0, Number(b.attempts) || 0);
    merged.wrongCount = Math.max(Number(a.wrongCount) || 0, Number(b.wrongCount) || 0);
    merged.updatedAt = Math.max(ta, tb, tagMerged.maxTs);
    return merged;
  }

  function mergeMemories(localMem, remoteMem) {
    const base = defaultMemory();
    const loc = Object.assign({}, base, localMem || {});
    const rem = Object.assign({}, base, remoteMem || {});
    const mergedRecords = {};
    const ids = new Set([
      ...Object.keys(loc.records || {}),
      ...Object.keys(rem.records || {}),
    ]);
    ids.forEach(id => {
      if (!isSafeKey(id)) return;
      mergedRecords[id] = mergeRecord((loc.records || {})[id], (rem.records || {})[id]);
    });
    const examMap = new Map();
    [...(loc.examHistory || []), ...(rem.examHistory || [])].forEach(it => {
      if (it && typeof it === "object" && it.date) {
        const prev = examMap.get(it.date);
        if (!prev) {
          examMap.set(it.date, it);
        } else {
          const prevPending = Number(prev.pendingSelfGrade) || 0;
          const nextPending = Number(it.pendingSelfGrade) || 0;
          examMap.set(it.date, nextPending <= prevPending ? { ...prev, ...it } : { ...it, ...prev });
        }
      }
    });
    const examHistory = Array.from(examMap.values())
      .sort((x, y) => (Number(y.date) || 0) - (Number(x.date) || 0))
      .slice(0, 20);
    const useRemPrefs = (Number(rem.prefsUpdatedAt) || 0) > (Number(loc.prefsUpdatedAt) || 0);
    const useRemSession = (Number(rem.sessionUpdatedAt) || 0) > (Number(loc.sessionUpdatedAt) || 0);
    const mergedPrefs = Object.assign({}, base.prefs, useRemPrefs ? rem.prefs : loc.prefs);
    mergedPrefs.chapterTags = mergedPrefs.chapterTags && typeof mergedPrefs.chapterTags === "object" && !Array.isArray(mergedPrefs.chapterTags)
      ? mergedPrefs.chapterTags
      : {};
    mergedPrefs.keyboardShortcuts = typeof mergedPrefs.keyboardShortcuts === "boolean"
      ? mergedPrefs.keyboardShortcuts
      : true;
    return {
      version: 1,
      updatedAt: Math.max(Number(loc.updatedAt) || 0, Number(rem.updatedAt) || 0),
      prefsUpdatedAt: Math.max(Number(loc.prefsUpdatedAt) || 0, Number(rem.prefsUpdatedAt) || 0),
      sessionUpdatedAt: Math.max(Number(loc.sessionUpdatedAt) || 0, Number(rem.sessionUpdatedAt) || 0),
      records: mergedRecords,
      prefs: mergedPrefs,
      lastSession: Object.assign({}, base.lastSession, useRemSession ? rem.lastSession : loc.lastSession),
      examHistory,
    };
  }

  function sanitizeMemoryPayload(raw, { strict = false } = {}) {
    if (!isPlainObject(raw)) {
      if (strict) throw new Error("学科进度数据结构无效，缺少有效的记录对象。");
      return defaultMemory();
    }
    if (!isPlainObject(raw.records)) {
      if (strict) throw new Error("学科进度数据结构无效，缺少有效的 records 对象。");
      return defaultMemory();
    }
    const base = defaultMemory();
    const cleanRecords = {};
    for (const [qid, rec] of Object.entries(raw.records)) {
      if (!isSafeKey(qid)) continue;
      if (!isPlainObject(rec)) {
        if (strict) throw new Error(`题目记录格式无效（${qid}）。`);
        continue;
      }
      cleanRecords[qid] = Object.assign({}, rec);
    }
    const rawPrefs = isPlainObject(raw.prefs) ? raw.prefs : {};
    const cleanChapterTags = {};
    if (isPlainObject(rawPrefs.chapterTags)) {
      for (const [k, v] of Object.entries(rawPrefs.chapterTags)) {
        if (isSafeKey(k)) cleanChapterTags[k] = v;
      }
    }
    const cleanPrefs = Object.assign({}, base.prefs, rawPrefs, {
      chapterTags: cleanChapterTags,
      keyboardShortcuts: typeof rawPrefs.keyboardShortcuts === "boolean"
        ? rawPrefs.keyboardShortcuts
        : true,
    });
    const cleanLastSession = isPlainObject(raw.lastSession)
      ? Object.assign({}, base.lastSession, raw.lastSession)
      : base.lastSession;
    const cleanExamHistory = Array.isArray(raw.examHistory)
      ? raw.examHistory.filter(it => isPlainObject(it) && it.date).slice(0, 20)
      : [];
    return {
      version: 1,
      updatedAt: Number(raw.updatedAt) || 0,
      prefsUpdatedAt: Number(raw.prefsUpdatedAt) || 0,
      sessionUpdatedAt: Number(raw.sessionUpdatedAt) || 0,
      records: cleanRecords,
      prefs: cleanPrefs,
      lastSession: cleanLastSession,
      examHistory: cleanExamHistory,
    };
  }

  function sanitizeMicroscopyGrades(raw, { strict = false } = {}) {
    if (!isPlainObject(raw)) {
      if (strict) throw new Error("标本识图成绩格式无效，应为键值对对象。");
      return {};
    }
    const clean = {};
    for (const [slideId, grade] of Object.entries(raw)) {
      if (!isSafeKey(slideId)) {
        if (strict) throw new Error("标本识图成绩包含无效的切片编号。");
        continue;
      }
      if (grade !== "right" && grade !== "wrong") {
        if (strict) throw new Error(`标本识图成绩包含无效状态（${slideId}），仅支持 right 或 wrong。`);
        continue;
      }
      clean[slideId] = grade;
    }
    return clean;
  }

  function mergeMicroscopyGrades(localGrades, incomingGrades) {
    const merged = sanitizeMicroscopyGrades(localGrades, { strict: false });
    const incoming = sanitizeMicroscopyGrades(incomingGrades, { strict: false });
    for (const [slideId, grade] of Object.entries(incoming)) {
      merged[slideId] = grade;
    }
    return merged;
  }

  function getStorage(storage) {
    if (storage) return storage;
    try {
      return root && root.localStorage ? root.localStorage : null;
    } catch {
      return null;
    }
  }

  function readJsonKey(key, storage) {
    const store = getStorage(storage);
    if (!store) return null;
    try {
      const raw = store.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function readCourseMemory(courseKey, storage) {
    const rawMem = readJsonKey(`${courseKey}_quiz_memory_v1`, storage);
    const mem = sanitizeMemoryPayload(rawMem, { strict: false });
    const rawSess = readJsonKey(`${courseKey}_quiz_session_v1`, storage);
    if (isPlainObject(rawSess) && isPlainObject(rawSess.lastSession)) {
      const sessTs = Number(rawSess.sessionUpdatedAt) || 0;
      if (sessTs > mem.sessionUpdatedAt) {
        mem.lastSession = Object.assign({}, defaultMemory().lastSession, rawSess.lastSession);
        mem.sessionUpdatedAt = sessTs;
      }
    }
    return mem;
  }

  function readMicroscopyGrades(storage) {
    return {
      light: sanitizeMicroscopyGrades(readJsonKey(MICROSCOPY_KEYS.light, storage), { strict: false }),
      electron: sanitizeMicroscopyGrades(readJsonKey(MICROSCOPY_KEYS.electron, storage), { strict: false }),
    };
  }

  function writeMicroscopyGrades(incoming, { mode = "merge", storage } = {}) {
    const store = getStorage(storage);
    const result = {};
    for (const deck of ["light", "electron"]) {
      if (!incoming || incoming[deck] == null) continue;
      const cleanIncoming = sanitizeMicroscopyGrades(incoming[deck], { strict: true });
      const next = mode === "overwrite"
        ? cleanIncoming
        : mergeMicroscopyGrades(readJsonKey(MICROSCOPY_KEYS[deck], store), cleanIncoming);
      if (store) {
        try {
          store.setItem(MICROSCOPY_KEYS[deck], JSON.stringify(next));
        } catch {}
      }
      result[deck] = next;
    }
    return result;
  }

  function buildAllCourseBundle({ courses, storage, exportedAt } = {}) {
    const keys = getKnownCourseKeys(courses);
    const coursesPayload = {};
    for (const key of keys) {
      coursesPayload[key] = readCourseMemory(key, storage);
    }
    return {
      bundleVersion: BUNDLE_VERSION,
      exportedAt: exportedAt || new Date().toISOString(),
      courses: coursesPayload,
      microscopy: readMicroscopyGrades(storage),
    };
  }

  function buildMicroscopyBackup({ storage, exportedAt } = {}) {
    return {
      bundleVersion: BUNDLE_VERSION,
      scope: "microscopy",
      exportedAt: exportedAt || new Date().toISOString(),
      courses: {},
      microscopy: readMicroscopyGrades(storage),
    };
  }

  function getLocalSummary({ courses, storage } = {}) {
    const keys = getKnownCourseKeys(courses);
    const courseCounts = {};
    let totalRecords = 0;
    for (const key of keys) {
      const mem = readCourseMemory(key, storage);
      const count = Object.keys(mem.records || {}).length;
      courseCounts[key] = count;
      totalRecords += count;
    }
    const micro = readMicroscopyGrades(storage);
    const lightCount = Object.keys(micro.light).length;
    const electronCount = Object.keys(micro.electron).length;
    return {
      courseKeys: keys,
      courseCount: keys.length,
      courseCounts,
      totalRecords,
      lightCount,
      electronCount,
      microscopyTotal: lightCount + electronCount,
    };
  }

  function parseBackupPayload(rawInput, { courses } = {}) {
    let parsed = rawInput;
    if (typeof rawInput === "string") {
      try {
        parsed = JSON.parse(rawInput);
      } catch {
        throw new Error("JSON 文件格式无法解析，请检查备份文件是否完整。");
      }
    }
    if (!isPlainObject(parsed)) {
      throw new Error("备份文件格式无效，顶层内容必须为 JSON 对象。");
    }

    const knownKeys = new Set(getKnownCourseKeys(courses));

    // Format 1: Version 2 all-course / microscopy bundle
    if ("bundleVersion" in parsed) {
      if (parsed.bundleVersion !== BUNDLE_VERSION) {
        throw new Error(`不支持的备份包版本（bundleVersion: ${String(parsed.bundleVersion)}）。`);
      }
      const coursesOut = {};
      const courseCounts = {};
      let totalRecords = 0;
      if (parsed.courses !== undefined) {
        if (!isPlainObject(parsed.courses)) {
          throw new Error("全科备份的 courses 字段格式无效。");
        }
        for (const [courseKey, courseMem] of Object.entries(parsed.courses)) {
          if (!isSafeKey(courseKey) || !knownKeys.has(courseKey)) {
            throw new Error(`备份文件包含未知学科标识：${courseKey}`);
          }
          const sanitized = sanitizeMemoryPayload(courseMem, { strict: true });
          coursesOut[courseKey] = sanitized;
          const cnt = Object.keys(sanitized.records).length;
          courseCounts[courseKey] = cnt;
          totalRecords += cnt;
        }
      }

      const microOut = { light: null, electron: null };
      let lightCount = 0;
      let electronCount = 0;
      if (parsed.microscopy !== undefined) {
        if (!isPlainObject(parsed.microscopy)) {
          throw new Error("全科备份的 microscopy 字段格式无效。");
        }
        for (const [deck, deckGrades] of Object.entries(parsed.microscopy)) {
          if (deck !== "light" && deck !== "electron") {
            throw new Error(`备份文件包含未知的标本识图类型：${deck}`);
          }
          if (deckGrades === null || deckGrades === undefined) continue;
          const cleanGrades = sanitizeMicroscopyGrades(deckGrades, { strict: true });
          microOut[deck] = cleanGrades;
          if (deck === "light") lightCount = Object.keys(cleanGrades).length;
          if (deck === "electron") electronCount = Object.keys(cleanGrades).length;
        }
      }

      const courseKeys = Object.keys(coursesOut);
      const hasMicroscopy = microOut.light !== null || microOut.electron !== null;
      if (!courseKeys.length && !hasMicroscopy) {
        throw new Error("备份文件中未检测到有效的学科进度或标本识图记录。");
      }

      return {
        format: "v2",
        bundleVersion: BUNDLE_VERSION,
        exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : "",
        courses: coursesOut,
        microscopy: microOut,
        courseKeys,
        hasMicroscopy,
        summary: {
          courseCounts,
          totalRecords,
          lightCount,
          electronCount,
          microscopyTotal: lightCount + electronCount,
        },
      };
    }

    // Format 2: Legacy v1 single-course JSON backup
    if (isPlainObject(parsed.records)) {
      const courseKey = typeof parsed.course === "string" && parsed.course.trim()
        ? parsed.course.trim()
        : "biochem";
      if (!isSafeKey(courseKey) || !knownKeys.has(courseKey)) {
        throw new Error(`备份文件包含未知学科标识：${courseKey}`);
      }
      const sanitized = sanitizeMemoryPayload(parsed, { strict: true });
      const count = Object.keys(sanitized.records).length;
      return {
        format: "v1",
        bundleVersion: 1,
        exportedAt: "",
        course: courseKey,
        courses: { [courseKey]: sanitized },
        microscopy: { light: null, electron: null },
        courseKeys: [courseKey],
        hasMicroscopy: false,
        summary: {
          courseCounts: { [courseKey]: count },
          totalRecords: count,
          lightCount: 0,
          electronCount: 0,
          microscopyTotal: 0,
        },
      };
    }

    throw new Error("无法识别的备份文件格式，请选择本应用导出的全科或单科 JSON 备份文件。");
  }

  function formatDateStamp(date) {
    const d = date instanceof Date ? date : new Date();
    return d.toISOString().slice(0, 10);
  }

  function downloadJsonFile(filename, data) {
    const text = JSON.stringify(data, null, 2);
    const blob = new Blob([text], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return text;
  }

  const api = {
    BUNDLE_VERSION,
    MAX_TAGS_PER_QUESTION,
    MAX_TAG_LENGTH,
    MICROSCOPY_KEYS,
    defaultMemory,
    recTs,
    normalizeTagName,
    extractTagMeta,
    mergeTagMeta,
    mergeRecord,
    mergeMemories,
    sanitizeMemoryPayload,
    sanitizeMicroscopyGrades,
    mergeMicroscopyGrades,
    getKnownCourseKeys,
    readCourseMemory,
    readMicroscopyGrades,
    writeMicroscopyGrades,
    buildAllCourseBundle,
    buildMicroscopyBackup,
    getLocalSummary,
    parseBackupPayload,
    formatDateStamp,
    downloadJsonFile,
  };

  if (root) {
    root.QuizProgressBackup = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
