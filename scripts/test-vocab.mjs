import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {
  DEFAULT_MANIFEST_PATH,
  DEFAULT_OUTPUT_PATH,
  DEFAULT_SHARDS_DIR,
  buildVocabShards,
  diffVocabDatasets,
  extractVocabPayload,
  formatVocabBundle,
  hasSubj,
  parseExistingBundle,
  runSync,
  validateVocabArtifacts,
  validateVocabDataset,
} from "./sync-vocab.mjs";

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "vocab-sync-test-"));

function makeSampleDataset(overrides = {}) {
  return {
    subjects: {
      medical_english: "医学英语",
      biochemistry: "生物化学",
    },
    langs: {
      greek: "希腊语",
      latin: "拉丁语",
    },
    entries: [
      {
        id: "me1",
        w: "hemi-",
        en: "half",
        zh: "半",
        t: "prefix",
        subj: "medical_english",
        cats: [["medical_english", "前缀·数词"]],
        tier: "core",
      },
      {
        id: "bio1",
        w: "amino acid",
        en: "amino acid",
        zh: "氨基酸",
        t: "word",
        subj: "biochemistry",
        cats: [["biochemistry", "蛋白质的结构与功能"]],
        tier: "recog",
      },
    ],
    ...overrides,
  };
}

try {
  // 1. Extract payload from single-file HTML and raw JSON
  const sample = makeSampleDataset();
  const sampleHtml = `<!doctype html><html><body><script id="DIC_DATA" type="application/json">${JSON.stringify(sample)}</script></body></html>`;
  const fromHtml = extractVocabPayload(sampleHtml, "fixture.html");
  assert.equal(fromHtml.entries.length, 2);
  assert.equal(fromHtml.entries[0].id, "me1");

  const fromJson = extractVocabPayload(JSON.stringify(sample), "fixture.json");
  assert.equal(fromJson.entries.length, 2);

  assert.throws(
    () => extractVocabPayload("<html><body>no data</body></html>", "broken.html"),
    /DIC_DATA/,
  );

  // 2. Schema & ID validation
  assert.equal(validateVocabDataset(sample).ok, true);

  const dupId = makeSampleDataset({
    entries: [sample.entries[0], { ...sample.entries[1], id: "me1" }],
  });
  const dupRes = validateVocabDataset(dupId);
  assert.equal(dupRes.ok, false);
  assert.ok(dupRes.errors.some((e) => e.includes("Duplicate entry id")));

  const badId = makeSampleDataset({
    entries: [{ ...sample.entries[0], id: "bad/id with space" }],
  });
  assert.equal(validateVocabDataset(badId).ok, false);

  const badTier = makeSampleDataset({
    entries: [{ ...sample.entries[0], tier: "unknown_tier" }],
  });
  assert.equal(validateVocabDataset(badTier).ok, false);

  // 3. Bundle serialization escapes script-closing sequences safely
  const xssSample = makeSampleDataset({
    entries: [{ ...sample.entries[0], remark: "</script><img src=x>" }],
  });
  const bundleText = formatVocabBundle(xssSample, { sourceRepo: "Wintlin776/SomethingMayHelp" });
  assert.equal(bundleText.includes("</script>"), false);
  const parsedBundle = parseExistingBundle(bundleText);
  assert.equal(parsedBundle.entries[0].remark, "</script><img src=x>");
  assert.equal(parsedBundle.meta.entryCount, 1);

  // 4. Diff & ID-removal guard via runSync
  const srcV1 = path.join(tmpDir, "v1.html");
  const srcV2 = path.join(tmpDir, "v2.html");
  const outBundle = path.join(tmpDir, "vocab.js");
  writeFileSync(srcV1, sampleHtml, "utf8");

  const sync1 = await runSync({
    from: srcV1,
    out: outBundle,
    repo: "Wintlin776/SomethingMayHelp",
    ref: "master",
    file: "v1.html",
    check: false,
    allowRemovedIds: false,
  });
  assert.equal(sync1.stats.entryCount, 2);

  const v2Removed = makeSampleDataset({ entries: [sample.entries[0]] });
  writeFileSync(srcV2, JSON.stringify(v2Removed), "utf8");
  await assert.rejects(
    () =>
      runSync({
        from: srcV2,
        out: outBundle,
        repo: "Wintlin776/SomethingMayHelp",
        ref: "master",
        file: "v2.json",
        check: false,
        allowRemovedIds: false,
      }),
    /Refusing to remove 1 existing entry ID/,
  );

  // Explicit opt-in allows removal
  const sync2 = await runSync({
    from: srcV2,
    out: outBundle,
    repo: "Wintlin776/SomethingMayHelp",
    ref: "master",
    file: "v2.json",
    check: false,
    allowRemovedIds: true,
  });
  assert.equal(sync2.diff.removed.length, 1);
  assert.equal(sync2.diff.removed[0], "bio1");

  const diffCheck = diffVocabDatasets(sample, {
    ...sample,
    entries: [
      { ...sample.entries[0], tier: "recog" },
      sample.entries[1],
      { ...sample.entries[1], id: "bio2", w: "peptide", zh: "肽" },
    ],
  });
  assert.deepEqual(diffCheck.added, ["bio2"]);
  assert.deepEqual(diffCheck.removed, []);
  assert.equal(diffCheck.tierChanged.length, 1);

  // 5. Validate real repository vocab/data/vocab.js if present
  if (existsSync(DEFAULT_OUTPUT_PATH)) {
    const realData = parseExistingBundle(readFileSync(DEFAULT_OUTPUT_PATH, "utf8"));
    const realValidation = validateVocabDataset(realData);
    assert.equal(realValidation.ok, true, `vocab/data/vocab.js invalid: ${realValidation.errors.join("; ")}`);
    assert.ok(realValidation.stats.entryCount >= 2000, "Expected full vocabulary dataset (>= 2000 entries)");
    assert.equal(realData.meta?.sourceRepo, "Wintlin776/SomethingMayHelp");
  }

  // 6. Test interactive inline spell-slot helpers from vocab/vocab.js
  {
    const vocabJs = readFileSync(new URL("../vocab/vocab.js", import.meta.url), "utf8");
    const sandbox = { window: {}, document: { getElementById: () => null } };
    vm.runInNewContext(vocabJs, sandbox);
    const { buildSpellModel, composeSpellAnswer, applySpellInput, isImeComposingEvent } =
      sandbox.window.VocabSpellHelpers;

    // Multi-word phrase: Dense connective tissue
    const model = buildSpellModel("Dense connective tissue");
    assert.equal(model.words.length, 3);
    assert.equal(model.blanks.length, 18);

    // Direct blank typing: e -> n -> s -> e
    let chars = [];
    let hints = {};
    for (const ch of "ense") {
      const r = applySpellInput(model, chars, hints, chars.join("") + ch);
      chars = r.chars;
      hints = r.hintConsumed;
    }
    assert.equal(chars.join(""), "ense");
    assert.equal(composeSpellAnswer(model, chars), "Dense c t");

    // Muscle-memory space + hint 'c' at word 1 boundary is skipped gracefully
    const spaceRes = applySpellInput(model, chars, hints, chars.join("") + " ");
    assert.equal(spaceRes.chars.join(""), "ense");
    const hintRes = applySpellInput(model, chars, hints, chars.join("") + "c");
    assert.equal(hintRes.chars.join(""), "ense");
    assert.equal(hintRes.pulsedWordIdx, 1);
    hints = hintRes.hintConsumed;

    // Pressing 'c' a second time enters it as a real letter if genuinely intended
    const secondC = applySpellInput(model, chars, hints, chars.join("") + "c");
    assert.equal(secondC.chars.join(""), "ensec");

    // Backspace removes the last letter and resets hintConsumed for that word
    const bs = applySpellInput(model, secondC.chars, secondC.hintConsumed, "ense");
    assert.equal(bs.chars.join(""), "ense");
    assert.equal(bs.hintConsumed[1], undefined);

    // Full-phrase paste maps cleanly onto all 18 blank slots
    const pasted = applySpellInput(model, [], {}, "Dense connective tissue");
    assert.equal(pasted.chars.join(""), "enseonnectiveissue");
    assert.equal(composeSpellAnswer(model, pasted.chars), "Dense connective tissue");

    // Double-letter start (oocyte): first 'o' fills blank 0 instead of being swallowed
    const ooModel = buildSpellModel("oocyte");
    const ooFirst = applySpellInput(ooModel, [], {}, "o");
    assert.equal(ooFirst.chars.join(""), "o");
    assert.equal(ooFirst.pulsedWordIdx, -1);

    // Mid-string single-slot replacement on oocyte preserves leading 'o' and restores caret
    const ooReplace = applySpellInput(ooModel, ["o", "x", "y", "t", "e"], {}, "ocyte");
    assert.equal(ooReplace.chars.join(""), "ocyte");
    assert.equal(composeSpellAnswer(ooModel, ooReplace.chars), "oocyte");
    assert.equal(ooReplace.changedIndex, 1);
    assert.equal(ooReplace.caretIndex, 2);

    // Mid-string deletion followed by mid-string insertion on oocyte preserves leading 'o'
    const ooMidDel = applySpellInput(ooModel, ["o", "x", "y", "t", "e"], {}, "oyte");
    assert.equal(ooMidDel.chars.join(""), "oyte");
    assert.equal(composeSpellAnswer(ooModel, ooMidDel.chars), "ooyte");
    assert.equal(ooMidDel.caretIndex, 1);

    const ooMidIns = applySpellInput(ooModel, ooMidDel.chars, ooMidDel.hintConsumed, "ocyte");
    assert.equal(ooMidIns.chars.join(""), "ocyte");
    assert.equal(composeSpellAnswer(ooModel, ooMidIns.chars), "oocyte");
    assert.equal(ooMidIns.changedIndex, 1);
    assert.equal(ooMidIns.caretIndex, 2);

    // Leading blank deletion and re-insertion on oocyte
    const ooLeadDel = applySpellInput(ooModel, ["o", "c", "y", "t", "e"], {}, "cyte");
    assert.equal(ooLeadDel.chars.join(""), "cyte");
    assert.equal(ooLeadDel.caretIndex, 0);
    const ooLeadIns = applySpellInput(ooModel, ooLeadDel.chars, ooLeadDel.hintConsumed, "ocyte");
    assert.equal(ooLeadIns.chars.join(""), "ocyte");
    assert.equal(composeSpellAnswer(ooModel, ooLeadIns.chars), "oocyte");
    assert.equal(ooLeadIns.caretIndex, 1);

    // Replacing a single wrong first blank with 'o' on oocyte keeps 'o'
    const ooSingleReplace = applySpellInput(ooModel, ["x"], {}, "o");
    assert.equal(ooSingleReplace.chars.join(""), "o");
    assert.equal(ooSingleReplace.caretIndex, 1);

    // Full-word paste over an existing typo still extracts all 5 blanks cleanly
    const ooPasteOver = applySpellInput(ooModel, ["o", "x", "y", "t", "e"], {}, "oocyte");
    assert.equal(ooPasteOver.chars.join(""), "ocyte");
    assert.equal(composeSpellAnswer(ooModel, ooPasteOver.chars), "oocyte");

    // IME composition guard helper checks
    assert.equal(isImeComposingEvent({ key: "Enter", isComposing: false, keyCode: 13 }, false), false);
    assert.equal(isImeComposingEvent({ key: "Enter", isComposing: true, keyCode: 13 }, false), true);
    assert.equal(isImeComposingEvent({ key: "Enter", isComposing: false, keyCode: 229 }, false), true);
    assert.equal(isImeComposingEvent({ key: "Enter", isComposing: false, keyCode: 13 }, true), true);

    // 1-letter subword (I band) & hyphenated prefix (hemi-)
    const iBand = buildSpellModel("I band");
    assert.equal(iBand.blanks.length, 3);
    assert.equal(composeSpellAnswer(iBand, ["a", "n", "d"]), "I band");

    const hemi = buildSpellModel("hemi-");
    assert.equal(hemi.blanks.length, 3);
    assert.equal(composeSpellAnswer(hemi, ["e", "m", "i"]), "hemi-");
    const hemiPaste = applySpellInput(hemi, [], {}, "hemi-");
    assert.equal(hemiPaste.chars.join(""), "emi");

    // Long hyphenated & unhyphenated medical terms preserve model/paste contracts
    const hypo = buildSpellModel("Hypothalamo-hypophyseal system");
    assert.equal(hypo.words.length, 2);
    assert.equal(hypo.blanks.length, 26);
    const hypoPaste = applySpellInput(hypo, [], {}, "Hypothalamo-hypophyseal system");
    assert.equal(composeSpellAnswer(hypo, hypoPaste.chars), "Hypothalamo-hypophyseal system");

    const panc = buildSpellModel("Arteria pancreaticoduodenalis superior");
    assert.equal(panc.words.length, 3);
    const pancPaste = applySpellInput(panc, [], {}, "Arteria pancreaticoduodenalis superior");
    assert.equal(composeSpellAnswer(panc, pancPaste.chars), "Arteria pancreaticoduodenalis superior");
  }

  // 6b. Test IME composition guards, slot-click caret sync, and ARIA hints in quiz & search DOM
  {
    const vocabJs = readFileSync(new URL("../vocab/vocab.js", import.meta.url), "utf8");
    const utilsJs = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
    const imeDataset = makeSampleDataset({
      subjects: { embryology: "胚胎学" },
      entries: [
        {
          id: "emb_oocyte",
          w: "oocyte",
          en: "oocyte",
          zh: "卵母细胞",
          t: "word",
          subj: "embryology",
          cats: [["embryology", "生殖"]],
          tier: "core",
        },
      ],
    });

    const elements = new Map();
    const docListeners = new Map();
    let activeElement = null;

    class FakeElement {}

    function makeEl(id, initialClasses = []) {
      const classes = new Set(initialClasses);
      const listeners = new Map();
      const el = Object.assign(new FakeElement(), {
        id,
        tagName: id.includes("Input") || id === "globalSearch" ? "INPUT" : "DIV",
        _innerHTML: "",
        textContent: "",
        value: "",
        disabled: false,
        selectionStart: 0,
        selectionEnd: 0,
        dataset: {},
        style: { setProperty() {} },
        classList: {
          add: (...c) => c.forEach((x) => classes.add(x)),
          remove: (...c) => c.forEach((x) => classes.delete(x)),
          toggle: (c, force) => {
            if (force === undefined) {
              if (classes.has(c)) classes.delete(c);
              else classes.add(c);
            } else if (force) classes.add(c);
            else classes.delete(c);
          },
          contains: (c) => classes.has(c),
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatchEvent(ev) {
          for (const fn of listeners.get(ev.type) || []) fn(ev);
        },
        setAttribute() {},
        matches() {
          return false;
        },
        focus() {
          activeElement = el;
        },
        blur() {
          if (activeElement === el) activeElement = null;
        },
        setSelectionRange(start, end) {
          el.selectionStart = start;
          el.selectionEnd = end;
        },
        querySelectorAll() {
          return [];
        },
        querySelector() {
          return null;
        },
      });
      elements.set(id, el);
      return el;
    }

    for (const id of [
      "sideNav",
      "bottomNav",
      "pageTitle",
      "sideCount",
      "homeStats",
      "homeSubjects",
      "homeTiers",
      "homeRing",
      "homeAccTitle",
      "homeAccSub",
      "homeHistory",
      "view-home",
      "view-search",
      "view-browse",
      "view-fav",
      "view-quiz",
      "quizSetup",
      "quizResult",
      "quizRun",
      "searchInput",
      "globalSearch",
      "searchInfo",
      "searchResults",
      "searchMore",
      "searchHistory",
      "searchSubjRow",
      "searchTierRow",
      "toast",
    ]) {
      makeEl(id, id.startsWith("view-") && id !== "view-home" ? ["hidden"] : []);
    }

    let slotNodes = [];
    const quizRun = elements.get("quizRun");
    Object.defineProperty(quizRun, "innerHTML", {
      get() {
        return quizRun._innerHTML;
      },
      set(val) {
        quizRun._innerHTML = String(val);
        if (quizRun._innerHTML.includes('id="spellStage"')) {
          const stage = makeEl("spellStage", ["spell-stage"]);
          const inp = makeEl("answerInput", ["spell-hidden-input"]);
          const valMatch = quizRun._innerHTML.match(/id="answerInput"[^>]*value="([^"]*)"/);
          inp.value = valMatch ? valMatch[1] : "";
          inp.disabled = /id="answerInput"[^>]*\bdisabled\b/.test(quizRun._innerHTML);
          const prog = makeEl("spellProgress", ["spell-progress"]);
          const slotMatches = [...quizRun._innerHTML.matchAll(/class="([^"]*)" data-slot-idx="(\d+)"/g)];
          slotNodes = slotMatches.map((m) => {
            const node = makeEl(`slot-${m[2]}`, m[1].split(/\s+/).filter(Boolean));
            node.dataset.slotIdx = m[2];
            return node;
          });
          stage.querySelectorAll = (sel) => (sel === "[data-slot-idx]" ? slotNodes : []);
          stage.querySelector = () => null;
          elements.set("spellStage", stage);
          elements.set("answerInput", inp);
          elements.set("spellProgress", prog);
        }
      },
    });

    const storage = new Map();
    const sandbox = {
      URLSearchParams,
      location: { search: "" },
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
      },
      setTimeout,
      clearTimeout,
      Element: FakeElement,
      HTMLElement: FakeElement,
      HTMLButtonElement: function HTMLButtonElement() {},
      document: {
        getElementById: (id) => elements.get(id) || null,
        querySelectorAll: () => [],
        addEventListener(type, fn) {
          if (!docListeners.has(type)) docListeners.set(type, []);
          docListeners.get(type).push(fn);
        },
        get activeElement() {
          return activeElement;
        },
      },
    };
    sandbox.window = sandbox;
    sandbox.window.VOCAB_DATA = imeDataset;
    sandbox.window.scrollTo = () => {};

    vm.runInNewContext(utilsJs, sandbox);
    vm.runInNewContext(vocabJs, sandbox);

    const dispatchDoc = (type, ev) => {
      for (const fn of docListeners.get(type) || []) fn(ev);
    };

    // Start a spell quiz for oocyte
    const startBtn = Object.assign(new FakeElement(), {
      dataset: { action: "cfg", key: "qtype", val: "spell" },
      closest: (sel) => (sel === "[data-action]" ? startBtn : null),
    });
    dispatchDoc("click", { target: startBtn, stopPropagation() {}, preventDefault() {} });
    const goQuizBtn = Object.assign(new FakeElement(), {
      dataset: { action: "start-quiz" },
      closest: (sel) => (sel === "[data-action]" ? goQuizBtn : null),
    });
    dispatchDoc("click", { target: goQuizBtn, stopPropagation() {}, preventDefault() {} });

    // Verify ARIA hints and live region markup
    const html = quizRun.innerHTML;
    assert.ok(html.includes('aria-describedby="spellHintDesc"'), "Expected #answerInput aria-describedby");
    assert.ok(
      html.includes('id="spellHintDesc" class="sr-only"') && html.includes("o_____"),
      "Expected .sr-only hint description containing q.mask",
    );
    assert.ok(html.includes('<div class="spell-words" aria-hidden="true">'), "Expected .spell-words aria-hidden");
    assert.ok(
      html.includes('id="spellProgress" class="spell-progress" aria-live="polite" aria-atomic="true"'),
      "Expected #spellProgress aria-live polite + aria-atomic true",
    );

    const inp = elements.get("answerInput");
    const stage = elements.get("spellStage");

    // Type "oxyte" character-by-character into spell slots
    for (const ch of "oxyte") {
      inp.value += ch;
      inp.setSelectionRange(inp.value.length, inp.value.length);
      dispatchDoc("input", { target: inp, isComposing: false });
    }
    assert.equal(inp.value, "oxyte");

    // Click slot 1 ('x') -> caret and .is-active move to slot 1
    const clickedSlot = Object.assign(new FakeElement(), {
      dataset: { slotIdx: "1" },
      closest(sel) {
        if (sel === "[data-slot-idx]") return clickedSlot;
        if (sel === "[data-action]") return Object.assign(new FakeElement(), { dataset: { action: "focus-spell" } });
        return null;
      },
    });
    dispatchDoc("click", { target: clickedSlot, stopPropagation() {}, preventDefault() {} });
    assert.equal(inp.selectionStart, 1);
    assert.equal(inp.selectionEnd, 1);
    assert.equal(slotNodes[1].classList.contains("is-active"), true);
    assert.equal(slotNodes[0].classList.contains("is-active"), false);

    // Replace middle letter 'x' -> 'c' without dropping leading 'o'
    inp.value = "ocyte";
    inp.setSelectionRange(2, 2);
    dispatchDoc("input", { target: inp, isComposing: false });
    assert.equal(inp.value, "ocyte");
    assert.equal(slotNodes[0].textContent, "o");
    assert.equal(slotNodes[1].textContent, "c");

    // IME composition on #answerInput: Enter must NOT submit, input must NOT overwrite value
    dispatchDoc("compositionstart", { target: inp });
    assert.equal(stage.classList.contains("is-composing"), true);
    inp.value = "ocytezhong";
    dispatchDoc("input", { target: inp, isComposing: true });
    assert.equal(inp.value, "ocytezhong", "Input value must not be rewritten during IME composition");
    let enterPrevented = false;
    dispatchDoc("keydown", {
      key: "Enter",
      keyCode: 229,
      isComposing: true,
      preventDefault() {
        enterPrevented = true;
      },
    });
    assert.equal(enterPrevented, false, "Enter during IME composition must not preventDefault or submit");
    assert.equal(quizRun.innerHTML.includes("回答正确"), false, "Quiz must not submit during IME composition");

    // Ending IME composition clears .is-composing and syncs committed text
    inp.value = "ocyte";
    dispatchDoc("compositionend", { target: inp });
    assert.equal(stage.classList.contains("is-composing"), false);
    assert.equal(inp.value, "ocyte");

    // IME composition on #searchInput and #globalSearch: Enter during composition does not trigger search/history
    const searchInp = elements.get("searchInput");
    searchInp.value = "luanmu";
    dispatchDoc("compositionstart", { target: searchInp });
    searchInp.dispatchEvent({ type: "keydown", key: "Enter", keyCode: 229, isComposing: true });
    assert.equal(storage.get("med_vocab_hist_v1"), undefined, "searchInput Enter during IME must not save history");
    dispatchDoc("compositionend", { target: searchInp });

    const globalInp = elements.get("globalSearch");
    globalInp.value = "luanmu";
    dispatchDoc("compositionstart", { target: globalInp });
    globalInp.dispatchEvent({ type: "keydown", key: "Enter", keyCode: 229, isComposing: true });
    assert.equal(
      elements.get("view-search").classList.contains("hidden"),
      true,
      "globalSearch Enter during IME must not navigate to search",
    );
    dispatchDoc("compositionend", { target: globalInp });
  }

  // 7. Test browse topic gating and compact native topic selector in vocab/vocab.js
  {
    const vocabJs = readFileSync(new URL("../vocab/vocab.js", import.meta.url), "utf8");
    const utilsJs = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
    const realData = existsSync(DEFAULT_OUTPUT_PATH)
      ? parseExistingBundle(readFileSync(DEFAULT_OUTPUT_PATH, "utf8"))
      : makeSampleDataset({
          subjects: {
            human_anatomy: "人体解剖学",
            immunology: "免疫学",
          },
          entries: [
            {
              id: "ana1",
              w: "femur",
              en: "femur",
              zh: "股骨",
              t: "word",
              subj: "human_anatomy",
              cats: [["human_anatomy", "骨学"]],
              tier: "core",
            },
            {
              id: "ana2",
              w: "aorta",
              en: "aorta",
              zh: "主动脉",
              t: "word",
              subj: "human_anatomy",
              cats: [["human_anatomy", "心血管系统"]],
              tier: "core",
            },
            {
              id: "imm1",
              w: "cytokine",
              en: "cytokine",
              zh: "细胞因子",
              t: "word",
              subj: "immunology",
              cats: [["immunology", "细胞因子"]],
              tier: "core",
            },
          ],
        });

    function createBrowseHarness(searchQuery = "") {
      const elements = new Map();
      const docListeners = new Map();

      function makeEl(id, initialClasses = []) {
        const classes = new Set(initialClasses);
        const listeners = new Map();
        const el = {
          id,
          _innerHTML: "",
          textContent: "",
          value: "",
          dataset: {},
          style: { setProperty() {} },
          classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            toggle: (c, force) => {
              if (force === undefined) {
                if (classes.has(c)) classes.delete(c);
                else classes.add(c);
              } else if (force) classes.add(c);
              else classes.delete(c);
            },
            contains: (c) => classes.has(c),
          },
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          dispatchEvent(ev) {
            for (const fn of listeners.get(ev.type) || []) fn(ev);
          },
          setAttribute() {},
          focus() {},
          blur() {},
        };
        Object.defineProperty(el, "innerHTML", {
          get() {
            return el._innerHTML;
          },
          set(val) {
            el._innerHTML = String(val);
            if (id === "browseTopicRow") {
              const selMatch = el._innerHTML.match(/<select[^>]*id="browseTopic"[^>]*data-subj="([^"]*)"[^>]*>/);
              if (selMatch) {
                const sel = makeEl("browseTopic", ["vocab-select"]);
                sel.dataset.subj = selMatch[1];
                const selectedOpt = el._innerHTML.match(/<option value="([^"]*)" selected>/);
                sel.value = selectedOpt ? selectedOpt[1] : "";
                elements.set("browseTopic", sel);
              } else {
                elements.delete("browseTopic");
              }
            }
          },
        });
        elements.set(id, el);
        return el;
      }

      for (const id of [
        "sideNav",
        "bottomNav",
        "pageTitle",
        "sideCount",
        "homeStats",
        "homeSubjects",
        "homeTiers",
        "homeRing",
        "homeAccTitle",
        "homeAccSub",
        "homeHistory",
        "view-home",
        "view-search",
        "view-browse",
        "view-fav",
        "view-quiz",
        "browseSubjRow",
        "browseTierRow",
        "browseTopicRow",
        "browseInfo",
        "browseResults",
        "browseMore",
        "browseLimit",
      ]) {
        makeEl(id, id === "view-browse" ? ["hidden"] : []);
      }
      makeEl("browseTopicWrap", ["vocab-filters", "hidden"]);
      elements.get("browseLimit").value = "80";

      class FakeElement {}
      const storage = new Map();
      const sandbox = {
        URLSearchParams,
        location: { search: searchQuery },
        localStorage: {
          getItem: (k) => (storage.has(k) ? storage.get(k) : null),
          setItem: (k, v) => storage.set(k, String(v)),
        },
        setTimeout,
        clearTimeout,
        Element: FakeElement,
        HTMLElement: FakeElement,
        HTMLButtonElement: function HTMLButtonElement() {},
        document: {
          getElementById: (id) => elements.get(id) || null,
          querySelectorAll: () => [],
          addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
          },
          activeElement: null,
        },
      };
      sandbox.window = sandbox;
      sandbox.window.VOCAB_DATA = realData;
      sandbox.window.scrollTo = () => {};

      vm.runInNewContext(utilsJs, sandbox);
      vm.runInNewContext(vocabJs, sandbox);

      function clickAction(action, dataset = {}) {
        const target = Object.assign(new FakeElement(), {
          dataset: { action, ...dataset },
          closest(sel) {
            return sel === "[data-action]" ? target : null;
          },
        });
        for (const fn of docListeners.get("click") || []) {
          fn({ target, stopPropagation() {}, preventDefault() {} });
        }
      }

      function changeTopic(val) {
        const sel = elements.get("browseTopic");
        assert.ok(sel, "Expected #browseTopic select to exist");
        sel.value = val;
        elements.get("browseTopicRow").dispatchEvent({ type: "change", target: sel });
      }

      return { elements, clickAction, changeTopic };
    }

    // 7a. Default all-subjects browse hides #browseTopicWrap and renders no topic chips
    const h = createBrowseHarness("?view=browse");
    assert.equal(h.elements.get("view-browse").classList.contains("hidden"), false);
    assert.equal(h.elements.get("browseTopicWrap").classList.contains("hidden"), true);
    assert.equal(h.elements.get("browseTopicRow").innerHTML, "");
    assert.equal(h.elements.get("browseTopic"), undefined);

    // 7b. Selecting human_anatomy reveals #browseTopicWrap with native <select id="browseTopic">
    h.clickAction("browse-subj", { val: "human_anatomy" });
    assert.equal(h.elements.get("browseTopicWrap").classList.contains("hidden"), false);
    const anaHtml = h.elements.get("browseTopicRow").innerHTML;
    assert.ok(anaHtml.includes('<label class="vocab-filter-label" for="browseTopic">主题</label>'));
    assert.ok(anaHtml.includes('<select id="browseTopic" class="vocab-select"'));
    assert.ok(anaHtml.includes('<option value="">全部主题</option>'));
    assert.equal(anaHtml.includes("browse-topic"), false);
    assert.equal(h.elements.get("browseTopic").value, "");
    const anaAllInfo = h.elements.get("browseInfo").textContent;

    // Pick a specific human_anatomy topic via change event
    const anaTopicMatch = anaHtml.match(/<option value="([^"]+)">[^<]+<\/option>/g);
    assert.ok(anaTopicMatch && anaTopicMatch.length > 1, "Expected human_anatomy topic options");
    const firstAnaTopic = anaTopicMatch[1].match(/value="([^"]+)"/)[1];
    h.elements.get("browseLimit").value = "200";
    h.changeTopic(firstAnaTopic);
    assert.equal(h.elements.get("browseTopic").value, firstAnaTopic);
    assert.equal(h.elements.get("browseLimit").value, "80");
    assert.notEqual(h.elements.get("browseInfo").textContent, anaAllInfo);

    // 7c. Switching to immunology resets topic to "" and swaps options
    h.clickAction("browse-subj", { val: "immunology" });
    assert.equal(h.elements.get("browseTopicWrap").classList.contains("hidden"), false);
    assert.equal(h.elements.get("browseTopic").value, "");
    assert.equal(h.elements.get("browseTopic").dataset.subj, "immunology");

    // 7d. Switching back to all subjects hides #browseTopicWrap and clears #browseTopicRow
    h.clickAction("browse-subj", { val: "" });
    assert.equal(h.elements.get("browseTopicWrap").classList.contains("hidden"), true);
    assert.equal(h.elements.get("browseTopicRow").innerHTML, "");

    // 7e. Deep link ?subj=human_anatomy opens browse with #browseTopicWrap visible and 全部主题 selected
    const deep = createBrowseHarness("?subj=human_anatomy");
    assert.equal(deep.elements.get("view-browse").classList.contains("hidden"), false);
    assert.equal(deep.elements.get("browseTopicWrap").classList.contains("hidden"), false);
    assert.ok(deep.elements.get("browseTopic"), "Expected #browseTopic on ?subj=human_anatomy deep link");
    assert.equal(deep.elements.get("browseTopic").value, "");
  }

  // 8. Regression checks: no eager data/vocab.js in vocab/index.html, manifest.json <= 10 KiB,
  //    every shard matches hasSubj semantics, and sync-vocab --check catches missing entries
  {
    const vocabHtml = readFileSync(new URL("../vocab/index.html", import.meta.url), "utf8");
    assert.equal(
      /<script\b[^>]*\bsrc=["']data\/vocab\.js["'][^>]*>/i.test(vocabHtml),
      false,
      "vocab/index.html must not eagerly load data/vocab.js",
    );

    if (existsSync(DEFAULT_OUTPUT_PATH)) {
      assert.ok(existsSync(DEFAULT_MANIFEST_PATH), "vocab/data/manifest.json must exist");
      const manifestRaw = readFileSync(DEFAULT_MANIFEST_PATH);
      assert.ok(
        manifestRaw.length <= 10 * 1024,
        `vocab/data/manifest.json exceeds 10 KiB limit: ${manifestRaw.length} B`,
      );
      const manifest = JSON.parse(manifestRaw.toString("utf8"));
      const realData = parseExistingBundle(readFileSync(DEFAULT_OUTPUT_PATH, "utf8"));

      assert.equal(manifest.entryCount, realData.entries.length);
      for (const subj of Object.keys(realData.subjects)) {
        const expectedEntries = realData.entries.filter((e) => hasSubj(e, subj));
        assert.equal(manifest.countsBySubject[subj], expectedEntries.length, `manifest count mismatch for ${subj}`);
        const shardPath = path.join(DEFAULT_SHARDS_DIR, `${subj}.json`);
        assert.ok(existsSync(shardPath), `Missing subject shard: ${shardPath}`);
        const shardEntries = JSON.parse(readFileSync(shardPath, "utf8"));
        const shardIds = new Set(shardEntries.map((e) => e.id));
        assert.equal(shardEntries.length, expectedEntries.length, `Shard length mismatch for ${subj}`);
        for (const e of expectedEntries) {
          assert.ok(shardIds.has(e.id), `Subject shard ${subj}.json omitted hasSubj-matched entry ${e.id}`);
        }
      }

      const checkRes = await runSync({
        out: DEFAULT_OUTPUT_PATH,
        check: true,
        repo: "Wintlin776/SomethingMayHelp",
        ref: "master",
        file: "医学词库_离线版v2.html",
        from: "",
        shardsOnly: false,
        allowRemovedIds: false,
      });
      assert.equal(checkRes.mode, "check");
      assert.equal(checkRes.shardCount, Object.keys(realData.subjects).length);
    }

    // Verify validateVocabArtifacts fails if a shard omits a hasSubj-matched entry
    const corruptDir = path.join(tmpDir, "corrupt-check");
    const corruptOut = path.join(corruptDir, "vocab.js");
    const crossSample = makeSampleDataset({
      entries: [
        ...sample.entries,
        {
          id: "cross1",
          w: "enzyme",
          en: "enzyme",
          zh: "酶",
          t: "word",
          subj: "biochemistry",
          cats: [
            ["biochemistry", "酶"],
            ["medical_english", "词根"],
          ],
          tier: "core",
        },
      ],
    });
    const crossSrc = path.join(tmpDir, "cross.json");
    writeFileSync(crossSrc, JSON.stringify(crossSample), "utf8");
    await runSync({
      from: crossSrc,
      out: corruptOut,
      repo: "Wintlin776/SomethingMayHelp",
      ref: "master",
      file: "cross.json",
      check: false,
      shardsOnly: false,
      allowRemovedIds: false,
    });
    assert.equal(validateVocabArtifacts(corruptOut).ok, true);
    const meShardPath = path.join(corruptDir, "shards", "medical_english.json");
    const meShard = JSON.parse(readFileSync(meShardPath, "utf8"));
    assert.ok(meShard.some((e) => e.id === "cross1"), "Cross-listed entry must be in secondary subject shard");
    writeFileSync(meShardPath, JSON.stringify(meShard.filter((e) => e.id !== "cross1")), "utf8");
    const corruptRes = validateVocabArtifacts(corruptOut);
    assert.equal(corruptRes.ok, false, "validateVocabArtifacts must fail when a shard omits a hasSubj entry");
  }

  // 9. Async shard loader, deduplication, Overview fav/records preservation, and file:// / fetch-error fallback
  {
    const vocabJs = readFileSync(new URL("../vocab/vocab.js", import.meta.url), "utf8");
    const utilsJs = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
    const crossDataset = makeSampleDataset({
      entries: [
        ...sample.entries,
        {
          id: "cross1",
          w: "enzyme",
          en: "enzyme",
          zh: "酶",
          t: "word",
          subj: "biochemistry",
          cats: [
            ["biochemistry", "酶"],
            ["medical_english", "词根"],
          ],
          tier: "core",
        },
      ],
    });
    const { manifest, shards } = buildVocabShards(crossDataset);

    async function flushMicrotasks(rounds = 8) {
      for (let i = 0; i < rounds; i += 1) {
        await new Promise((r) => setImmediate(r));
      }
    }

    function createAsyncHarness({
      protocol = "https:",
      search = "",
      failFetch = false,
      initialStorage = {},
    } = {}) {
      const elements = new Map();
      const docListeners = new Map();
      const fetchedUrls = [];
      const injectedScripts = [];

      function makeEl(id, initialClasses = []) {
        const classes = new Set(initialClasses);
        const listeners = new Map();
        const el = {
          id,
          innerHTML: "",
          textContent: "",
          value: "",
          disabled: false,
          open: false,
          dataset: {},
          style: { setProperty() {} },
          classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            toggle: (c, force) => {
              if (force === undefined) {
                if (classes.has(c)) classes.delete(c);
                else classes.add(c);
              } else if (force) classes.add(c);
              else classes.delete(c);
            },
            contains: (c) => classes.has(c),
          },
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          setAttribute() {},
          focus() {},
          blur() {},
          showModal() {
            el.open = true;
          },
          close() {
            el.open = false;
          },
        };
        elements.set(id, el);
        return el;
      }

      for (const id of [
        "vocabLoadError",
        "sideNav",
        "bottomNav",
        "pageTitle",
        "sideCount",
        "homeStats",
        "homeSubjects",
        "homeTiers",
        "homeRing",
        "homeAccTitle",
        "homeAccSub",
        "homeHistory",
        "view-home",
        "view-search",
        "view-browse",
        "view-fav",
        "view-quiz",
        "searchInput",
        "searchSubjRow",
        "searchTierRow",
        "searchHistoryRow",
        "searchInfo",
        "searchResults",
        "searchMore",
        "browseSubjRow",
        "browseTierRow",
        "browseTopicWrap",
        "browseTopicRow",
        "browseInfo",
        "browseResults",
        "browseMore",
        "browseLimit",
        "favCount",
        "wrongCount",
        "tabFavSaved",
        "tabFavWrong",
        "favSubjRow",
        "favInfo",
        "favResults",
        "favQuizBtn",
        "quizSetup",
        "quizRun",
        "quizResult",
        "detailModal",
        "detailBody",
        "toast",
      ]) {
        makeEl(id, id === "vocabLoadError" || (id.startsWith("view-") && id !== "view-home") ? ["hidden"] : []);
      }
      elements.get("browseLimit").value = "80";

      class FakeElement {}
      const storage = new Map(Object.entries(initialStorage));
      const sandbox = {
        URLSearchParams,
        location: { protocol, search },
        localStorage: {
          getItem: (k) => (storage.has(k) ? storage.get(k) : null),
          setItem: (k, v) => storage.set(k, String(v)),
        },
        setTimeout,
        clearTimeout,
        Element: FakeElement,
        HTMLElement: FakeElement,
        HTMLButtonElement: function HTMLButtonElement() {},
        fetch: async (url) => {
          fetchedUrls.push(String(url));
          if (failFetch) {
            throw new Error("Simulated network error");
          }
          if (url === "data/manifest.json") {
            return { ok: true, status: 200, json: async () => manifest };
          }
          const m = String(url).match(/^data\/shards\/([^/]+)\.json$/);
          if (m && Object.hasOwn(shards, m[1])) {
            return { ok: true, status: 200, json: async () => shards[m[1]] };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
        document: {
          getElementById: (id) => elements.get(id) || null,
          querySelectorAll: () => [],
          addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
          },
          createElement(tag) {
            return { tagName: tag.toUpperCase(), src: "", async: false, onload: null, onerror: null };
          },
          head: {
            appendChild(node) {
              injectedScripts.push(node.src);
              if (node.src === "data/vocab.js") {
                sandbox.window.VOCAB_DATA = crossDataset;
                setImmediate(() => node.onload && node.onload());
              }
            },
          },
          activeElement: null,
        },
      };
      sandbox.window = sandbox;
      sandbox.window.scrollTo = () => {};

      vm.runInNewContext(utilsJs, sandbox);
      vm.runInNewContext(vocabJs, sandbox);

      function clickAction(action, dataset = {}) {
        const target = Object.assign(new FakeElement(), {
          dataset: { action, ...dataset },
          closest(sel) {
            return sel === "[data-action]" ? target : null;
          },
        });
        for (const fn of docListeners.get("click") || []) {
          fn({ target, stopPropagation() {}, preventDefault() {} });
        }
      }

      return { elements, fetchedUrls, injectedScripts, clickAction };
    }

    // 9a. Default Overview fetches ONLY manifest.json (0 shards) and preserves fav & wrong counts
    const homeH = createAsyncHarness({
      initialStorage: {
        vocab_fav_v1: JSON.stringify(["me1", "bio1"]),
        vocab_records_v1: JSON.stringify({ cross1: { status: "wrong", attempts: 1, wrongCount: 1, updatedAt: 100 } }),
      },
    });
    await flushMicrotasks();
    assert.deepEqual(homeH.fetchedUrls, ["data/manifest.json"]);
    assert.equal(homeH.elements.get("sideCount").textContent, "3");
    assert.ok(homeH.elements.get("homeStats").innerHTML.includes('<div class="num tone-fav">2</div>'));
    assert.ok(homeH.elements.get("homeStats").innerHTML.includes("待巩固错词 1 条"));
    assert.ok(homeH.elements.get("sideNav").innerHTML.includes('<span class="vocab-nav-badge">3</span>'));

    // 9b. Deep-link ?subj=biochemistry fetches ONLY manifest.json + biochemistry.json, opens detail modal with 0 extra fetches
    const bioH = createAsyncHarness({ search: "?subj=biochemistry" });
    await flushMicrotasks();
    assert.deepEqual(bioH.fetchedUrls, ["data/manifest.json", "data/shards/biochemistry.json"]);
    assert.ok(bioH.elements.get("browseResults").innerHTML.includes("amino acid"));
    assert.ok(bioH.elements.get("browseResults").innerHTML.includes("enzyme"));
    bioH.clickAction("open-detail", { id: "cross1" });
    assert.equal(bioH.elements.get("detailModal").open, true);
    assert.ok(bioH.elements.get("detailBody").innerHTML.includes("enzyme"));
    assert.deepEqual(bioH.fetchedUrls, ["data/manifest.json", "data/shards/biochemistry.json"]);

    // 9c. Switching to Browse All loads remaining shard once and deduplicates cross-listed entry cross1
    bioH.clickAction("browse-subj", { val: "" });
    await flushMicrotasks();
    assert.deepEqual(bioH.fetchedUrls, [
      "data/manifest.json",
      "data/shards/biochemistry.json",
      "data/shards/medical_english.json",
    ]);
    assert.equal(bioH.elements.get("browseInfo").textContent, "共 3 条");
    const crossMatches = bioH.elements.get("browseResults").innerHTML.match(/data-id="cross1"/g) || [];
    // Each entryRow has data-id twice (row + fav button)
    assert.equal(crossMatches.length, 2, "Cross-listed entry cross1 must appear exactly once");

    // 9d. file:// protocol falls back to dynamically injecting data/vocab.js
    const fileH = createAsyncHarness({ protocol: "file:" });
    await flushMicrotasks();
    assert.deepEqual(fileH.fetchedUrls, []);
    assert.deepEqual(fileH.injectedScripts, ["data/vocab.js"]);
    assert.equal(fileH.elements.get("sideCount").textContent, "3");

    // 9e. fetch() failure falls back transparently to data/vocab.js
    const failH = createAsyncHarness({ protocol: "https:", failFetch: true });
    await flushMicrotasks();
    assert.deepEqual(failH.fetchedUrls, ["data/manifest.json"]);
    assert.deepEqual(failH.injectedScripts, ["data/vocab.js"]);
    assert.equal(failH.elements.get("sideCount").textContent, "3");
  }

  console.log("OK: vocabulary sync extraction, validation, escaping, ID-removal guard, bundle, shards, async loader, spell-slot, and browse topic selector checks");
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
