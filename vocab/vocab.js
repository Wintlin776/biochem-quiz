(function () {
  "use strict";

  function buildSpellModel(word) {
    const tokens = String(word || "").trim().split(/\s+/).filter(Boolean);
    const words = [];
    const blanks = [];
    let slotIdx = 0;

    tokens.forEach((token, wordIdx) => {
      const items = [];
      let sawLetter = false;
      let hintLower = "";
      let firstBlankInWord = true;

      for (const ch of token) {
        if (/[A-Za-z]/.test(ch)) {
          if (!sawLetter) {
            sawLetter = true;
            hintLower = ch.toLowerCase();
            items.push({ kind: "hint", ch, expectedLower: hintLower, wordIdx });
          } else {
            const blank = {
              kind: "blank",
              expected: ch,
              expectedLower: ch.toLowerCase(),
              slotIdx,
              wordIdx,
              hintLower,
              isWordFirstBlank: firstBlankInWord,
            };
            firstBlankInWord = false;
            items.push(blank);
            blanks.push(blank);
            slotIdx += 1;
          }
        } else {
          items.push({ kind: "sep", ch, wordIdx });
        }
      }
      words.push(items);
    });

    return { raw: String(word || ""), words, blanks };
  }

  function composeSpellAnswer(model, chars) {
    const arr = Array.isArray(chars) ? chars : [];
    return model.words
      .map((items) =>
        items
          .map((item) => {
            if (item.kind === "blank") return arr[item.slotIdx] || "";
            return item.ch;
          })
          .join(""),
      )
      .join(" ");
  }

  function extractPastedBlanks(model, rawText) {
    const cleaned = String(rawText || "")
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/\u3000/g, " ")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();

    const pastedTokens = cleaned.split(/\s+/).filter(Boolean);
    if (pastedTokens.length === model.words.length) {
      const allMatchHints = model.words.every((items, idx) => {
        const hint = items.find((it) => it.kind === "hint");
        if (!hint) return true;
        const letters = pastedTokens[idx].replace(/[^A-Za-z]/g, "");
        return letters.length > 0 && letters[0].toLowerCase() === hint.expectedLower;
      });
      if (allMatchHints) {
        const out = [];
        model.words.forEach((items, idx) => {
          const hasHint = items.some((it) => it.kind === "hint");
          const letters = pastedTokens[idx].replace(/[^A-Za-z]/g, "");
          const rest = hasHint ? letters.slice(1) : letters;
          for (const ch of rest) {
            if (out.length < model.blanks.length) out.push(ch);
          }
        });
        return out;
      }
    }

    const lettersOnly = cleaned.replace(/[^A-Za-z]/g, "");
    return lettersOnly.slice(0, model.blanks.length).split("");
  }

  function isImeComposingEvent(ev, isComposingFlag) {
    return Boolean(isComposingFlag || (ev && (ev.isComposing || ev.keyCode === 229)));
  }

  function applySpellInput(model, prevChars, prevHintConsumed, rawInputValue) {
    const prev = Array.isArray(prevChars) ? prevChars.slice(0, model.blanks.length) : [];
    const prevStr = prev.join("");
    const hintConsumed = Object.assign({}, prevHintConsumed || {});
    const val = String(rawInputValue == null ? "" : rawInputValue)
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/\u3000/g, " ")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    const resetHintsFromIndex = (slotIndex) => {
      const activeBlank = model.blanks[slotIndex];
      const activeWordIdx = activeBlank ? activeBlank.wordIdx : model.words.length;
      Object.keys(hintConsumed).forEach((k) => {
        if (Number(k) >= activeWordIdx) delete hintConsumed[k];
      });
    };

    // Deletion from end (Backspace or tail selection delete)
    if (val.length < prevStr.length && prevStr.startsWith(val)) {
      const next = val.replace(/[^A-Za-z]/g, "").slice(0, model.blanks.length).split("");
      resetHintsFromIndex(next.length);
      return { chars: next, hintConsumed, pulsedWordIdx: -1, changedIndex: -1, caretIndex: next.length };
    }

    // Single-character or short incremental append at end
    if (val.startsWith(prevStr)) {
      const added = val.slice(prevStr.length);
      if (added.length === 1) {
        const ch = added;
        if (!/[A-Za-z]/.test(ch)) {
          return { chars: prev, hintConsumed, pulsedWordIdx: -1, changedIndex: -1, caretIndex: prev.length };
        }
        const nextBlank = model.blanks[prev.length];
        if (!nextBlank) {
          return { chars: prev, hintConsumed, pulsedWordIdx: -1, changedIndex: -1, caretIndex: prev.length };
        }
        const lower = ch.toLowerCase();
        if (
          nextBlank.isWordFirstBlank &&
          lower === nextBlank.hintLower &&
          lower !== nextBlank.expectedLower &&
          !hintConsumed[nextBlank.wordIdx]
        ) {
          hintConsumed[nextBlank.wordIdx] = true;
          return { chars: prev, hintConsumed, pulsedWordIdx: nextBlank.wordIdx, changedIndex: -1, caretIndex: prev.length };
        }
        const next = prev.concat(ch);
        return { chars: next, hintConsumed, pulsedWordIdx: -1, changedIndex: next.length - 1, caretIndex: next.length };
      }

      if (added.length > 1) {
        // Multi-character paste or swipe input
        const fullExtract = prev.length === 0 ? extractPastedBlanks(model, added) : null;
        if (fullExtract && fullExtract.length > 0) {
          const capped = fullExtract.slice(0, model.blanks.length);
          return {
            chars: capped,
            hintConsumed,
            pulsedWordIdx: -1,
            changedIndex: capped.length - 1,
            caretIndex: capped.length,
          };
        }
        const next = prev.slice();
        for (const ch of added) {
          if (!/[A-Za-z]/.test(ch)) continue;
          const slot = model.blanks[next.length];
          if (!slot) break;
          const lower = ch.toLowerCase();
          if (
            slot.isWordFirstBlank &&
            lower === slot.hintLower &&
            lower !== slot.expectedLower &&
            !hintConsumed[slot.wordIdx]
          ) {
            hintConsumed[slot.wordIdx] = true;
            continue;
          }
          next.push(ch);
        }
        return {
          chars: next,
          hintConsumed,
          pulsedWordIdx: -1,
          changedIndex: next.length > prev.length ? next.length - 1 : -1,
          caretIndex: next.length,
        };
      }
      return { chars: prev, hintConsumed, pulsedWordIdx: -1, changedIndex: -1, caretIndex: prev.length };
    }

    // Mid-string insertion, deletion, or single-slot replacement via common prefix/suffix diff
    if (prevStr.length > 0) {
      let prefix = 0;
      const minLen = Math.min(prevStr.length, val.length);
      while (prefix < minLen && prevStr[prefix] === val[prefix]) {
        prefix += 1;
      }

      let suffix = 0;
      while (
        suffix < prevStr.length - prefix &&
        suffix < val.length - prefix &&
        prevStr[prevStr.length - 1 - suffix] === val[val.length - 1 - suffix]
      ) {
        suffix += 1;
      }

      const removedLen = prevStr.length - prefix - suffix;
      const inserted = val.slice(prefix, val.length - suffix);
      const hasCommonAnchor = prefix > 0 || suffix > 0;
      const isSingleCharReplace = prevStr.length === 1 && val.length === 1;

      if (hasCommonAnchor || isSingleCharReplace) {
        // Mid-string deletion
        if (removedLen > 0 && inserted.length === 0) {
          const next = prev.slice(0, prefix).concat(prev.slice(prev.length - suffix));
          resetHintsFromIndex(prefix);
          return { chars: next, hintConsumed, pulsedWordIdx: -1, changedIndex: -1, caretIndex: prefix };
        }

        // Mid-string insertion or single-slot / short replacement
        const cleanInserted = inserted.replace(/[^A-Za-z]/g, "");
        const wouldOverflowAsMultiChar =
          cleanInserted.length > 1 && prev.length - removedLen + cleanInserted.length > model.blanks.length;

        if (!wouldOverflowAsMultiChar) {
          if (!cleanInserted) {
            return { chars: prev, hintConsumed, pulsedWordIdx: -1, changedIndex: -1, caretIndex: prefix };
          }
          const insertArr = cleanInserted.split("");
          const next = prev
            .slice(0, prefix)
            .concat(insertArr, prev.slice(prev.length - suffix))
            .slice(0, model.blanks.length);
          const caretIndex = Math.min(prefix + insertArr.length, next.length);
          const changedIndex = Math.min(prefix + insertArr.length - 1, next.length - 1);
          resetHintsFromIndex(prefix);
          return { chars: next, hintConsumed, pulsedWordIdx: -1, changedIndex, caretIndex };
        }
      }
    }

    // Replaced value (e.g., select-all + paste or mobile autocorrect)
    const extracted = extractPastedBlanks(model, val).slice(0, model.blanks.length);
    return {
      chars: extracted,
      hintConsumed: {},
      pulsedWordIdx: -1,
      changedIndex: extracted.length ? extracted.length - 1 : -1,
      caretIndex: extracted.length,
    };
  }

  if (typeof window !== "undefined") {
    window.VocabSpellHelpers = {
      buildSpellModel,
      composeSpellAnswer,
      applySpellInput,
      isImeComposingEvent,
    };
  }

  const $ = (id) => document.getElementById(id);

  if (typeof document === "undefined" || typeof document.addEventListener !== "function") {
    return;
  }

  const esc = (s) =>
    window.QuizUtils && typeof window.QuizUtils.escapeHtml === "function"
      ? window.QuizUtils.escapeHtml(s)
      : String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
          ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]),
        );

  const ENTRIES = [];
  const BY_ID = Object.create(null);
  let SUBJ = {};
  let LANGS = {};
  let SUBJ_ORDER = [];
  let TOTAL_ENTRY_COUNT = 0;
  let CORE_COUNT = 0;
  let RECOG_COUNT = 0;
  let EXT_COUNT = 0;
  let SUBJ_COUNT = {};
  let TOPICS_BY_SUBJ = {};
  let SHARD_PATTERN = "data/shards/{subject}.json";

  const LOADED_SUBJECTS = new Set();
  const PENDING_SUBJECTS = new Map();
  let allLoaded = false;
  let allPending = null;
  let fallbackPending = null;
  let usedFallback = false;
  let renderToken = 0;

  function buildSubjOrder(subjObj) {
    const order = [
      "medical_english",
      "histology",
      "embryology",
      "human_anatomy",
      "immunology",
      "biochemistry",
    ].filter((k) => Object.hasOwn(subjObj, k));
    for (const k of Object.keys(subjObj)) {
      if (!order.includes(k)) order.push(k);
    }
    return order;
  }

  function indexEntries(list) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      if (!e || !e.id) continue;
      if (!Object.hasOwn(BY_ID, e.id)) {
        BY_ID[e.id] = e;
        ENTRIES.push(e);
      }
    }
  }

  function pruneStoredFavsIfAllLoaded() {
    if (!allLoaded) return;
    state.fav = state.fav.filter((id) => Object.hasOwn(BY_ID, id));
  }

  function initFromManifest(manifest) {
    SUBJ = manifest.subjects || {};
    LANGS = manifest.langs || {};
    SUBJ_ORDER = buildSubjOrder(SUBJ);
    TOTAL_ENTRY_COUNT = Number(manifest.entryCount) || 0;
    CORE_COUNT = Number(manifest.countsByTier && manifest.countsByTier.core) || 0;
    RECOG_COUNT = Number(manifest.countsByTier && manifest.countsByTier.recog) || 0;
    EXT_COUNT = Number(manifest.countsByTier && manifest.countsByTier.ext) || 0;
    SUBJ_COUNT = Object.assign({}, manifest.countsBySubject || {});
    TOPICS_BY_SUBJ = Object.assign({}, manifest.topicsBySubject || {});
    if (typeof manifest.shardPattern === "string" && manifest.shardPattern) {
      SHARD_PATTERN = manifest.shardPattern;
    }
    if (SUBJ_ORDER.length === 0) {
      allLoaded = true;
    }
  }

  function initFromFullDataset(data) {
    SUBJ = data.subjects || {};
    LANGS = data.langs || {};
    SUBJ_ORDER = buildSubjOrder(SUBJ);
    indexEntries(data.entries);
    TOTAL_ENTRY_COUNT = ENTRIES.length;
    let core = 0;
    let recog = 0;
    let ext = 0;
    const subjCounts = Object.fromEntries(SUBJ_ORDER.map((s) => [s, 0]));
    const topicSets = Object.fromEntries(SUBJ_ORDER.map((s) => [s, new Set()]));
    for (let i = 0; i < ENTRIES.length; i += 1) {
      const e = ENTRIES[i];
      const tier = e.tier || "core";
      if (tier === "core") core += 1;
      else if (tier === "recog") recog += 1;
      else if (tier === "ext") ext += 1;
      const seenSubj = new Set();
      if (e.subj && Object.hasOwn(subjCounts, e.subj)) {
        subjCounts[e.subj] += 1;
        seenSubj.add(e.subj);
      }
      const cats = e.cats || [];
      for (let j = 0; j < cats.length; j += 1) {
        const c = cats[j];
        if (!c) continue;
        const s = c[0];
        if (s && Object.hasOwn(subjCounts, s)) {
          if (!seenSubj.has(s)) {
            subjCounts[s] += 1;
            seenSubj.add(s);
          }
          if (c[1]) topicSets[s].add(c[1]);
        }
      }
    }
    CORE_COUNT = core;
    RECOG_COUNT = recog;
    EXT_COUNT = ext;
    SUBJ_COUNT = subjCounts;
    TOPICS_BY_SUBJ = Object.fromEntries(SUBJ_ORDER.map((s) => [s, [...topicSets[s]]]));
    usedFallback = true;
    allLoaded = true;
    for (let i = 0; i < SUBJ_ORDER.length; i += 1) {
      LOADED_SUBJECTS.add(SUBJ_ORDER[i]);
    }
    pruneStoredFavsIfAllLoaded();
  }

  function loadFallbackBundle() {
    if (window.VOCAB_DATA && Array.isArray(window.VOCAB_DATA.entries) && window.VOCAB_DATA.entries.length) {
      if (!allLoaded) initFromFullDataset(window.VOCAB_DATA);
      return Promise.resolve(window.VOCAB_DATA);
    }
    if (fallbackPending) return fallbackPending;
    fallbackPending = new Promise((resolve, reject) => {
      if (typeof document.createElement !== "function") {
        reject(new Error("无法加载回退词库脚本"));
        return;
      }
      const s = document.createElement("script");
      s.src = "data/vocab.js";
      s.async = true;
      s.onload = () => {
        const d = window.VOCAB_DATA;
        if (d && Array.isArray(d.entries) && d.entries.length) {
          initFromFullDataset(d);
          resolve(d);
        } else {
          reject(new Error("词库数据格式无效"));
        }
      };
      s.onerror = () => reject(new Error("加载词库失败：data/vocab.js"));
      const parent = document.head || document.documentElement || document.body;
      if (!parent || typeof parent.appendChild !== "function") {
        reject(new Error("无法挂载回退词库脚本"));
        return;
      }
      parent.appendChild(s);
    }).finally(() => {
      fallbackPending = null;
    });
    return fallbackPending;
  }

  function shardUrlFor(subj) {
    return SHARD_PATTERN.replace("{subject}", encodeURIComponent(subj));
  }

  function ensureSubject(subj) {
    if (!subj || !Object.hasOwn(SUBJ, subj)) return ensureAllSubjects();
    if (allLoaded || usedFallback || LOADED_SUBJECTS.has(subj)) {
      return Promise.resolve();
    }
    if (PENDING_SUBJECTS.has(subj)) {
      return PENDING_SUBJECTS.get(subj);
    }
    const p = fetch(shardUrlFor(subj), { cache: "no-cache" })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((list) => {
        if (!Array.isArray(list)) throw new Error("Invalid shard data");
        indexEntries(list);
        LOADED_SUBJECTS.add(subj);
        if (SUBJ_ORDER.length > 0 && LOADED_SUBJECTS.size >= SUBJ_ORDER.length) {
          allLoaded = true;
          pruneStoredFavsIfAllLoaded();
        }
      })
      .catch(() => loadFallbackBundle().then(() => {}))
      .finally(() => {
        if (PENDING_SUBJECTS.get(subj) === p) {
          PENDING_SUBJECTS.delete(subj);
        }
      });
    PENDING_SUBJECTS.set(subj, p);
    return p;
  }

  function ensureAllSubjects() {
    if (allLoaded || usedFallback) return Promise.resolve();
    if (allPending) return allPending;
    const missing = SUBJ_ORDER.filter((s) => !LOADED_SUBJECTS.has(s));
    if (!missing.length) {
      allLoaded = true;
      pruneStoredFavsIfAllLoaded();
      return Promise.resolve();
    }
    allPending = Promise.all(missing.map((s) => ensureSubject(s)))
      .then(() => {
        allLoaded = true;
        pruneStoredFavsIfAllLoaded();
      })
      .finally(() => {
        allPending = null;
      });
    return allPending;
  }

  function isScopeLoaded(scope) {
    if (allLoaded || usedFallback) return true;
    if (scope && Object.hasOwn(SUBJ, scope)) return LOADED_SUBJECTS.has(scope);
    return false;
  }

  function ensureScope(scope) {
    if (scope && Object.hasOwn(SUBJ, scope)) return ensureSubject(scope);
    return ensureAllSubjects();
  }

  function showLoadError() {
    const errEl = $("vocabLoadError");
    if (errEl) errEl.classList.remove("hidden");
    const home = $("view-home");
    if (home) home.classList.add("hidden");
  }

  const TIER_LABEL = { core: "掌握词", recog: "辨识词", ext: "认识词" };
  const TIER_TAG = { core: "core", recog: "recog", ext: "ext" };
  const RECOG_TYPES = ["en2zh_ch", "tf"];
  const ROLE_CN = {
    root: "词根",
    prefix: "前缀",
    suffix: "后缀",
    combining_form: "结合形式",
    stem: "词干",
  };
  const POS_CN = {
    noun: "名词",
    adjective: "形容词",
    verb: "动词",
    combining_form: "构词成分",
  };
  const TYPE_CN = {
    word: "单词",
    combining_form: "构词成分",
    prefix: "前缀",
    suffix: "后缀",
    stem: "词根",
  };

  const QTYPES = {
    zh2en: { label: "看中文写英文", desc: "输入英文（支持别名/复数/拉丁名）", core: true, input: true },
    en2zh: { label: "看英文写中文", desc: "输入中文释义", core: true, input: true },
    spell: { label: "补全拼写", desc: "按首字母提示补全英文", core: true, input: true },
    zh2en_ch: { label: "看中文选英文", desc: "四选一，核心词汇适用", core: false, choice: true },
    en2zh_ch: { label: "看英文选中文", desc: "四选一，辨识与认识词适用", core: false, choice: true },
    tf: { label: "判断配对", desc: "判断中英释义是否对应", core: false, choice: true },
    morph: { label: "构词猜义", desc: "看构词成分猜中文义", core: true, choice: true },
    etym: { label: "词源溯源", desc: "判断希腊 / 拉丁等词源语言", core: true, choice: true },
  };

  const NAV = [
    { id: "home", label: "总览", icon: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" },
    { id: "search", label: "查词", icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16l-4-4" },
    { id: "browse", label: "词库", icon: "M4 5h16M4 12h16M4 19h16" },
    { id: "fav", label: "词单", icon: "M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z" },
    { id: "quiz", label: "自测", icon: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" },
  ];

  const STORAGE_KEYS = {
    fav: "vocab_fav_v1",
    hist: "vocab_hist_v1",
    stats: "vocab_stats_v1",
    records: "vocab_records_v1",
    legacyFav: "meddic.fav",
    legacyHist: "meddic.hist",
    legacyStats: "meddic.stats",
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  function loadWithLegacy(key, legacyKey, fallback) {
    const current = loadJson(key, null);
    if (current !== null) return current;
    const legacy = loadJson(legacyKey, null);
    if (legacy !== null) {
      saveJson(key, legacy);
      return legacy;
    }
    return fallback;
  }

  function readGlobalPrefs() {
    const defaults = {
      autoNext: false,
      autoNextDelayMs: 1000,
      shuffleQuestions: false,
      shuffleOptions: false,
      keyboardShortcuts: true,
      fontSize: "md",
    };
    const raw =
      window.MedicalQuizTheme && typeof window.MedicalQuizTheme.getPrefs === "function"
        ? window.MedicalQuizTheme.getPrefs()
        : null;
    if (!raw || typeof raw !== "object") return defaults;
    const rawDelay = Number(raw.autoNextDelayMs);
    const delayMs = Number.isFinite(rawDelay)
      ? Math.min(3000, Math.max(200, Math.round(rawDelay / 100) * 100))
      : defaults.autoNextDelayMs;
    const fontSize = raw.fontSize === "lg" || raw.fontSize === "xl" ? raw.fontSize : "md";
    return {
      autoNext: Boolean(raw.autoNext),
      autoNextDelayMs: delayMs,
      shuffleQuestions: Boolean(raw.shuffleQuestions),
      shuffleOptions: Boolean(raw.shuffleOptions),
      keyboardShortcuts: raw.keyboardShortcuts !== false,
      fontSize,
    };
  }

  let globalPrefs = readGlobalPrefs();
  let autoNextTimer = null;

  function cancelAutoNext() {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
  }

  function scheduleAutoNext(quizSession, expectedIdx) {
    cancelAutoNext();
    if (!globalPrefs.autoNext) return;
    if (!quizSession || quizSession.mode !== "run") return;
    if (expectedIdx >= quizSession.questions.length - 1) return;
    const delayMs = globalPrefs.autoNextDelayMs || 1000;
    autoNextTimer = setTimeout(() => {
      autoNextTimer = null;
      if (state.view !== "quiz" || state.quiz !== quizSession || quizSession.mode !== "run") return;
      if (quizSession.idx !== expectedIdx) return;
      if (quizSession.idx < quizSession.questions.length - 1) {
        quizSession.idx += 1;
        renderQuestion();
      }
    }, delayMs);
  }

  function sortBaseOptions(options) {
    return options.slice().sort((a, b) => String(a.text || "").localeCompare(String(b.text || ""), "zh-Hans-CN"));
  }

  function orderQuizOptions(baseOptions) {
    return globalPrefs.shuffleOptions ? shuffle(baseOptions) : baseOptions.slice();
  }

  function isSingleKeyShortcutsEnabled() {
    return globalPrefs.keyboardShortcuts !== false;
  }

  if (document.documentElement && typeof document.documentElement.setAttribute === "function") {
    document.documentElement.setAttribute("data-font", globalPrefs.fontSize || "md");
  }

  if (window.MedicalQuizTheme && typeof window.MedicalQuizTheme.onPrefsChange === "function") {
    window.MedicalQuizTheme.onPrefsChange((prefs, detail) => {
      const prevShuffleOptions = globalPrefs.shuffleOptions;
      globalPrefs = readGlobalPrefs();
      if (prefs && typeof prefs === "object") {
        globalPrefs.autoNext = Boolean(prefs.autoNext);
        const rawDelay = Number(prefs.autoNextDelayMs);
        if (Number.isFinite(rawDelay)) {
          globalPrefs.autoNextDelayMs = Math.min(3000, Math.max(200, Math.round(rawDelay / 100) * 100));
        }
        globalPrefs.shuffleQuestions = Boolean(prefs.shuffleQuestions);
        globalPrefs.shuffleOptions = Boolean(prefs.shuffleOptions);
        globalPrefs.keyboardShortcuts = prefs.keyboardShortcuts !== false;
        globalPrefs.fontSize = prefs.fontSize === "lg" || prefs.fontSize === "xl" ? prefs.fontSize : "md";
      }
      if (document.documentElement && typeof document.documentElement.setAttribute === "function") {
        document.documentElement.setAttribute("data-font", globalPrefs.fontSize);
      }
      if (!globalPrefs.autoNext) {
        cancelAutoNext();
      }
      const changed = new Set(Array.isArray(detail && detail.changedKeys) ? detail.changedKeys : []);
      if (
        (changed.has("shuffleOptions") || prevShuffleOptions !== globalPrefs.shuffleOptions) &&
        state.quiz &&
        state.quiz.mode === "run"
      ) {
        state.quiz.questions.forEach((q, idx) => {
          if (q && Array.isArray(q.baseOptions) && state.quiz.answers[idx] && !state.quiz.answers[idx].checked) {
            q.options = orderQuizOptions(q.baseOptions);
          }
        });
        if (state.view === "quiz") {
          renderQuestion();
        }
      }
    });
  }

  function isDual(e) {
    return !!(
      e &&
      Array.isArray(e.tags) &&
      e.tags.includes("拉丁学名") &&
      e.en &&
      e.w &&
      e.w.toLowerCase() !== e.en.toLowerCase()
    );
  }

  function hasSubj(e, s) {
    return !!(e && (e.subj === s || (e.cats || []).some((c) => c[0] === s)));
  }

  function dualHtml(e) {
    if (!isDual(e)) return esc(e.w);
    return (
      `<span class="dual-wrap">` +
      `<span class="dual-line"><span class="dl latin">拉丁</span><b>${esc(e.w)}</b></span>` +
      `<span class="dual-line"><span class="dl eng">英文</span><b>${esc(e.en)}</b></span>` +
      `</span>`
    );
  }

  function dualInline(e) {
    if (!isDual(e)) return esc(e.w);
    return `<span class="dl latin">拉丁</span> ${esc(e.w)} &nbsp;<span class="dl eng">英文</span> ${esc(e.en)}`;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
    window.LiveAnnouncer?.announce(msg, "polite");
  }

  function shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function sample(arr, n) {
    return shuffle(arr).slice(0, n);
  }

  function hl(text, kw) {
    const safe = esc(text);
    if (!kw) return safe;
    const escapedKw = esc(kw.trim()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!escapedKw) return safe;
    try {
      return safe.replace(new RegExp(`(${escapedKw})`, "gi"), "<mark>$1</mark>");
    } catch {
      return safe;
    }
  }

  const rawFav = loadWithLegacy(STORAGE_KEYS.fav, STORAGE_KEYS.legacyFav, []);
  const rawHist = loadWithLegacy(STORAGE_KEYS.hist, STORAGE_KEYS.legacyHist, []);
  const rawStats = loadWithLegacy(STORAGE_KEYS.stats, STORAGE_KEYS.legacyStats, {
    answered: 0,
    correct: 0,
    sessions: 0,
    recent: [],
  });
  const rawRecords = loadJson(STORAGE_KEYS.records, {});

  const state = {
    view: "home",
    fav: Array.isArray(rawFav) ? rawFav.filter((id) => typeof id === "string" && id) : [],
    hist: Array.isArray(rawHist) ? rawHist.slice(0, 8) : [],
    stats:
      rawStats && typeof rawStats.answered === "number"
        ? rawStats
        : { answered: 0, correct: 0, sessions: 0, recent: [] },
    records: rawRecords && typeof rawRecords === "object" && !Array.isArray(rawRecords) ? rawRecords : {},
    search: { q: "", subj: "", tier: "all", limit: 60 },
    browse: { subj: "", topic: "", tier: "all", sort: "topic", limit: 80 },
    favTab: "fav",
    favSubj: "",
    cfg: { scope: "", topic: "", tier: "all", qtype: "mixed", count: 10 },
    quiz: null,
    detailId: null,
  };

  function topicsOf(subj) {
    if (subj) {
      return Array.isArray(TOPICS_BY_SUBJ[subj]) ? TOPICS_BY_SUBJ[subj] : [];
    }
    const set = new Set();
    for (let i = 0; i < SUBJ_ORDER.length; i += 1) {
      const list = TOPICS_BY_SUBJ[SUBJ_ORDER[i]] || [];
      for (let j = 0; j < list.length; j += 1) set.add(list[j]);
    }
    return [...set];
  }

  function getWrongIds() {
    return Object.entries(state.records)
      .filter(([id, rec]) => (!allLoaded || Object.hasOwn(BY_ID, id)) && rec && rec.status === "wrong")
      .sort((a, b) => (Number(b[1].updatedAt) || 0) - (Number(a[1].updatedAt) || 0))
      .map(([id]) => id);
  }

  /* ---------- Navigation ---------- */
  function renderNav() {
    const wrongLen = getWrongIds().length;
    const badgeCount = state.fav.length + wrongLen;
    const sideNav = $("sideNav");
    if (sideNav) {
      sideNav.innerHTML = NAV.map(
        (n) =>
          `<button class="portal-side-btn ${state.view === n.id ? "active" : ""}" type="button" data-action="go" data-view="${n.id}" ${state.view === n.id ? 'aria-current="page"' : ""}>` +
          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${n.icon}"/></svg>` +
          `<span>${n.label}</span>` +
          `${n.id === "fav" && badgeCount ? `<span class="vocab-nav-badge">${badgeCount}</span>` : ""}` +
          `</button>`,
      ).join("");
    }
    const bottomNav = $("bottomNav");
    if (bottomNav) {
      bottomNav.innerHTML = NAV.map(
        (n) =>
          `<button class="${state.view === n.id ? "active" : ""}" type="button" data-action="go" data-view="${n.id}" ${state.view === n.id ? 'aria-current="page"' : ""}>` +
          `<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${n.icon}"/></svg>` +
          `<span>${n.label}</span>` +
          `</button>`,
      ).join("");
    }
  }

  function go(viewId) {
    cancelAutoNext();
    const valid = NAV.some((n) => n.id === viewId) ? viewId : "home";
    state.view = valid;
    NAV.forEach((n) => {
      const el = $("view-" + n.id);
      if (el) el.classList.toggle("hidden", n.id !== valid);
    });
    const navMeta = NAV.find((n) => n.id === valid);
    const titleEl = $("pageTitle");
    if (titleEl && navMeta) titleEl.textContent = navMeta.label;
    renderNav();
    if (valid === "home") renderHome();
    if (valid === "search") renderSearch();
    if (valid === "browse") renderBrowse();
    if (valid === "fav") renderFav();
    if (valid === "quiz") renderQuizView();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openTier(tier) {
    state.browse.subj = "";
    state.browse.topic = "";
    state.browse.tier = tier;
    state.browse.limit = 80;
    const sel = $("browseLimit");
    if (sel) sel.value = "80";
    go("browse");
  }

  function openSubject(subj) {
    state.browse.subj = subj;
    state.browse.topic = "";
    state.browse.tier = "all";
    state.browse.limit = 80;
    const sel = $("browseLimit");
    if (sel) sel.value = "80";
    go("browse");
  }

  function quickQuiz() {
    state.cfg = { scope: "", topic: "", tier: "core", qtype: "mixed", count: 10 };
    startQuiz();
  }

  /* ---------- Home ---------- */
  function renderHome() {
    const countEl = $("sideCount");
    if (countEl) countEl.textContent = TOTAL_ENTRY_COUNT.toLocaleString();
    const wrongLen = getWrongIds().length;

    const homeStats = $("homeStats");
    if (homeStats) {
      homeStats.innerHTML =
        `<div class="vocab-stat"><div class="num tone-core">${CORE_COUNT.toLocaleString()}</div><div class="lbl">掌握词</div><div class="foot">要求拼写 · 全题型覆盖</div></div>` +
        `<div class="vocab-stat"><div class="num tone-recog">${RECOG_COUNT.toLocaleString()}</div><div class="lbl">辨识词</div><div class="foot">免疫 / 生化等 · 看英识义</div></div>` +
        `<div class="vocab-stat"><div class="num tone-ext">${EXT_COUNT.toLocaleString()}</div><div class="lbl">认识词</div><div class="foot">原标蓝 / 标橙词 · 只要求识别</div></div>` +
        `<div class="vocab-stat"><div class="num tone-all">${TOTAL_ENTRY_COUNT.toLocaleString()}</div><div class="lbl">词条总数</div><div class="foot">跨学科重复已合并</div></div>` +
        `<div class="vocab-stat"><div class="num tone-fav">${state.fav.length}</div><div class="lbl">我的收藏</div><div class="foot">待巩固错词 ${wrongLen} 条</div></div>`;
    }

    const homeSubjects = $("homeSubjects");
    if (homeSubjects) {
      homeSubjects.innerHTML = SUBJ_ORDER.map((s) => {
        const topics = topicsOf(s);
        return (
          `<button class="vocab-subj-card" type="button" data-action="open-subj" data-val="${esc(s)}">` +
          `<div class="t"><span class="dot"></span><span>${esc(SUBJ[s])}</span><span class="count">${SUBJ_COUNT[s]} 条</span></div>` +
          `<div class="d">${esc(topics.slice(0, 4).join(" · "))}${topics.length > 4 ? " …" : ""}</div>` +
          `</button>`
        );
      }).join("");
    }

    const homeTiers = $("homeTiers");
    if (homeTiers) {
      homeTiers.innerHTML =
        `<button class="vocab-subj-card" type="button" data-action="open-tier" data-tier="core">` +
        `<div class="t"><span class="dot core"></span><span>掌握词</span></div>` +
        `<div class="d"><b>${CORE_COUNT}</b> 条 · 要求拼写，全题型覆盖</div></button>` +
        `<button class="vocab-subj-card" type="button" data-action="open-tier" data-tier="recog">` +
        `<div class="t"><span class="dot recog"></span><span>辨识词</span></div>` +
        `<div class="d"><b>${RECOG_COUNT}</b> 条 · 看英识义，不考拼写</div></button>` +
        `<button class="vocab-subj-card" type="button" data-action="open-tier" data-tier="ext">` +
        `<div class="t"><span class="dot ext"></span><span>认识词</span></div>` +
        `<div class="d"><b>${EXT_COUNT}</b> 条 · 原蓝色 / 橙色标记词</div></button>`;
    }

    const st = state.stats;
    const pct = st.answered ? Math.round((st.correct / st.answered) * 100) : 0;
    const ring = $("homeRing");
    if (ring) {
      ring.style.setProperty("--p", `${pct}%`);
      ring.innerHTML = `<span>${st.answered ? `${pct}%` : "—"}</span>`;
    }
    const accTitle = $("homeAccTitle");
    if (accTitle) {
      accTitle.textContent = st.answered ? `累计 ${st.answered} 题 · 答对 ${st.correct} 题` : "尚未开始练习";
    }
    const accSub = $("homeAccSub");
    if (accSub) {
      accSub.textContent = st.answered ? `完成 ${st.sessions} 组练习，综合正确率 ${pct}%` : "累计答题与正确率会自动记录";
    }
    const histEl = $("homeHistory");
    if (histEl) {
      histEl.innerHTML =
        st.recent && st.recent.length
          ? `<div class="vocab-history-head">最近练习</div>` +
            st.recent
              .slice(0, 5)
              .map(
                (r) =>
                  `<div class="vocab-history-row"><span>${esc(r.label)}</span><span><b>${r.correct}/${r.total}</b> <span class="vocab-muted">(${r.pct}%)</span></span></div>`,
              )
              .join("")
          : `<div class="vocab-muted">完成一组词汇练习后，这里会显示简要成绩记录。</div>`;
    }
  }

  /* ---------- Search ---------- */
  function scoreEntry(e, kw) {
    const q = kw.toLowerCase();
    let s = 0;
    const w = (e.w || "").toLowerCase();
    const en = (e.en || "").toLowerCase();
    const zh = (e.zh || "").toLowerCase();
    if (w === q) s += 100;
    if (zh === q) s += 80;
    if (en === q) s += 90;
    if (w.startsWith(q)) s += 50;
    if (zh.startsWith(q)) s += 40;
    if (en.startsWith(q)) s += 45;
    if (w.includes(q)) s += 10;
    if (zh.includes(q)) s += 8;
    if (en.includes(q)) s += 5;
    (e.aa || []).forEach((a) => {
      const x = a.toLowerCase();
      if (x === q) s += 70;
      else if (x.includes(q)) s += 12;
    });
    (e.aliases || []).forEach((a) => {
      const x = a.toLowerCase();
      if (x === q) s += 65;
      else if (x.includes(q)) s += 10;
    });
    (e.conf || []).forEach((c) => {
      if (c.toLowerCase().includes(q)) s += 6;
    });
    (e.tags || []).forEach((t) => {
      if (t.toLowerCase().includes(q)) s += 5;
    });
    (e.cats || []).forEach((c) => {
      if ((c[1] || "").toLowerCase().includes(q)) s += 4;
    });
    (e.morph || []).forEach((m) => {
      if ((m[0] || "").toLowerCase().includes(q)) s += 6;
    });
    (e.origins || []).forEach((o) => {
      if ((o[1] || "").toLowerCase().includes(q)) s += 6;
    });
    if (e.ipa && e.ipa.toLowerCase().includes(q)) s += 3;
    if (e.remark && e.remark.toLowerCase().includes(q)) s += 2;
    if (e.tier === "recog") s *= 0.88;
    if (e.tier === "ext") s *= 0.78;
    return s;
  }

  function saveHistory(kw) {
    const cleaned = kw.trim();
    if (!cleaned) return;
    state.hist = [cleaned, ...state.hist.filter((x) => x !== cleaned)].slice(0, 8);
    saveJson(STORAGE_KEYS.hist, state.hist);
  }

  function renderSearch() {
    const subjRow = $("searchSubjRow");
    if (subjRow) {
      subjRow.innerHTML =
        `<span class="vocab-filter-label">学科</span>` +
        [["", "全部"], ...SUBJ_ORDER.map((s) => [s, SUBJ[s]]), ["recog", "辨识词"], ["ext", "认识词"]]
          .map(
            ([v, l]) =>
              `<button class="vocab-chip ${state.search.subj === v ? "on" : ""} ${v === "recog" ? "recog" : v === "ext" ? "ext" : ""}" type="button" data-action="search-subj" data-val="${esc(v)}">${esc(l)}</button>`,
          )
          .join("");
    }
    const tierRow = $("searchTierRow");
    if (tierRow) {
      tierRow.innerHTML =
        `<span class="vocab-filter-label">层级</span>` +
        [
          ["all", "全部"],
          ["core", "掌握词"],
          ["recog", "辨识词"],
          ["ext", "认识词"],
        ]
          .map(
            ([v, l]) =>
              `<button class="vocab-chip ${state.search.tier === v ? "on" : ""} ${v === "recog" ? "recog" : v === "ext" ? "ext" : ""}" type="button" data-action="search-tier" data-val="${v}">${l}</button>`,
          )
          .join("");
    }
    const histRow = $("searchHistoryRow");
    if (histRow) {
      histRow.innerHTML = state.hist.length
        ? `<span class="vocab-filter-label">历史</span>` +
          state.hist
            .map((h, i) => `<button class="vocab-chip" type="button" data-action="search-hist" data-idx="${i}">${esc(h)}</button>`)
            .join("") +
          `<button class="btn-secondary vocab-btn-sm" type="button" data-action="clear-hist">清空</button>`
        : "";
    }

    const reqScope = state.search.subj && Object.hasOwn(SUBJ, state.search.subj) ? state.search.subj : "";
    const q = state.search.q.trim();
    if (!q) {
      $("searchInfo").textContent = "支持中英文、拉丁学名、词根及别名";
      $("searchResults").innerHTML = `<div class="vocab-card vocab-empty"><div class="vocab-empty-icon">⌕</div>试试搜索 <b>epithelial</b>、<b>上皮</b>、<b>hemi-</b> 或 <b>股骨头</b></div>`;
      $("searchMore").innerHTML = "";
      if (!isScopeLoaded(reqScope)) {
        ensureScope(reqScope).catch(() => {});
      }
      return;
    }

    if (!isScopeLoaded(reqScope)) {
      $("searchInfo").textContent = "正在加载词库…";
      $("searchResults").innerHTML = `<div class="vocab-card vocab-empty">正在加载词库数据…</div>`;
      $("searchMore").innerHTML = "";
      const token = ++renderToken;
      ensureScope(reqScope)
        .then(() => {
          if (token === renderToken && state.view === "search") renderSearch();
        })
        .catch(() => {
          if (token === renderToken && state.view === "search") {
            $("searchInfo").textContent = "词库加载失败，请刷新重试";
            $("searchResults").innerHTML = `<div class="vocab-card vocab-empty">词库数据加载失败</div>`;
          }
        });
      return;
    }

    const arr = [];
    for (const e of ENTRIES) {
      if (state.search.subj === "ext" && e.tier !== "ext") continue;
      if (state.search.subj === "recog" && e.tier !== "recog") continue;
      if (state.search.subj && state.search.subj !== "ext" && state.search.subj !== "recog" && !hasSubj(e, state.search.subj)) {
        continue;
      }
      if (state.search.tier !== "all" && (e.tier || "core") !== state.search.tier) continue;
      const sc = scoreEntry(e, q);
      if (sc > 0) arr.push({ e, sc });
    }
    arr.sort((a, b) => b.sc - a.sc || a.e.w.localeCompare(b.e.w));

    $("searchInfo").innerHTML =
      `找到 ${arr.length} 条相关词条${arr.length > state.search.limit ? `（显示前 ${state.search.limit} 条）` : ""}` +
      (arr.some((x) => isDual(x.e))
        ? ' · <span class="cap cap-l">L</span> 拉丁学名 / <span class="cap cap-e">E</span> 英文名'
        : "");
    $("searchResults").innerHTML =
      arr
        .slice(0, state.search.limit)
        .map((x) => entryRow(x.e, q))
        .join("") || `<div class="vocab-card vocab-empty">没有找到「${esc(q)}」，换个关键词试试</div>`;
    $("searchMore").innerHTML =
      arr.length > state.search.limit
        ? `<button class="btn-secondary" type="button" data-action="search-more">显示更多</button>`
        : "";
  }

  function doSearch(kw) {
    state.search.q = kw;
    state.search.limit = 60;
    saveHistory(kw);
    const inp = $("searchInput");
    if (inp) inp.value = kw;
    go("search");
  }

  /* ---------- Browse ---------- */
  function renderBrowse() {
    const b = state.browse;
    $("browseSubjRow").innerHTML =
      `<span class="vocab-filter-label">学科</span>` +
      [["", "全部"], ...SUBJ_ORDER.map((s) => [s, SUBJ[s]])]
        .map(
          ([v, l]) =>
            `<button class="vocab-chip ${b.subj === v ? "on" : ""}" type="button" data-action="browse-subj" data-val="${esc(v)}">${esc(l)}</button>`,
        )
        .join("");

    $("browseTierRow").innerHTML =
      `<span class="vocab-filter-label">层级</span>` +
      [
        ["all", "全部"],
        ["core", "掌握词"],
        ["recog", "辨识词"],
        ["ext", "认识词"],
      ]
        .map(
          ([v, l]) =>
            `<button class="vocab-chip ${b.tier === v ? "on" : ""} ${v === "recog" ? "recog" : v === "ext" ? "ext" : ""}" type="button" data-action="browse-tier" data-val="${v}">${l}</button>`,
        )
        .join("");

    const topicWrap = $("browseTopicWrap");
    const topicRow = $("browseTopicRow");
    const topics = b.subj ? topicsOf(b.subj) : [];
    if (b.topic && !topics.includes(b.topic)) b.topic = "";
    if (!b.subj || !topics.length) {
      b.topic = "";
      if (topicRow) topicRow.innerHTML = "";
      if (topicWrap) topicWrap.classList.add("hidden");
    } else {
      if (topicWrap) topicWrap.classList.remove("hidden");
      if (topicRow) {
        const existingSelect = $("browseTopic");
        if (existingSelect && existingSelect.dataset && existingSelect.dataset.subj === b.subj) {
          existingSelect.value = b.topic;
        } else {
          topicRow.innerHTML =
            `<label class="vocab-filter-label" for="browseTopic">主题</label>` +
            `<select id="browseTopic" class="vocab-select" data-subj="${esc(b.subj)}">` +
            `<option value="">全部主题</option>` +
            topics
              .map((t) => `<option value="${esc(t)}"${b.topic === t ? " selected" : ""}>${esc(t)}</option>`)
              .join("") +
            `</select>`;
          const topicSelect = $("browseTopic");
          if (topicSelect) topicSelect.value = b.topic;
        }
      }
    }

    document.querySelectorAll('[data-action="browse-sort"]').forEach((btn) => {
      btn.classList.toggle("on", btn.dataset.val === b.sort);
    });

    if (!isScopeLoaded(b.subj)) {
      $("browseInfo").textContent = "正在加载词库…";
      $("browseResults").innerHTML = `<div class="vocab-card vocab-empty">正在加载词库数据…</div>`;
      $("browseMore").innerHTML = "";
      const token = ++renderToken;
      ensureScope(b.subj)
        .then(() => {
          if (token === renderToken && state.view === "browse") renderBrowse();
        })
        .catch(() => {
          if (token === renderToken && state.view === "browse") {
            $("browseInfo").textContent = "词库加载失败，请刷新重试";
            $("browseResults").innerHTML = `<div class="vocab-card vocab-empty">词库数据加载失败</div>`;
          }
        });
      return;
    }

    const arr = ENTRIES.filter((e) => {
      if (b.subj && !hasSubj(e, b.subj)) return false;
      if (b.tier !== "all" && (e.tier || "core") !== b.tier) return false;
      if (b.topic && !(e.cats || []).some((c) => c[1] === b.topic)) return false;
      return true;
    });

    if (b.sort === "alpha") arr.sort((x, y) => x.w.localeCompare(y.w, "en"));
    else if (b.sort === "diff") arr.sort((x, y) => (y.diff || 0) - (x.diff || 0) || x.w.localeCompare(y.w, "en"));
    else {
      arr.sort((x, y) => {
        const tx = (x.cats && x.cats[0] && x.cats[0][1]) || "";
        const ty = (y.cats && y.cats[0] && y.cats[0][1]) || "";
        return tx.localeCompare(ty, "zh-CN") || x.w.localeCompare(y.w, "en");
      });
    }

    $("browseInfo").textContent = `共 ${arr.length} 条${arr.length > b.limit ? `，当前显示 ${Math.min(b.limit, arr.length)} 条` : ""}`;
    const shown = arr.slice(0, b.limit);

    if (!shown.length) {
      $("browseResults").innerHTML = `<div class="vocab-card vocab-empty">该筛选条件下暂无词条</div>`;
    } else if (b.sort === "topic" && !b.topic) {
      let cur = "";
      let html = "";
      shown.forEach((e) => {
        const t = (e.cats && e.cats[0] && e.cats[0][1]) || "未分类";
        if (t !== cur) {
          if (cur) html += "</div>";
          cur = t;
          html += `<div class="vocab-topic-heading">${esc(t)}</div><div class="vocab-entry-list">`;
        }
        html += entryRow(e);
      });
      if (cur) html += "</div>";
      $("browseResults").innerHTML = html;
    } else {
      $("browseResults").innerHTML = `<div class="vocab-entry-list">${shown.map((e) => entryRow(e)).join("")}</div>`;
    }

    $("browseMore").innerHTML =
      arr.length > b.limit
        ? `<button class="btn-secondary" type="button" data-action="browse-more">加载更多</button>`
        : "";
  }

  /* ---------- Favorites & Wrong Book ---------- */
  function renderFav() {
    const wrongIds = getWrongIds();
    const isWrongTab = state.favTab === "wrong";
    $("favCount").textContent = `(${state.fav.length})`;
    $("wrongCount").textContent = `(${wrongIds.length})`;

    const tabSaved = $("tabFavSaved");
    const tabWrong = $("tabFavWrong");
    if (tabSaved) {
      tabSaved.classList.toggle("on", !isWrongTab);
      tabSaved.setAttribute("aria-selected", String(!isWrongTab));
    }
    if (tabWrong) {
      tabWrong.classList.toggle("on", isWrongTab);
      tabWrong.setAttribute("aria-selected", String(isWrongTab));
    }

    $("favSubjRow").innerHTML = [["", "全部"], ...SUBJ_ORDER.map((s) => [s, SUBJ[s]]), ["recog", "辨识"], ["ext", "认识"]]
      .map(
        ([v, l]) =>
          `<button class="vocab-chip ${state.favSubj === v ? "on" : ""} ${v === "recog" ? "recog" : v === "ext" ? "ext" : ""}" type="button" data-action="fav-subj" data-val="${esc(v)}">${esc(l)}</button>`,
      )
      .join("");

    if (!allLoaded) {
      $("favInfo").textContent = "正在加载词库…";
      $("favResults").innerHTML = `<div class="vocab-card vocab-empty">正在加载词库数据…</div>`;
      const quizBtn = $("favQuizBtn");
      if (quizBtn) {
        quizBtn.disabled = true;
        quizBtn.textContent = isWrongTab ? "错词专项练习" : "收藏专项练习";
      }
      renderNav();
      const token = ++renderToken;
      ensureAllSubjects()
        .then(() => {
          if (token === renderToken && state.view === "fav") renderFav();
        })
        .catch(() => {
          if (token === renderToken && state.view === "fav") {
            $("favInfo").textContent = "词库加载失败，请刷新重试";
            $("favResults").innerHTML = `<div class="vocab-card vocab-empty">词库数据加载失败</div>`;
          }
        });
      return;
    }

    const sourceIds = isWrongTab ? wrongIds : state.fav;
    let arr = sourceIds.map((id) => BY_ID[id]).filter(Boolean);
    if (state.favSubj === "ext" || state.favSubj === "recog") arr = arr.filter((e) => e.tier === state.favSubj);
    else if (state.favSubj) arr = arr.filter((e) => hasSubj(e, state.favSubj));
    if (!isWrongTab) arr.sort((a, b) => a.zh.localeCompare(b.zh, "zh-CN"));

    $("favInfo").textContent = isWrongTab ? `待巩固错词 ${arr.length} 条（答对后自动移出错词本）` : `已收藏 ${arr.length} 条`;
    $("favResults").innerHTML = arr.length
      ? arr.map((e) => entryRow(e)).join("")
      : `<div class="vocab-card vocab-empty"><div class="vocab-empty-icon">${isWrongTab ? "✓" : "☆"}</div>${isWrongTab ? "暂无待巩固错词，继续保持！" : "还没有收藏，点击词条右侧心形按钮即可加入"}</div>`;

    const quizBtn = $("favQuizBtn");
    if (quizBtn) {
      quizBtn.disabled = !arr.length;
      quizBtn.textContent = isWrongTab ? "错词专项练习" : "收藏专项练习";
    }
    renderNav();
  }

  /* ---------- Entry Row ---------- */
  function entryRow(e, kw = "") {
    const fav = state.fav.includes(e.id);
    const rec = state.records[e.id];
    const isWrong = rec && rec.status === "wrong";
    const cat = e.cats && e.cats[0] ? `${SUBJ[e.subj] || e.subj} · ${e.cats[0][1] || ""}` : SUBJ[e.subj] || "";
    const nameHtml = isDual(e)
      ? `<span class="dual-eq"><span class="dual-item"><span class="cap cap-l" title="拉丁学名">L</span><span class="vocab-entry-w">${hl(e.w, kw)}</span></span>` +
        `<span class="dual-item"><span class="cap cap-e" title="英文名">E</span><span class="vocab-entry-w">${hl(e.en, kw)}</span></span></span>`
      : `<span class="vocab-entry-w ${e.tier === "ext" ? "ext" : e.tier === "recog" ? "recog" : ""}">${hl(e.w, kw)}</span>`;

    const tierTag =
      e.tier === "ext"
        ? '<span class="vocab-tag ext">认识词</span>'
        : e.tier === "recog"
          ? '<span class="vocab-tag recog">辨识词</span>'
          : e.t
            ? `<span class="vocab-tag">${esc(TYPE_CN[e.t] || e.t)}</span>`
            : "";

    return (
      `<div class="vocab-entry-row" role="button" tabindex="0" data-action="open-detail" data-id="${esc(e.id)}">` +
      `<div class="vocab-entry-main">` +
      `<div class="vocab-entry-top">${nameHtml}<span class="vocab-entry-zh">${hl(e.zh, kw)}</span>${tierTag}${isWrong ? '<span class="vocab-tag wrong">错词</span>' : ""}</div>` +
      `<div class="vocab-entry-meta"><span>${esc(cat)}</span>${e.ipa ? `<span>· ${esc(e.ipa)}</span>` : ""}` +
      `${e.origins && e.origins[0] && LANGS[e.origins[0][0]] ? `<span>· ${esc(LANGS[e.origins[0][0]])}</span>` : ""}</div>` +
      `</div>` +
      `<button class="vocab-fav-btn ${fav ? "on" : ""}" type="button" data-action="toggle-fav" data-id="${esc(e.id)}" title="${fav ? "取消收藏" : "收藏"}" aria-label="${fav ? "取消收藏" : "收藏"} ${esc(e.w)}">` +
      `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/></svg>` +
      `</button>` +
      `<span class="vocab-entry-arrow" aria-hidden="true">›</span>` +
      `</div>`
    );
  }

  function toggleFav(id) {
    if (!Object.hasOwn(BY_ID, id)) return;
    const i = state.fav.indexOf(id);
    if (i >= 0) {
      state.fav.splice(i, 1);
      toast("已取消收藏");
    } else {
      state.fav.unshift(id);
      toast("已加入收藏");
    }
    saveJson(STORAGE_KEYS.fav, state.fav);
    renderNav();
    if (state.view === "fav") renderFav();
    if (state.view === "search") renderSearch();
    if (state.view === "browse") renderBrowse();
    if (state.view === "home") renderHome();
    if (state.detailId === id && $("detailModal")?.open) renderDetail(id);
    if (state.quiz && state.quiz.mode === "run") renderQuestion();
  }

  /* ---------- Detail Dialog ---------- */
  function openDetail(id, triggerEl) {
    if (!Object.hasOwn(BY_ID, id)) return;
    state.detailId = id;
    renderDetail(id);
    const dialog = $("detailModal");
    if (!dialog) return;
    if (window.FocusManager && typeof window.FocusManager.openModalDialog === "function") {
      window.FocusManager.openModalDialog(dialog, triggerEl instanceof HTMLElement ? triggerEl : document.activeElement);
    } else if (typeof dialog.showModal === "function" && !dialog.open) {
      dialog.showModal();
    }
  }

  function closeDetail() {
    const dialog = $("detailModal");
    state.detailId = null;
    if (!dialog || !dialog.open) return;
    if (window.FocusManager && typeof window.FocusManager.closeModalDialog === "function") {
      window.FocusManager.closeModalDialog(dialog);
    } else {
      dialog.close();
    }
  }

  function detailRow(k, vHtml) {
    return `<div class="detail-grid"><div class="k">${esc(k)}</div><div>${vHtml}</div></div>`;
  }

  function renderDetail(id) {
    const e = BY_ID[id];
    if (!e) return;
    const fav = state.fav.includes(id);
    const originHint = e.t !== "word" && e.origins && e.origins[0] ? `${LANGS[e.origins[0][0]] || e.origins[0][0]}来源` : "";
    let h = "";
    if (e.tier === "recog") {
      h += `<div class="detail-banner recog"><b>辨识词</b>（免疫学 / 生物化学等只要求认识的词）：只需看懂英文、认识中文含义即可，<b>不要求掌握拼写</b>，只参加「看英文选中文」「判断配对」。</div>`;
    } else if (e.tier === "ext") {
      h += `<div class="detail-banner ext"><b>认识词</b>（原文档标蓝 / 标橙词）：只需看懂英文、认识中文含义即可，<b>不要求掌握拼写</b>，只参加「看英文选中文」「判断配对」。</div>`;
    }

    h +=
      `<div class="detail-hero">` +
      `<div><h3>${esc(e.w)}</h3><div class="zh">${esc(e.zh)}</div>${e.ipa ? `<div class="detail-ipa">${esc(e.ipa)}</div>` : ""}</div>` +
      `<div class="detail-tools">` +
      `<button class="btn-secondary vocab-btn-sm" type="button" data-action="speak" data-val="${esc(e.w)}">🔊 朗读</button>` +
      `<button class="${fav ? "btn-primary" : "btn-secondary"} vocab-btn-sm" type="button" data-action="toggle-fav" data-id="${esc(e.id)}">${fav ? "★ 已收藏" : "☆ 收藏"}</button>` +
      `</div></div>`;

    h +=
      `<div class="detail-tags">` +
      `<span class="vocab-tag ${TIER_TAG[e.tier] || "core"}">${TIER_LABEL[e.tier] || "掌握词"}</span>` +
      `${e.t ? `<span class="vocab-tag">${esc(TYPE_CN[e.t] || e.t)}</span>` : ""}` +
      `${e.pos ? `<span class="vocab-tag">${esc(POS_CN[e.pos] || e.pos)}</span>` : ""}` +
      `${originHint ? `<span class="vocab-tag lang">${esc(originHint)}</span>` : ""}` +
      `${e.diff ? `<span class="vocab-tag">难度 ${e.diff}</span>` : ""}` +
      `${(e.tags || [])
        .filter((t) => t !== "拓展认识词汇" && t !== "不要求拼写")
        .map((t) => `<span class="vocab-tag">${esc(t)}</span>`)
        .join("")}` +
      `${(e.cats || [])
        .map((c) => `<span class="vocab-tag core">${esc(SUBJ[c[0]] || c[0])}${c[1] ? ` / ${esc(c[1])}` : ""}</span>`)
        .join("")}` +
      `</div>`;

    if (isDual(e)) {
      h += detailRow("拉丁学名", esc(e.w)) + detailRow("英文名", esc(e.en));
    } else if (e.en && e.en.toLowerCase() !== e.w.toLowerCase()) {
      h += detailRow("英文", esc(e.en));
    }
    if (e.aa && e.aa.length > 1) {
      h += detailRow("可接受答案", e.aa.map((a) => `<span class="vocab-tag">${esc(a)}</span>`).join(""));
    }
    if (e.aliases && e.aliases.length) {
      h += detailRow(
        "别称",
        e.aliases.map((a) => `<button class="chip-link" type="button" data-action="jump-search" data-val="${esc(a)}">${esc(a)}</button>`).join(""),
      );
    }
    if (e.forms && e.forms.length) {
      h += detailRow("变形", e.forms.map((f) => `<span class="vocab-tag">${esc(f[0])}${f[1] ? ` · ${esc(f[1])}` : ""}</span>`).join(""));
    }
    if (e.origins && e.origins.length) {
      h +=
        `<div class="detail-sec"><h4>词语来源</h4>` +
        e.origins
          .map(
            (o) =>
              `<div class="item"><b>${esc(LANGS[o[0]] || o[0])}</b> · ${esc(o[1])}${o[2] ? `<br><small>原意：${esc(o[2])}</small>` : ""}</div>`,
          )
          .join("") +
        `</div>`;
    }
    if (e.morph && e.morph.length) {
      h +=
        `<div class="detail-sec"><h4>构词拆解</h4>` +
        e.morph.map((m) => `<div class="item"><b>${esc(m[0])}</b> <small>[${esc(ROLE_CN[m[1]] || m[1])}]</small> ${esc(m[2])}</div>`).join("") +
        `</div>`;
    }
    if (e.conf && e.conf.length) {
      h +=
        `<div class="detail-sec"><h4>易混词</h4><div>` +
        e.conf.map((c) => `<button class="chip-link" type="button" data-action="jump-search" data-val="${esc(c)}">${esc(c)}</button>`).join("") +
        `</div></div>`;
    }
    if (e.ex && e.ex.length) {
      h +=
        `<div class="detail-sec"><h4>例词 / 例句</h4>` +
        e.ex
          .map((x) => {
            const parts = String(x)
              .split(/[；;]/)
              .map((s) => s.trim())
              .filter(Boolean);
            return parts.length > 1
              ? `<div class="ex-line"><div class="en">${esc(parts[0])}</div><div class="zh">${esc(parts.slice(1).join("；"))}</div></div>`
              : `<div class="ex-line">${esc(x)}</div>`;
          })
          .join("") +
        `</div>`;
    }
    if (e.remark) {
      h += `<div class="detail-sec"><h4>备注</h4><div class="remark-box">${esc(e.remark)}</div></div>`;
    }

    h +=
      `<div class="quick-quiz">` +
      `<button class="btn-secondary vocab-btn-sm" type="button" data-action="jump-search" data-val="${esc(e.w)}">检索相关词</button>` +
      `${(e.tier || "core") === "core" ? `<button class="btn-secondary vocab-btn-sm" type="button" data-action="quiz-single" data-id="${esc(e.id)}">用这个词出题</button>` : ""}` +
      `<button class="btn-secondary vocab-btn-sm" type="button" data-action="close-detail">关闭</button>` +
      `</div>`;

    $("detailBody").innerHTML = h;
  }

  function speak(text) {
    if (!("speechSynthesis" in window)) {
      toast("当前浏览器不支持语音朗读");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.rate = 0.88;
      window.speechSynthesis.speak(u);
    } catch {
      toast("朗读启动失败");
    }
  }

  /* ---------- Quiz Engine ---------- */
  function isRecogOnly(c) {
    return c.tier === "recog" || c.tier === "ext" || c.scope === "recog" || c.scope === "ext";
  }

  function allowedQTypes(c) {
    return isRecogOnly(c) ? ["mixed", ...RECOG_TYPES] : ["mixed", ...Object.keys(QTYPES)];
  }

  function setCfg(k, v) {
    state.cfg[k] = v;
    if (k === "scope" && (v === "recog" || v === "ext")) state.cfg.tier = "all";
    if (
      k === "tier" &&
      (v === "recog" || v === "ext") &&
      ((state.cfg.scope === "recog" && v !== "recog") || (state.cfg.scope === "ext" && v !== "ext"))
    ) {
      state.cfg.scope = "";
    }
    if (!allowedQTypes(state.cfg).includes(state.cfg.qtype)) {
      state.cfg.qtype = "mixed";
      toast("该层级只支持识别类题型，已切回混合题型");
    }
    renderSetup();
  }

  function quizPool(c) {
    let pool = ENTRIES.slice();
    if (c.scope === "ext") pool = pool.filter((e) => e.tier === "ext");
    else if (c.scope === "recog") pool = pool.filter((e) => e.tier === "recog");
    else if (c.scope === "fav") pool = pool.filter((e) => state.fav.includes(e.id));
    else if (c.scope === "wrong") {
      const wrongSet = new Set(getWrongIds());
      pool = pool.filter((e) => wrongSet.has(e.id));
    } else if (c.scope) {
      pool = pool.filter((e) => hasSubj(e, c.scope));
    }
    if (c.topic) pool = pool.filter((e) => (e.cats || []).some((x) => x[1] === c.topic));
    if (c.tier !== "all") pool = pool.filter((e) => (e.tier || "core") === c.tier);
    return pool;
  }

  function renderQuizView() {
    if (!state.quiz || state.quiz.mode === "setup") renderSetup();
    else if (state.quiz.mode === "run") renderQuestion();
    else renderResult();
  }

  function renderSetup() {
    $("quizRun").classList.add("hidden");
    $("quizResult").classList.add("hidden");
    $("quizSetup").classList.remove("hidden");

    const c = state.cfg;
    const scopeOpts = [
      ["", "全部学科"],
      ...SUBJ_ORDER.map((s) => [s, SUBJ[s]]),
      ["recog", "仅辨识词"],
      ["ext", "仅认识词"],
      ["fav", `我的收藏 (${state.fav.length})`],
      ["wrong", `错词本 (${getWrongIds().length})`],
    ];
    const topics = c.scope && !["ext", "recog", "fav", "wrong"].includes(c.scope) ? topicsOf(c.scope) : [];
    if (c.topic && !topics.includes(c.topic)) c.topic = "";
    const reqScope = c.scope && Object.hasOwn(SUBJ, c.scope) ? c.scope : "";
    const scopeReady = isScopeLoaded(reqScope);
    const pool = scopeReady ? quizPool(c) : [];

    let h =
      `<div class="quiz-setup">` +
      `<div class="vocab-card vocab-pad">` +
      `<h2 class="vocab-section-title">练习范围</h2>` +
      `<div class="setup-group"><label>学科 / 来源</label><div class="opt-grid">` +
      scopeOpts
        .map(
          ([v, l]) =>
            `<button class="opt ${c.scope === v ? "on" : ""}" type="button" data-action="cfg" data-key="scope" data-val="${esc(v)}">${esc(l)}</button>`,
        )
        .join("") +
      `</div></div>`;

    if (topics.length) {
      h +=
        `<div class="setup-group"><label>主题（可不限）</label><div class="opt-grid">` +
        `<button class="opt ${!c.topic ? "on" : ""}" type="button" data-action="cfg" data-key="topic" data-val="">全部主题</button>` +
        topics
          .map(
            (t) =>
              `<button class="opt ${c.topic === t ? "on" : ""}" type="button" data-action="cfg" data-key="topic" data-val="${esc(t)}">${esc(t)}</button>`,
          )
          .join("") +
        `</div></div>`;
    }

    h +=
      `<div class="setup-group"><label>词库层级</label><div class="opt-grid">` +
      [
        ["all", "全部层级"],
        ["core", "仅掌握词"],
        ["recog", "仅辨识词"],
        ["ext", "仅认识词"],
      ]
        .map(
          ([v, l]) =>
            `<button class="opt ${c.tier === v ? "on" : ""}" type="button" data-action="cfg" data-key="tier" data-val="${v}">${l}</button>`,
        )
        .join("") +
      `</div></div>` +
      `<div class="setup-group"><label>题量</label><div class="opt-grid">` +
      [5, 10, 15, 20, 30]
        .map(
          (n) =>
            `<button class="opt ${c.count === n ? "on" : ""}" type="button" data-action="cfg" data-key="count" data-val="${n}">${n} 题</button>`,
        )
        .join("") +
      `</div></div></div>` +
      `<div class="vocab-card vocab-pad">` +
      `<h2 class="vocab-section-title">题型选择 <small>${isRecogOnly(c) ? "辨识 / 认识词仅限识别类" : "按词条层级自动匹配"}</small></h2>` +
      `${
        isRecogOnly(c)
          ? `<div class="qtype-note"><b>已限制题型：</b>当前范围只要求认识中英文含义，不要求拼写，因此仅开放「看英文选中文」「判断配对」。</div>`
          : ""
      }` +
      `<div class="setup-group"><div class="qtype-list">` +
      `<button class="qtype-item wide ${c.qtype === "mixed" ? "on" : ""}" type="button" data-action="cfg" data-key="qtype" data-val="mixed">` +
      `<b>混合题型（推荐）</b><small>按词条层级自动搭配拼写、互译、选择与词源题</small></button>` +
      Object.entries(QTYPES)
        .map(([k, t]) => {
          const ok = allowedQTypes(c).includes(k);
          return `<button class="qtype-item ${c.qtype === k ? "on" : ""}" type="button" ${ok ? `data-action="cfg" data-key="qtype" data-val="${k}"` : 'disabled title="该层级不考此项"'}><b>${esc(t.label)}</b><small>${ok ? esc(t.desc) : "当前层级不开放（不要求拼写）"}</small></button>`;
        })
        .join("") +
      `</div></div>` +
      `<div class="setup-summary">当前范围：<b>${scopeReady ? pool.length : "加载中…"}</b>${scopeReady ? " 条词条" : ""}<br><span class="vocab-muted">实际题数 = min(设定题量, 可选词条数)；答错词条会自动加入错词本。</span></div>` +
      `<button class="btn-primary setup-start-btn" type="button" data-action="start-quiz" ${scopeReady && pool.length ? "" : "disabled"}>开始练习 →</button>` +
      `<div class="setup-hint">拉丁学名与英文名并存时：识别类题双显示并标注「拉丁 / 英文」，填空题两者任填其一即可。判分忽略大小写、全角/半角与首尾标点，支持别名与复数。</div>` +
      `</div></div>`;

    $("quizSetup").innerHTML = h;

    if (!scopeReady) {
      const token = ++renderToken;
      ensureScope(reqScope)
        .then(() => {
          if (token === renderToken && state.view === "quiz" && (!state.quiz || state.quiz.mode === "setup")) {
            renderSetup();
          }
        })
        .catch(() => {});
    }
  }

  function eligibleTypes(e) {
    const t = RECOG_TYPES.slice();
    if ((e.tier || "core") === "core") {
      t.push("zh2en_ch", "zh2en", "en2zh");
      if (/^[A-Za-z][A-Za-z\- ]{2,}$/.test(e.w)) t.push("spell");
      if (e.morph && e.morph.length >= 2 && e.morph.some((m) => m[2])) t.push("morph");
      if (e.origins && e.origins.length && LANGS[e.origins[0][0]]) t.push("etym");
    }
    return t;
  }

  function normZh(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/[\s，,。.;；、（）()【】\[\]"'`·:：!！?？\-]/g, "");
  }

  function zhAnswers(zh) {
    const parts = [];
    String(zh || "")
      .split(/[，,、；;/／]|或|（|\)|\(/g)
      .forEach((p) => {
        const x = normZh(p);
        if (x) parts.push(x);
      });
    return [...new Set(parts)];
  }

  function stripCase(s) {
    return String(s == null ? "" : s)
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/\u3000/g, " ")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[；;。.,!！?？:：、]+$/g, "");
  }

  function englishAnswers(e) {
    const base = [e.w, e.en, ...(e.aa || []), ...(e.aliases || []), ...(e.forms || []).map((f) => f[0])];
    const out = new Set();
    const add = (s) => {
      const x = stripCase(s);
      if (x) {
        out.add(x);
        out.add(x.replace(/-$/, ""));
      }
    };
    base.forEach((a) => {
      if (!a) return;
      add(a);
      stripCase(a)
        .split(/\s*,\s*|\s+or\s+/)
        .forEach((part) => {
          const p = part.trim();
          if (p.length >= 3) add(p);
        });
    });
    return [...out];
  }

  function makeQuestion(e, cfgType, pool) {
    const types = eligibleTypes(e);
    let type;
    if (cfgType && cfgType !== "mixed") {
      type = types.includes(cfgType) ? cfgType : (e.tier || "core") === "core" ? "zh2en_ch" : "en2zh_ch";
    } else {
      type = sample(types, 1)[0];
    }
    const q = { id: e.id, type, e };
    const distractPool = pool.filter((x) => x.id !== e.id);
    const fallback = ENTRIES.filter((x) => x.id !== e.id);

    const pickFrom = (src, keyFn, correctText, n = 3) => {
      const seen = new Set([correctText.toLowerCase()]);
      const out = [];
      const candidates = shuffle(src.length >= n * 6 ? src : fallback);
      for (const x of candidates) {
        const v = keyFn(x);
        if (!v || seen.has(v.toLowerCase())) continue;
        seen.add(v.toLowerCase());
        out.push(v);
        if (out.length >= n) break;
      }
      while (out.length < n) out.push(`（备选 ${out.length + 1}）`);
      return out;
    };

    const pickEntries = (src, n = 3) => {
      const seen = new Set([e.w.toLowerCase()]);
      if (e.en) seen.add(e.en.toLowerCase());
      const out = [];
      for (const x of shuffle(src.length >= n * 6 ? src : fallback)) {
        if (seen.has(x.w.toLowerCase()) || (x.en && seen.has(x.en.toLowerCase()))) continue;
        seen.add(x.w.toLowerCase());
        if (x.en) seen.add(x.en.toLowerCase());
        out.push(x);
        if (out.length >= n) break;
      }
      while (out.length < n) out.push({ id: `pad${out.length}`, w: `（备选 ${out.length + 1}）`, en: "", tags: [] });
      return out;
    };

    if (type === "en2zh_ch" || type === "morph") {
      const opts = [e.zh, ...pickFrom(distractPool, (x) => x.zh, e.zh)];
      q.baseOptions = sortBaseOptions(opts.map((t) => ({ text: t, correct: t === e.zh })));
      q.options = orderQuizOptions(q.baseOptions);
      q.stem = e.w;
      q.stemHtml = isDual(e) ? dualHtml(e) : "";
      q.prompt = type === "morph" ? "根据构词成分推断词义" : "选出正确的中文释义";
      if (type === "morph") {
        q.morphHint = e.morph.map((m) => `${m[0]} [${ROLE_CN[m[1]] || m[1]}]`).join(" + ");
      }
    } else if (type === "zh2en_ch") {
      const opts = [e, ...pickEntries(distractPool, 3)];
      q.baseOptions = sortBaseOptions(opts.map((x) => ({ text: x.w, html: dualHtml(x), correct: x.id === e.id })));
      q.options = orderQuizOptions(q.baseOptions);
      q.stem = e.zh;
      q.prompt = isDual(e) ? "选出对应的拉丁学名 / 英文名" : "选出对应的英文";
    } else if (type === "tf") {
      const ok = Math.random() < 0.5;
      let zh = e.zh;
      if (!ok) {
        const src = distractPool.length ? distractPool : fallback;
        const wrongs = src.filter((x) => normZh(x.zh) !== normZh(e.zh) && Math.abs(x.zh.length - e.zh.length) <= 6);
        zh = (wrongs.length ? sample(wrongs, 1)[0] : sample(src, 1)[0]).zh;
      }
      q.statement = { en: e.w, zh, html: isDual(e) ? dualHtml(e) : "" };
      q.answer = ok;
      q.options = [
        { text: "正确 · 配对一致", value: true, correct: ok },
        { text: "错误 · 配对不一致", value: false, correct: !ok },
      ];
      q.stem = "判断下列英中配对是否正确";
    } else if (type === "etym") {
      const correct = LANGS[e.origins[0][0]];
      const all = Object.values(LANGS).filter((x) => x !== correct);
      const opts = [correct, ...sample(all, 3)];
      q.baseOptions = sortBaseOptions(opts.map((t) => ({ text: t, correct: t === correct })));
      q.options = orderQuizOptions(q.baseOptions);
      q.stem = e.origins[0][1] || e.w;
      q.prompt = "该词（或词根）主要来源于哪种语言？";
    } else if (type === "spell") {
      const spellModel = buildSpellModel(e.w);
      const masked = e.w
        .split(/(\s+)/)
        .map((part) => {
          const m = part.match(/^(-?)([A-Za-z])(.*)$/);
          return m ? m[1] + m[2] + m[3].replace(/[A-Za-z]/g, "_") : part;
        })
        .join("");
      q.stem = e.zh;
      q.mask = masked;
      q.spellModel = spellModel;
      q.maskLabel = isDual(e) ? "拉丁学名拼写提示" : "拼写提示";
      q.prompt = isDual(e) ? "按拉丁学名逐格补全（也可切换输入英文名，任一即可）" : "直接键盘输入，字母会逐格填入横线";
      q.accepted = e.aa;
    } else {
      q.stem = type === "zh2en" ? e.zh : e.w;
      q.stemHtml = type === "en2zh" && isDual(e) ? dualHtml(e) : "";
      q.prompt =
        type === "zh2en"
          ? isDual(e)
            ? "写出对应的拉丁学名或英文名（任一即可，也支持复数形式）"
            : "写出对应的英文（接受别名 / 复数 / 拉丁学名）"
          : "写出对应的中文释义";
      q.accepted = e.aa;
    }
    return q;
  }

  function checkAnswerText(q, user) {
    const u = stripCase(user);
    if (!u) return false;
    if (q.type === "en2zh") {
      const n = normZh(u);
      return zhAnswers(q.e.zh).some((p) => n === p || (n.length >= 2 && (n.includes(p) || p.includes(n))));
    }
    const candidates =
      q.type === "zh2en" || q.type === "spell"
        ? englishAnswers(q.e)
        : (q.accepted || q.e.aa || [q.e.w]).map(stripCase);
    return candidates.some((x) => u === x || u.replace(/-$/, "") === x.replace(/-$/, ""));
  }

  function makeEmptyAnswer() {
    return {
      user: "",
      checked: false,
      correct: false,
      spellChars: [],
      spellHintConsumed: {},
      freeText: false,
    };
  }

  function startQuiz() {
    const c = state.cfg;
    const reqScope = c.scope && Object.hasOwn(SUBJ, c.scope) ? c.scope : "";
    if (!isScopeLoaded(reqScope)) {
      const token = ++renderToken;
      toast("正在加载词库…");
      ensureScope(reqScope)
        .then(() => {
          if (token === renderToken) startQuiz();
        })
        .catch(() => {
          toast("词库加载失败，请刷新重试");
        });
      return;
    }
    const pool = quizPool(c);
    if (!pool.length) {
      toast("该条件下没有可选词条");
      return;
    }
    const chosen = shuffle(pool).slice(0, Math.min(c.count, pool.length));
    const questions = chosen.map((e) => makeQuestion(e, c.qtype, pool));
    state.quiz = {
      mode: "run",
      cfg: { ...c },
      questions,
      answers: questions.map(makeEmptyAnswer),
      idx: 0,
      start: Date.now(),
    };
    go("quiz");
  }

  function startQuizFor(id) {
    closeDetail();
    const e = BY_ID[id];
    if (!e) return;
    const eligible = eligibleTypes(e);
    const qt = eligible.includes("zh2en") ? "zh2en" : eligible[0];
    state.quiz = {
      mode: "run",
      cfg: { scope: "single", tier: e.tier || "core", qtype: qt, count: 1 },
      questions: [makeQuestion(e, qt, ENTRIES)],
      answers: [makeEmptyAnswer()],
      idx: 0,
      start: Date.now(),
    };
    go("quiz");
  }

  function stdAnswerHtml(q) {
    const e = q.e;
    if (q.type === "tf") return q.answer ? "配对正确" : "配对错误";
    if (q.type === "etym") return esc(LANGS[e.origins[0][0]] || e.origins[0][0]);
    if (q.type === "en2zh" || q.type === "en2zh_ch" || q.type === "morph") return esc(e.zh);
    return dualInline(e);
  }

  function recordAnswer(entryId, ok) {
    const now = Date.now();
    state.stats.answered += 1;
    if (ok) state.stats.correct += 1;
    saveJson(STORAGE_KEYS.stats, state.stats);

    const prev = state.records[entryId] || { attempts: 0, wrongCount: 0, status: "unseen", updatedAt: 0 };
    state.records[entryId] = {
      attempts: (Number(prev.attempts) || 0) + 1,
      wrongCount: (Number(prev.wrongCount) || 0) + (ok ? 0 : 1),
      status: ok ? "correct" : "wrong",
      updatedAt: now,
    };
    saveJson(STORAGE_KEYS.records, state.records);
    renderNav();
  }

  function renderSpellSlotsHtml(q, a) {
    const model = q.spellModel;
    const chars = Array.isArray(a.spellChars) ? a.spellChars : [];
    const activeIdx = a.checked ? -1 : chars.length;

    const renderItem = (item, wordIdx) => {
      if (item.kind === "hint") {
        return `<span class="spell-slot is-hint" data-spell-hint="${wordIdx}">${esc(item.ch)}</span>`;
      }
      if (item.kind === "sep") {
        return `<span class="spell-sep">${esc(item.ch)}</span>`;
      }
      const ch = chars[item.slotIdx] || "";
      const classes = ["spell-slot", "is-blank"];
      if (ch) classes.push("is-filled");
      if (!a.checked && item.slotIdx === activeIdx) classes.push("is-active");
      if (a.checked) {
        if (a.correct) {
          classes.push("is-right");
        } else if (ch && ch.toLowerCase() === item.expectedLower) {
          classes.push("is-right");
        } else {
          classes.push("is-wrong");
        }
      }
      return `<span class="${classes.join(" ")}" data-slot-idx="${item.slotIdx}">${ch ? esc(ch) : "&nbsp;"}</span>`;
    };

    const wordsHtml = model.words
      .map((items, wordIdx) => {
        const parts = [];
        let current = [];
        for (const item of items) {
          current.push(item);
          if (item.kind === "sep" && item.ch === "-") {
            parts.push(current);
            current = [];
          }
        }
        if (current.length) parts.push(current);

        const inner = parts
          .map((part) => `<span class="spell-part">${part.map((item) => renderItem(item, wordIdx)).join("")}</span>`)
          .join("");
        return `<span class="spell-word">${inner}</span>`;
      })
      .join("");

    const filledCount = chars.length;
    const totalBlanks = model.blanks.length;
    const wordCount = model.words.length;
    const maskText = q.mask || "";
    const hintDesc =
      `${q.maskLabel || "拼写提示"}：${maskText}` +
      (wordCount > 1 ? `（共 ${wordCount} 个词，空格分隔，需填 ${totalBlanks} 个字母）` : `（共需填 ${totalBlanks} 个字母）`);

    return (
      `<div class="spell-stage ${a.checked ? "is-checked" : ""}" id="spellStage" data-action="focus-spell">` +
      `<span id="spellHintDesc" class="sr-only">${esc(hintDesc)}</span>` +
      `<input class="spell-hidden-input" id="answerInput" type="text" inputmode="text" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" ` +
      `aria-label="补全拼写输入（共需填入 ${totalBlanks} 个字母）" aria-describedby="spellHintDesc" value="${esc(chars.join(""))}" ${a.checked ? "disabled" : ""} />` +
      `<div class="spell-words" aria-hidden="true">${wordsHtml}</div>` +
      `<div class="spell-meta">` +
      `<span class="spell-meta-left">` +
      `<span id="spellProgress" class="spell-progress" aria-live="polite" aria-atomic="true">${filledCount} / ${totalBlanks} 字母</span>` +
      `<span id="spellImeHint" class="spell-ime-hint" aria-live="polite">输入法拼写中…</span>` +
      `</span>` +
      `${!a.checked ? `<button class="spell-mode-link" type="button" data-action="toggle-spell-mode">${isDual(q.e) ? "改填英文名 / 文本框输入" : "改用文本框输入"}</button>` : ""}` +
      `</div></div>`
    );
  }

  function getActiveSpellSlotIndex(q, a, fallbackIndex) {
    if (a.checked) return -1;
    const inp = $("answerInput");
    if (inp && typeof inp.selectionStart === "number") {
      return Math.max(0, Math.min(inp.selectionStart, q.spellModel.blanks.length));
    }
    return fallbackIndex;
  }

  function updateSpellSlotsDom(q, a, { pulsedWordIdx = -1, changedIndex = -1 } = {}) {
    const stage = $("spellStage");
    if (!stage || !q.spellModel) return;
    const chars = Array.isArray(a.spellChars) ? a.spellChars : [];
    const activeIdx = getActiveSpellSlotIndex(q, a, chars.length);

    stage.querySelectorAll("[data-slot-idx]").forEach((el) => {
      const idx = Number(el.dataset.slotIdx);
      const ch = chars[idx] || "";
      el.textContent = ch || "\u00A0";
      el.classList.toggle("is-filled", Boolean(ch));
      el.classList.toggle("is-active", !a.checked && idx === activeIdx);
      if (idx === changedIndex && ch) {
        el.classList.remove("is-pop");
        void el.offsetWidth;
        el.classList.add("is-pop");
      }
    });

    if (pulsedWordIdx >= 0) {
      const hintEl = stage.querySelector(`[data-spell-hint="${pulsedWordIdx}"]`);
      if (hintEl) {
        hintEl.classList.remove("is-hint-pulse");
        void hintEl.offsetWidth;
        hintEl.classList.add("is-hint-pulse");
      }
    }

    const prog = $("spellProgress");
    if (prog) prog.textContent = `${chars.length} / ${q.spellModel.blanks.length} 字母`;
  }

  function renderQuestion() {
    $("quizSetup").classList.add("hidden");
    $("quizResult").classList.add("hidden");
    $("quizRun").classList.remove("hidden");

    const s = state.quiz;
    const q = s.questions[s.idx];
    const a = s.answers[s.idx];
    const e = q.e;
    const pct = Math.round((s.idx / s.questions.length) * 100);
    const isFav = state.fav.includes(e.id);
    const useSpellSlots = q.type === "spell" && q.spellModel && q.spellModel.blanks.length > 0 && !a.freeText;

    let h =
      `<div class="quiz-card">` +
      `<div class="progress-wrap">` +
      `<div class="progress"><i style="width:${Math.max(4, pct)}%"></i></div>` +
      `<div class="progress-txt">第 ${s.idx + 1} / ${s.questions.length} 题</div></div>` +
      `<div class="vocab-card vocab-pad">` +
      `<div class="q-head">` +
      `<span class="q-type-tag">${esc(QTYPES[q.type].label)}</span>` +
      `<span class="vocab-tag ${TIER_TAG[e.tier] || "core"}">${TIER_LABEL[e.tier] || "掌握词"}</span>` +
      `${e.t !== "word" && e.origins && e.origins[0] ? `<span class="vocab-tag lang">${esc(LANGS[e.origins[0][0]] || e.origins[0][0])}来源</span>` : ""}` +
      `<span class="q-head-subj">${esc(SUBJ[e.subj] || "")}</span>` +
      `</div>` +
      `<div class="q-stage">` +
      `<div class="q-prompt">${esc(q.prompt || "请选择或填写答案")}</div>` +
      `<div class="q-stem ${q.type === "en2zh" || q.type === "zh2en_ch" || q.type === "spell" || q.stemHtml ? "small" : ""}">${q.stemHtml || esc(q.stem || "")}</div>`;

    if (q.morphHint) h += `<div class="q-hint">构词：<b>${esc(q.morphHint)}</b></div>`;
    if (q.mask && !useSpellSlots) {
      h += `<div class="q-hint">${esc(q.maskLabel || "拼写提示")}：</div><div class="q-hint q-spell">${esc(q.mask)}</div>`;
    }
    if (q.statement) {
      h += `<div class="q-statement">${q.statement.html || esc(q.statement.en)} <span class="vocab-muted">=</span> ${esc(q.statement.zh)}</div>`;
    }

    if (useSpellSlots) {
      h += `<div class="q-hint">${esc(q.maskLabel || "拼写提示")}：</div>`;
      h += renderSpellSlotsHtml(q, a);
      h += `<div class="q-hint">直接敲空白字母或完整输入均可，自动跳过首字母与空格，按回车提交</div>`;
    } else if (QTYPES[q.type].input) {
      h +=
        `<input class="q-input" id="answerInput" autocomplete="off" spellcheck="false" ` +
        `placeholder="${q.type === "en2zh" ? "输入中文释义" : isDual(e) ? "输入拉丁学名或英文名" : "输入英文答案"}" ` +
        `value="${esc(a.user)}" ${a.checked ? "disabled" : ""} />` +
        `<div class="q-hint">${
          q.type === "en2zh"
            ? "输入中文，按回车提交"
            : isDual(e)
              ? "拉丁学名或英文名任选其一，忽略大小写，按回车提交"
              : "忽略大小写，按回车提交；支持别名、复数及拉丁学名"
        }${q.type === "spell" && q.spellModel && !a.checked ? ` · <button class="spell-mode-link" type="button" data-action="toggle-spell-mode">切回逐格拼写</button>` : ""}</div>`;
    } else {
      h +=
        `<div class="q-options">` +
        q.options
          .map((o, i) => {
            let cls = a.checked ? "is-locked" : "";
            if (a.checked) {
              if (o.correct) cls += " right";
              else if (o.value === a.user || o.text === a.user) cls += " wrong";
            }
            return (
              `<div class="q-opt ${cls}" role="button" tabindex="${a.checked ? "-1" : "0"}" aria-disabled="${a.checked ? "true" : "false"}" data-action="choose-opt" data-idx="${i}">` +
              `<span class="idx">${String.fromCharCode(65 + i)}</span><span>${o.html || esc(o.text)}</span>` +
              `</div>`
            );
          })
          .join("") +
        `</div>`;
    }

    if (a.checked) {
      h +=
        `<div class="feedback ${a.correct ? "ok" : "no"}">` +
        `<div class="feedback-head">${a.correct ? "✓ 回答正确" : "✗ 回答错误"}</div>` +
        `<div class="ans">标准答案：<b>${stdAnswerHtml(q)}</b>${["zh2en", "spell", "zh2en_ch"].includes(q.type) && e.zh ? ` · ${esc(e.zh)}` : ""}</div>` +
        `${q.type === "zh2en" || q.type === "spell" ? `<div class="extra">可接受答案：${esc((q.accepted || e.aa || [e.w]).join(" / "))}</div>` : ""}` +
        `${e.origins && e.origins[0] ? `<div class="extra">词源：${esc(LANGS[e.origins[0][0]] || e.origins[0][0])} ${esc(e.origins[0][1])}</div>` : ""}` +
        `${e.remark ? `<div class="extra">备注：${esc(e.remark.slice(0, 140))}</div>` : ""}` +
        `<div class="feedback-actions">` +
        `<button class="btn-secondary vocab-btn-sm" type="button" data-action="open-detail" data-id="${esc(e.id)}">查看完整词条</button>` +
        `<button class="btn-secondary vocab-btn-sm" type="button" data-action="toggle-fav" data-id="${esc(e.id)}">${isFav ? "★ 已收藏" : "☆ 收藏本题词条"}</button>` +
        `</div></div>`;
    }

    h +=
      `</div><div class="q-foot">` +
      `<div class="q-foot-group">` +
      `<button class="btn-secondary vocab-btn-sm" type="button" data-action="quiz-prev" aria-label="上一题" title="上一题" ${s.idx === 0 ? "disabled" : ""}>←</button>` +
      `<button class="btn-secondary vocab-btn-sm" type="button" data-action="open-detail" data-id="${esc(e.id)}">${isFav ? "★ 详情" : "词条详情"}</button>` +
      `</div><div class="q-foot-group">` +
      `${
        !a.checked
          ? `<button class="btn-primary" type="button" data-action="submit-answer">检查</button>`
          : s.idx < s.questions.length - 1
            ? `<button class="btn-primary" type="button" data-action="quiz-next" aria-label="下一题" title="下一题">→</button>`
            : `<button class="btn-primary" type="button" data-action="quiz-finish">成绩</button>`
      }` +
      `</div></div></div></div>`;

    imeComposing.answerInput = false;
    $("quizRun").innerHTML = h;
    if (QTYPES[q.type].input && !a.checked) {
      const inp = $("answerInput");
      if (inp) {
        inp.focus();
        if (useSpellSlots) {
          const end = inp.value.length;
          try {
            inp.setSelectionRange(end, end);
          } catch {}
        }
      }
    }
  }

  function chooseOption(idx) {
    const s = state.quiz;
    if (!s || s.mode !== "run") return;
    const q = s.questions[s.idx];
    const a = s.answers[s.idx];
    if (a.checked) return;
    const o = q.options[idx];
    if (!o) return;
    a.user = o.value !== undefined ? o.value : o.text;
    a.correct = !!o.correct;
    a.checked = true;
    recordAnswer(q.id, a.correct);
    renderQuestion();
    if (a.correct) scheduleAutoNext(s, s.idx);
  }

  function submitAnswer() {
    const s = state.quiz;
    if (!s || s.mode !== "run") return;
    const q = s.questions[s.idx];
    const a = s.answers[s.idx];
    if (a.checked) return;
    const useSpellSlots = q.type === "spell" && q.spellModel && q.spellModel.blanks.length > 0 && !a.freeText;
    const inp = $("answerInput");
    let u = "";
    if (useSpellSlots) {
      if (!a.spellChars || a.spellChars.length === 0) {
        toast("请先补全字母");
        if (inp) inp.focus();
        return;
      }
      u = composeSpellAnswer(q.spellModel, a.spellChars).trim();
    } else {
      u = inp ? inp.value.trim() : "";
      if (!u) {
        toast("请先填写答案");
        if (inp) inp.focus();
        return;
      }
    }
    a.user = u;
    a.correct = checkAnswerText(q, u);
    a.checked = true;
    recordAnswer(q.id, a.correct);
    renderQuestion();
    if (a.correct) scheduleAutoNext(s, s.idx);
  }

  function finishQuiz() {
    const s = state.quiz;
    if (!s) return;
    if (s.answers.some((a) => !a.checked)) {
      toast("还有题目未作答");
      return;
    }
    const correct = s.answers.filter((a) => a.correct).length;
    const total = s.questions.length;
    const pct = Math.round((correct / total) * 100);
    state.stats.sessions += 1;

    const scopeLabel = s.cfg.scope
      ? s.cfg.scope === "fav"
        ? "收藏"
        : s.cfg.scope === "wrong"
          ? "错词本"
          : s.cfg.scope === "ext"
            ? "认识词"
            : s.cfg.scope === "recog"
              ? "辨识词"
              : SUBJ[s.cfg.scope] || s.cfg.scope
      : "全部学科";
    const label =
      scopeLabel +
      (s.cfg.tier && s.cfg.tier !== "all" ? ` · ${TIER_LABEL[s.cfg.tier] || s.cfg.tier}` : "") +
      (s.cfg.topic ? ` / ${s.cfg.topic}` : "");
    state.stats.recent = [{ label, correct, total, pct, at: Date.now() }, ...(state.stats.recent || [])].slice(0, 10);
    saveJson(STORAGE_KEYS.stats, state.stats);

    s.mode = "result";
    renderQuizView();
  }

  function renderResult() {
    $("quizSetup").classList.add("hidden");
    $("quizRun").classList.add("hidden");
    $("quizResult").classList.remove("hidden");

    const s = state.quiz;
    const total = s.questions.length;
    const correct = s.answers.filter((a) => a.correct).length;
    const pct = Math.round((correct / total) * 100);
    const wrongs = s.questions.map((q, i) => ({ q, a: s.answers[i] })).filter((x) => !x.a.correct);

    let h =
      `<div class="quiz-card"><div class="vocab-card vocab-pad">` +
      `<div class="result-head"><div class="result-score">${pct}%</div>` +
      `<div class="result-sub">答对 <b>${correct}</b> / ${total} 题 · 用时 ${Math.max(1, Math.round((Date.now() - s.start) / 60000))} 分钟</div></div>` +
      `<div class="result-actions">` +
      `${
        wrongs.length
          ? `<button class="btn-primary" type="button" data-action="retry-wrong">错题重练 (${wrongs.length})</button>` +
            `<button class="btn-secondary" type="button" data-action="fav-wrong">收藏全部错题</button>`
          : ""
      }` +
      `<button class="btn-secondary" type="button" data-action="quiz-reset">重新设置</button>` +
      `<button class="btn-secondary" type="button" data-action="go" data-view="home">返回总览</button>` +
      `</div>`;

    if (wrongs.length) {
      h += `<h3 class="vocab-section-title">错题回顾 <small>${wrongs.length} 题（已自动收入错词本）</small></h3>`;
      h += wrongs
        .map(({ q, a }) => {
          const e = q.e;
          const stemShow =
            q.type === "tf"
              ? `${q.statement.html || esc(q.statement.en)} = ${esc(q.statement.zh)}`
              : q.type === "en2zh"
                ? q.stemHtml || esc(e.w)
                : esc(e.zh);
          return (
            `<div class="wrong-item"><div class="wi-main">` +
            `<div class="wi-q">${stemShow} <span class="vocab-tag">${esc(QTYPES[q.type].label)}</span></div>` +
            `<div class="wi-a">你的答案：<span class="bad">${esc(a.user || "未作答")}</span> · 正确答案：<span class="good">${stdAnswerHtml(q)}</span>` +
            `${q.type === "zh2en" || q.type === "spell" ? ` · 中文：${esc(e.zh)}` : ""}</div></div>` +
            `<button class="btn-secondary vocab-btn-sm" type="button" data-action="open-detail" data-id="${esc(e.id)}">详情</button></div>`
          );
        })
        .join("");
    } else {
      h += `<div class="vocab-empty"><div class="vocab-empty-icon">🎉</div>全部答对，继续保持！</div>`;
    }

    h += `</div></div>`;
    $("quizResult").innerHTML = h;
  }

  /* ---------- Delegated Event Handlers (Zero inline handlers -> strict CSP) ---------- */
  document.addEventListener("click", (ev) => {
    const target = ev.target instanceof Element ? ev.target.closest("[data-action]") : null;
    if (!target) return;

    // Preserve text selection inside entry rows and option buttons
    const sel = window.getSelection ? window.getSelection() : null;
    if (
      sel &&
      !sel.isCollapsed &&
      (target.classList.contains("vocab-entry-row") || target.classList.contains("q-opt"))
    ) {
      return;
    }

    const action = target.dataset.action;
    if (action === "go") {
      go(target.dataset.view || "home");
    } else if (action === "open-tier") {
      openTier(target.dataset.tier || "core");
    } else if (action === "open-subj") {
      openSubject(target.dataset.val || "");
    } else if (action === "quick-quiz") {
      quickQuiz();
    } else if (action === "clear-search") {
      state.search.q = "";
      const inp = $("searchInput");
      if (inp) {
        inp.value = "";
        inp.focus();
      }
      renderSearch();
    } else if (action === "search-subj") {
      state.search.subj = target.dataset.val || "";
      state.search.limit = 60;
      renderSearch();
    } else if (action === "search-tier") {
      state.search.tier = target.dataset.val || "all";
      state.search.limit = 60;
      renderSearch();
    } else if (action === "search-hist") {
      const idx = Number(target.dataset.idx);
      if (Number.isInteger(idx) && state.hist[idx]) doSearch(state.hist[idx]);
    } else if (action === "clear-hist") {
      state.hist = [];
      saveJson(STORAGE_KEYS.hist, []);
      renderSearch();
    } else if (action === "search-more") {
      state.search.limit += 60;
      renderSearch();
    } else if (action === "browse-subj") {
      state.browse.subj = target.dataset.val || "";
      state.browse.topic = "";
      state.browse.limit = 80;
      const limitSel = $("browseLimit");
      if (limitSel) limitSel.value = "80";
      renderBrowse();
    } else if (action === "browse-tier") {
      state.browse.tier = target.dataset.val || "all";
      state.browse.topic = "";
      state.browse.limit = 80;
      const limitSel = $("browseLimit");
      if (limitSel) limitSel.value = "80";
      renderBrowse();
    } else if (action === "browse-sort") {
      state.browse.sort = target.dataset.val || "topic";
      renderBrowse();
    } else if (action === "browse-more") {
      state.browse.limit += 80;
      renderBrowse();
    } else if (action === "fav-tab") {
      state.favTab = target.dataset.val === "wrong" ? "wrong" : "fav";
      renderFav();
    } else if (action === "fav-subj") {
      state.favSubj = target.dataset.val || "";
      renderFav();
    } else if (action === "quiz-collection") {
      const isWrong = state.favTab === "wrong";
      const ids = isWrong ? getWrongIds() : state.fav;
      if (!ids.length) {
        toast(isWrong ? "错词本还是空的" : "收藏夹还是空的");
        return;
      }
      state.cfg = {
        scope: isWrong ? "wrong" : "fav",
        topic: "",
        tier: "all",
        qtype: "mixed",
        count: Math.min(20, ids.length),
      };
      startQuiz();
    } else if (action === "toggle-fav") {
      ev.stopPropagation();
      toggleFav(target.dataset.id || "");
    } else if (action === "open-detail") {
      openDetail(target.dataset.id || "", target);
    } else if (action === "close-detail") {
      closeDetail();
    } else if (action === "speak") {
      speak(target.dataset.val || "");
    } else if (action === "jump-search") {
      closeDetail();
      doSearch(target.dataset.val || "");
    } else if (action === "quiz-single") {
      startQuizFor(target.dataset.id || "");
    } else if (action === "cfg") {
      const k = target.dataset.key;
      const v = k === "count" ? Number(target.dataset.val) : target.dataset.val || "";
      if (k) setCfg(k, v);
    } else if (action === "start-quiz") {
      startQuiz();
    } else if (action === "focus-spell") {
      const inp = $("answerInput");
      if (inp && !inp.disabled) {
        const slotEl = ev.target instanceof Element ? ev.target.closest("[data-slot-idx]") : null;
        const clickedIdx = slotEl ? Number(slotEl.dataset.slotIdx) : NaN;
        const pos = Number.isFinite(clickedIdx)
          ? Math.max(0, Math.min(clickedIdx, inp.value.length))
          : inp.value.length;
        inp.focus();
        try {
          inp.setSelectionRange(pos, pos);
        } catch {}
        if (state.quiz && state.quiz.mode === "run") {
          const q = state.quiz.questions[state.quiz.idx];
          const a = state.quiz.answers[state.quiz.idx];
          if (q && a && q.type === "spell" && q.spellModel && !a.freeText && !a.checked) {
            updateSpellSlotsDom(q, a);
          }
        }
      }
    } else if (action === "toggle-spell-mode") {
      ev.stopPropagation();
      if (!state.quiz || state.quiz.mode !== "run") return;
      const q = state.quiz.questions[state.quiz.idx];
      const a = state.quiz.answers[state.quiz.idx];
      if (!q || !a || a.checked || !q.spellModel) return;
      a.freeText = !a.freeText;
      if (!a.freeText && a.user) {
        const res = applySpellInput(q.spellModel, [], {}, a.user);
        a.spellChars = res.chars;
        a.spellHintConsumed = res.hintConsumed;
      } else if (a.freeText && a.spellChars && a.spellChars.length) {
        a.user = composeSpellAnswer(q.spellModel, a.spellChars);
      }
      renderQuestion();
    } else if (action === "choose-opt") {
      chooseOption(Number(target.dataset.idx));
    } else if (action === "submit-answer") {
      submitAnswer();
    } else if (action === "quiz-prev") {
      cancelAutoNext();
      if (state.quiz && state.quiz.idx > 0) {
        state.quiz.idx -= 1;
        renderQuestion();
      }
    } else if (action === "quiz-next") {
      cancelAutoNext();
      if (state.quiz && state.quiz.idx < state.quiz.questions.length - 1) {
        state.quiz.idx += 1;
        renderQuestion();
      }
    } else if (action === "quiz-finish") {
      cancelAutoNext();
      finishQuiz();
    } else if (action === "retry-wrong") {
      cancelAutoNext();
      if (!state.quiz) return;
      const items = state.quiz.questions.filter((_, i) => !state.quiz.answers[i].correct);
      state.quiz = {
        mode: "run",
        cfg: state.quiz.cfg,
        questions: items,
        answers: items.map(makeEmptyAnswer),
        idx: 0,
        start: Date.now(),
      };
      renderQuizView();
    } else if (action === "fav-wrong") {
      if (!state.quiz) return;
      state.quiz.questions.forEach((q, i) => {
        if (!state.quiz.answers[i].correct && !state.fav.includes(q.id)) {
          state.fav.unshift(q.id);
        }
      });
      saveJson(STORAGE_KEYS.fav, state.fav);
      renderNav();
      toast("错题词条已全部加入收藏");
    } else if (action === "quiz-reset") {
      cancelAutoNext();
      state.quiz = null;
      renderQuizView();
    }
  });

  const imeComposing = {
    answerInput: false,
    searchInput: false,
    globalSearch: false,
  };

  function syncAnswerInput(inp) {
    if (!inp || !state.quiz || state.quiz.mode !== "run") return;
    const q = state.quiz.questions[state.quiz.idx];
    const a = state.quiz.answers[state.quiz.idx];
    if (!q || !a || a.checked) return;
    if (q.type === "spell" && q.spellModel && q.spellModel.blanks.length > 0 && !a.freeText) {
      const res = applySpellInput(q.spellModel, a.spellChars, a.spellHintConsumed, inp.value);
      a.spellChars = res.chars;
      a.spellHintConsumed = res.hintConsumed;
      a.user = composeSpellAnswer(q.spellModel, a.spellChars);
      const synced = a.spellChars.join("");
      const targetCaret =
        typeof res.caretIndex === "number"
          ? Math.max(0, Math.min(res.caretIndex, synced.length))
          : synced.length;
      if (inp.value !== synced) {
        inp.value = synced;
        try {
          inp.setSelectionRange(targetCaret, targetCaret);
        } catch {}
      }
      updateSpellSlotsDom(q, a, res);
    } else {
      a.user = inp.value;
    }
  }

  function syncSpellCaretDom() {
    if (!state.quiz || state.quiz.mode !== "run") return;
    const q = state.quiz.questions[state.quiz.idx];
    const a = state.quiz.answers[state.quiz.idx];
    if (!q || !a || a.checked || a.freeText) return;
    if (q.type === "spell" && q.spellModel && q.spellModel.blanks.length > 0) {
      updateSpellSlotsDom(q, a);
    }
  }

  // Keyboard activation for div[role="button"] rows & options
  document.addEventListener("keydown", (ev) => {
    const active = document.activeElement;
    if ((ev.key === "Enter" || ev.key === " ") && active instanceof HTMLElement) {
      if (active.matches('.vocab-entry-row[role="button"], .q-opt[role="button"]')) {
        ev.preventDefault();
        active.click();
        return;
      }
    }

    if (ev.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(active?.tagName || "")) {
      if (!isSingleKeyShortcutsEnabled()) return;
      ev.preventDefault();
      go("search");
      const inp = $("searchInput");
      if (inp) inp.focus();
      return;
    }

    if (ev.key === "Enter" && active && active.id === "answerInput") {
      if (isImeComposingEvent(ev, imeComposing.answerInput)) return;
      ev.preventDefault();
      if (state.quiz && state.quiz.mode === "run") {
        const s = state.quiz;
        if (!s.answers[s.idx].checked) submitAnswer();
        else if (s.idx < s.questions.length - 1) {
          s.idx += 1;
          renderQuestion();
        } else {
          finishQuiz();
        }
      }
      return;
    }

    // Smooth typing into spell slots even if user clicked elsewhere on the quiz card
    if (
      state.view === "quiz" &&
      state.quiz &&
      state.quiz.mode === "run" &&
      !$("detailModal")?.open &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(active?.tagName || "") &&
      !isImeComposingEvent(ev, false) &&
      !ev.metaKey &&
      !ev.ctrlKey &&
      !ev.altKey
    ) {
      const s = state.quiz;
      const q = s.questions[s.idx];
      const a = s.answers[s.idx];
      if (ev.key === "Enter" && a && a.checked && !(active instanceof HTMLButtonElement)) {
        ev.preventDefault();
        if (s.idx < s.questions.length - 1) {
          s.idx += 1;
          renderQuestion();
        } else {
          finishQuiz();
        }
        return;
      }
      if (
        q &&
        q.type === "spell" &&
        q.spellModel &&
        a &&
        !a.checked &&
        !a.freeText &&
        (/^[a-zA-Z]$/.test(ev.key) || ev.key === "Backspace")
      ) {
        const inp = $("answerInput");
        if (inp && !inp.disabled) {
          inp.focus();
          const end = inp.value.length;
          try {
            inp.setSelectionRange(end, end);
          } catch {}
        }
      }
    }
  });

  document.addEventListener("compositionstart", (ev) => {
    const id = ev.target && ev.target.id;
    if (id && Object.hasOwn(imeComposing, id)) {
      imeComposing[id] = true;
      if (id === "answerInput") {
        const stage = $("spellStage");
        if (stage) stage.classList.add("is-composing");
      }
    }
  });

  document.addEventListener("compositionend", (ev) => {
    const id = ev.target && ev.target.id;
    if (id && Object.hasOwn(imeComposing, id)) {
      imeComposing[id] = false;
      if (id === "answerInput") {
        const stage = $("spellStage");
        if (stage) stage.classList.remove("is-composing");
        syncAnswerInput(ev.target);
      } else if (id === "searchInput") {
        syncSearchInput();
      }
    }
  });

  document.addEventListener("input", (ev) => {
    if (ev.target && ev.target.id === "answerInput" && state.quiz && state.quiz.mode === "run") {
      if (isImeComposingEvent(ev, imeComposing.answerInput)) return;
      syncAnswerInput(ev.target);
    }
  });

  document.addEventListener("keyup", (ev) => {
    if (ev.target && ev.target.id === "answerInput") {
      if (isImeComposingEvent(ev, imeComposing.answerInput)) return;
      syncSpellCaretDom();
    }
  });

  document.addEventListener("select", (ev) => {
    if (ev.target && ev.target.id === "answerInput") {
      syncSpellCaretDom();
    }
  });

  document.addEventListener("focusin", (ev) => {
    if (ev.target && ev.target.id === "answerInput") {
      const stage = $("spellStage");
      if (stage) stage.classList.add("is-focused");
      syncSpellCaretDom();
    }
  });

  document.addEventListener("focusout", (ev) => {
    if (ev.target && ev.target.id === "answerInput") {
      imeComposing.answerInput = false;
      const stage = $("spellStage");
      if (stage) {
        stage.classList.remove("is-focused");
        stage.classList.remove("is-composing");
      }
    }
  });

  const browseLimit = $("browseLimit");
  if (browseLimit) {
    browseLimit.addEventListener("change", () => {
      state.browse.limit = Number(browseLimit.value) || 80;
      renderBrowse();
    });
  }

  const browseTopicRow = $("browseTopicRow");
  if (browseTopicRow) {
    browseTopicRow.addEventListener("change", (ev) => {
      if (ev.target && ev.target.id === "browseTopic") {
        state.browse.topic = ev.target.value || "";
        state.browse.limit = 80;
        if (browseLimit) browseLimit.value = "80";
        renderBrowse();
      }
    });
  }

  let searchTimer = null;
  const searchInput = $("searchInput");
  function syncSearchInput() {
    if (!searchInput) return;
    state.search.q = searchInput.value;
    state.search.limit = 60;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderSearch, 120);
  }
  if (searchInput) {
    searchInput.addEventListener("input", (ev) => {
      if (isImeComposingEvent(ev, imeComposing.searchInput)) return;
      syncSearchInput();
    });
    searchInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        if (isImeComposingEvent(ev, imeComposing.searchInput)) return;
        saveHistory(searchInput.value);
        renderSearch();
      }
    });
  }

  const globalSearch = $("globalSearch");
  if (globalSearch) {
    globalSearch.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        if (isImeComposingEvent(ev, imeComposing.globalSearch)) return;
        doSearch(globalSearch.value);
        globalSearch.blur();
      }
    });
  }

  const detailDialog = $("detailModal");
  if (detailDialog) {
    detailDialog.addEventListener("click", (ev) => {
      if (ev.target === detailDialog) closeDetail();
    });
    detailDialog.addEventListener("close", () => {
      state.detailId = null;
    });
  }

  // Apply URL query parameters (?subj=..., ?tier=..., ?q=..., ?view=...)
  function applyInitialQuery() {
    const params = new URLSearchParams(location.search);
    const q = (params.get("q") || "").trim();
    const subj = (params.get("subj") || "").trim();
    const tier = (params.get("tier") || "").trim();
    const view = (params.get("view") || "").trim();

    if (q) {
      state.search.q = q;
      if (subj && Object.hasOwn(SUBJ, subj)) state.search.subj = subj;
      if (["core", "recog", "ext"].includes(tier)) state.search.tier = tier;
      if (searchInput) searchInput.value = q;
      go("search");
      return;
    }
    if (subj && Object.hasOwn(SUBJ, subj)) {
      state.browse.subj = subj;
      if (["core", "recog", "ext"].includes(tier)) state.browse.tier = tier;
      go("browse");
      return;
    }
    if (["core", "recog", "ext"].includes(tier)) {
      openTier(tier);
      return;
    }
    if (view && NAV.some((n) => n.id === view)) {
      go(view);
      return;
    }
    go("home");
  }

  function renderReadyApp() {
    const countEl = $("sideCount");
    if (countEl) countEl.textContent = TOTAL_ENTRY_COUNT.toLocaleString();
    renderNav();
    applyInitialQuery();
  }

  async function bootVocabData() {
    const canFetch =
      typeof location !== "undefined" &&
      (location.protocol === "http:" || location.protocol === "https:") &&
      typeof fetch === "function";

    if (canFetch) {
      try {
        const res = await fetch("data/manifest.json", { cache: "no-cache" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const manifest = await res.json();
        if (
          !manifest ||
          typeof manifest !== "object" ||
          !manifest.subjects ||
          typeof manifest.entryCount !== "number" ||
          !manifest.countsByTier ||
          !manifest.countsBySubject ||
          !manifest.topicsBySubject
        ) {
          throw new Error("Invalid vocab manifest");
        }
        initFromManifest(manifest);
        renderReadyApp();
        return;
      } catch {
        // Fallback to monolithic bundle on fetch failure
      }
    }

    try {
      await loadFallbackBundle();
      renderReadyApp();
    } catch {
      showLoadError();
    }
  }

  function startVocabApp() {
    const preloaded = window.VOCAB_DATA;
    if (preloaded && Array.isArray(preloaded.entries) && preloaded.entries.length) {
      initFromFullDataset(preloaded);
      renderReadyApp();
      return;
    }
    bootVocabData();
  }

  if (
    window.QuizAccessGate &&
    typeof window.QuizAccessGate.isUnlocked === "function" &&
    !window.QuizAccessGate.isUnlocked()
  ) {
    window.QuizAccessGate.whenUnlocked().then(startVocabApp);
  } else {
    startVocabApp();
  }
})();
