import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const appSrc = readFileSync(path.join(repoRoot, "app.js"), "utf8");

function extractFn(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig}`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && (inSingle || inDouble || inTemplate)) {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "`") inTemplate = false;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed ${sig}`);
}

function loadQuestionBundle(relPath) {
  const text = readFileSync(path.join(repoRoot, relPath), "utf8");
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 1. Verify all 5 course HTML files include #groupPromptBanner and #b1CompareDrawer
{
  const coursePages = [
    "biochem.html",
    "histology/index.html",
    "immunology/index.html",
    "anatomy/index.html",
    "mayuan/index.html",
  ];
  for (const rel of coursePages) {
    const html = readFileSync(path.join(repoRoot, rel), "utf8");
    assert(html.includes('id="groupPromptBanner"'), `${rel} must include #groupPromptBanner`);
    assert(html.includes('id="b1CompareDrawer"'), `${rel} must include #b1CompareDrawer`);
  }
}

// 2. Verify Biochemistry & Histology B1 metadata and regenerated shards
const biochemData = loadQuestionBundle("data/questions.js");
const histologyData = loadQuestionBundle("histology/data/questions.js");

{
  const biochemB1 = biochemData.questions.filter(q => q.subType === "B1" || q.groupPrompt || q.groupId);
  assert.equal(biochemB1.length, 423, "Biochemistry should have 423 B1 items");
  const biochemGroups = new Map();
  for (const q of biochemB1) {
    assert(q.groupId && q.groupId.trim(), `Biochem B1 item ${q.id} missing groupId`);
    if (!biochemGroups.has(q.groupId)) biochemGroups.set(q.groupId, new Set());
    biochemGroups.get(q.groupId).add(q.chapter);
  }
  assert.equal(biochemGroups.size, 127, "Biochemistry should have 127 B1 groups");
  for (const [gid, chs] of biochemGroups) {
    assert.equal(chs.size, 1, `Biochemistry groupId ${gid} must not collide across chapters`);
  }

  const histB1 = histologyData.questions.filter(q => q.subType === "B1" || q.groupPrompt || q.groupId);
  assert.equal(histB1.length, 154, "Histology should have 154 B1 items");
  const histGroups = new Map();
  for (const q of histB1) {
    assert(q.groupId && q.groupId.trim(), `Histology B1 item ${q.id} missing groupId`);
    if (!histGroups.has(q.groupId)) histGroups.set(q.groupId, new Set());
    histGroups.get(q.groupId).add(q.chapter);
  }
  assert.equal(histGroups.size, 57, "Histology should have 57 B1 groups");
  for (const [gid, chs] of histGroups) {
    assert.equal(chs.size, 1, `Histology groupId ${gid} must not collide across chapters`);
  }

  // Verify regenerated Histology shards match
  const shardsDir = path.join(repoRoot, "histology/data/shards");
  const shardFiles = readdirSync(shardsDir).filter(f => /^ch\d+\.json$/.test(f));
  const shardB1 = [];
  for (const file of shardFiles) {
    const qs = JSON.parse(readFileSync(path.join(shardsDir, file), "utf8"));
    for (const q of qs) {
      if (q.subType === "B1" || q.groupPrompt || q.groupId) shardB1.push(q);
    }
  }
  assert.equal(shardB1.length, 154, "Histology shards should have 154 B1 items");
  const shardGroups = new Map();
  for (const q of shardB1) {
    assert(q.groupId && q.groupId.trim(), `Histology shard B1 item ${q.id} missing groupId`);
    if (!shardGroups.has(q.groupId)) shardGroups.set(q.groupId, new Set());
    shardGroups.get(q.groupId).add(q.chapter);
  }
  assert.equal(shardGroups.size, 57, "Histology shards should have 57 distinct groupIds");
  for (const [gid, chs] of shardGroups) {
    assert.equal(chs.size, 1, `Histology shard groupId ${gid} must not collide across chapters`);
  }
}

// 3. Verify getGroupKey fallback & sampleAtomicExamQuestions invariants
{
  const ctx = vm.createContext({
    Map,
    Set,
    Array,
    Number,
    String,
    Math,
    B1_GROUPS: new Map(),
  });
  const code = [
    extractFn(appSrc, "getGroupKey"),
    extractFn(appSrc, "compareGroupSiblings"),
    extractFn(appSrc, "indexGroupQuestion"),
    extractFn(appSrc, "getGroupSiblings"),
    extractFn(appSrc, "sampleAtomicExamQuestions"),
  ].join("\n");
  vm.runInContext(code, ctx, { filename: "b1-sampler.js" });

  // Runtime fallback key prevents cross-chapter collisions when groupId is absent
  const k1 = ctx.getGroupKey({ id: "a", chapter: 1, groupPrompt: "8~9题共用备选答案" });
  const k2 = ctx.getGroupKey({ id: "b", chapter: 2, groupPrompt: "8~9题共用备选答案" });
  assert.equal(k1, "ch1::8~9题共用备选答案");
  assert.equal(k2, "ch2::8~9题共用备选答案");
  assert.notEqual(k1, k2, "Fallback keys must be chapter-scoped");
  assert.equal(
    ctx.getGroupKey({ id: "c", chapter: 1, groupId: "ch01-b1-g1", groupPrompt: "8~9题共用备选答案" }),
    "ch01-b1-g1",
    "Explicit groupId must take precedence over fallback"
  );

  function assertAtomicExam(pool, picked, label) {
    // Build expected full group sizes in pool
    const poolGroups = new Map();
    for (const q of pool) {
      const k = ctx.getGroupKey(q);
      if (!k) continue;
      if (!poolGroups.has(k)) poolGroups.set(k, []);
      poolGroups.get(k).push(q);
    }

    // Track contiguous runs of group keys in picked
    const seenFinished = new Set();
    const pickedGroupCounts = new Map();
    let prevKey = "";
    let prevNum = -Infinity;

    for (const q of picked) {
      const k = ctx.getGroupKey(q);
      if (k !== prevKey) {
        if (prevKey) seenFinished.add(prevKey);
        if (k) {
          assert(!seenFinished.has(k), `${label}: B1 group ${k} was split across non-adjacent positions`);
        }
        prevKey = k;
        prevNum = -Infinity;
      }
      if (k) {
        assert(q.num >= prevNum, `${label}: B1 group ${k} siblings must appear in ascending num order`);
        prevNum = q.num;
        pickedGroupCounts.set(k, (pickedGroupCounts.get(k) || 0) + 1);
      }
    }

    for (const [k, count] of pickedGroupCounts) {
      const expected = poolGroups.get(k).length;
      assert.equal(count, expected, `${label}: B1 group ${k} was sliced (${count}/${expected})`);
    }
  }

  for (const [name, data] of [["biochem", biochemData], ["histology", histologyData]]) {
    const mcqPool = data.questions.filter(q => q.type === "mcq");
    const b1Pool = data.questions.filter(q => q.subType === "B1");

    for (const target of [10, 20, 50, 100]) {
      for (let seed = 1; seed <= 30; seed++) {
        const picked = ctx.sampleAtomicExamQuestions(mcqPool, target, mulberry32(seed * 97 + target));
        assert(picked.length > 0 && picked.length <= target, `${name} target=${target} seed=${seed} out of range`);
        assertAtomicExam(mcqPool, picked, `${name} mcq target=${target} seed=${seed}`);
      }
    }

    // B1-only pool including edge case target=1 (must return smallest intact group, never slice)
    const tinyPicked = ctx.sampleAtomicExamQuestions(b1Pool, 1, mulberry32(42));
    assert(tinyPicked.length >= 2, `${name} B1-only target=1 must not slice a B1 group`);
    assertAtomicExam(b1Pool, tinyPicked, `${name} B1-only target=1`);

    for (let seed = 1; seed <= 20; seed++) {
      const picked = ctx.sampleAtomicExamQuestions(b1Pool, 25, mulberry32(seed * 31));
      assert(picked.length > 0 && picked.length <= 25);
      assertAtomicExam(b1Pool, picked, `${name} B1-only target=25 seed=${seed}`);
    }
  }
}

// 4. Verify sibling strip rendering, comparison drawer gating, bilingual output, and out-of-queue peeking
{
  function makeEl() {
    const classes = new Set();
    const attrs = new Map();
    return {
      innerHTML: "",
      textContent: "",
      scrollTop: 0,
      classList: {
        add(...ns) { ns.forEach(n => classes.add(n)); },
        remove(...ns) { ns.forEach(n => classes.delete(n)); },
        toggle(n, f) { const on = f === undefined ? !classes.has(n) : Boolean(f); if (on) classes.add(n); else classes.delete(n); return on; },
        contains(n) { return classes.has(n); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
    };
  }

  const dom = {
    groupPromptBanner: makeEl(),
    b1CompareDrawer: makeEl(),
    mainStage: makeEl(),
  };

  const q70 = {
    id: "ch01-b1-070",
    chapter: 1,
    num: 70,
    type: "mcq",
    subType: "B1",
    groupId: "ch01-b1-g1",
    groupPrompt: "（70～71题共用备选答案）",
    stem: "根据蛋白质两性解离性质分离纯化的技术是",
    stemEn: "Technique separating proteins by amphoteric dissociation and pI",
    options: { A: "尿素溶解包涵体", B: "电泳", C: "离子交换层析", D: "凝胶过滤", E: "盐析" },
    optionsEn: { A: "Urea solubilization", B: "Electrophoresis", C: "Ion-exchange chromatography", D: "Gel filtration", E: "Salting out" },
    answer: "C",
  };
  const q71 = {
    id: "ch01-b1-071",
    chapter: 1,
    num: 71,
    type: "mcq",
    subType: "B1",
    groupId: "ch01-b1-g1",
    groupPrompt: "（70～71题共用备选答案）",
    stem: "利用蛋白质变性原理的技术是",
    stemEn: "Technique based on protein denaturation",
    options: q70.options,
    optionsEn: q70.optionsEn,
    answer: "A",
  };

  const state = {
    mode: "wrong",
    list: [q70], // Filtered wrong queue only contains q70; q71 is out-of-queue
    index: 0,
    revealed: false,
    noteOpen: false,
    sessionAnswers: { "ch01-b1-070": "C" },
    exam: { active: false, submitted: false, answers: {} },
    b1CompareOpen: false,
    b1LastGroupKey: "ch01-b1-g1",
    b1PeekQuestion: null,
  };

  let renderQuizCalls = 0;
  const ctx = vm.createContext({
    Map,
    Set,
    Array,
    Number,
    String,
    Object,
    Math,
    $: id => dom[id] || null,
    course: { bilingual: true },
    language: "zh",
    state,
    QUESTION_MAP: new Map([[q70.id, q70], [q71.id, q71]]),
    B1_GROUPS: new Map([["ch01-b1-g1", [q70, q71]]]),
    getRec: id => (id === q70.id ? { status: "correct" } : { status: "unseen" }),
    isMastered: rec => rec.status === "correct",
    isBad: rec => rec.status === "wrong",
    escapeHtml: s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    bilingual: (zh, en) => (ctx.language === "en" ? en : ctx.language === "both" ? `${zh} / ${en}` : zh),
    cancelAutoNext: () => {},
    resetNoteState: () => {},
    renderQuizView: () => { renderQuizCalls++; },
    renderRightSheet: () => {},
    getActiveQuestion: () => state.b1PeekQuestion || state.list[state.index] || null,
  });

  const uiCode = [
    extractFn(appSrc, "formatB1PromptText"),
    extractFn(appSrc, "getB1SiblingStatus"),
    extractFn(appSrc, "renderB1SiblingStrip"),
    extractFn(appSrc, "renderB1CompareDrawer"),
    extractFn(appSrc, "handleB1SiblingClick"),
  ].join("\n");
  vm.runInContext(uiCode, ctx, { filename: "b1-ui.js" });

  // 4a. Active exam hides compare toggle & drawer and never leaks correctness
  state.exam.active = true;
  state.exam.answers = { "ch01-b1-070": "B" };
  state.b1CompareOpen = true;
  ctx.renderB1SiblingStrip(q70, [q70, q71], { examActive: true, examReview: false, canCompare: false });
  ctx.renderB1CompareDrawer(q70, [q70, q71], false);
  assert(!dom.groupPromptBanner.innerHTML.includes("data-b1-compare-toggle"), "Active exam must not show compare toggle");
  assert(!dom.groupPromptBanner.innerHTML.includes("is-correct") && !dom.groupPromptBanner.innerHTML.includes("is-wrong"), "Active exam must not leak correctness");
  assert(dom.groupPromptBanner.innerHTML.includes("is-answered"), "Active exam should mark answered sibling");
  assert(dom.b1CompareDrawer.classList.contains("hidden"), "Active exam must keep comparison drawer hidden");

  // 4b. Post-answer practice / wrong queue shows progress, out-of-queue pill, and expanded comparison drawer
  state.exam.active = false;
  state.b1CompareOpen = true;
  ctx.renderB1SiblingStrip(q70, [q70, q71], { examActive: false, examReview: false, canCompare: true });
  ctx.renderB1CompareDrawer(q70, [q70, q71], true);
  assert(dom.groupPromptBanner.innerHTML.includes("组内进度 1/2"), "Sibling strip should show 1/2 progress");
  assert(dom.groupPromptBanner.innerHTML.includes('data-b1-sibling="ch01-b1-071" data-outside="true"'), "Out-of-queue sibling should be marked data-outside=true");
  assert(dom.groupPromptBanner.innerHTML.includes("data-b1-compare-toggle"), "Post-answer should render compare toggle");
  assert(!dom.b1CompareDrawer.classList.contains("hidden"), "Comparison drawer should be visible when expanded");
  assert(dom.b1CompareDrawer.innerHTML.includes("离子交换层析") && dom.b1CompareDrawer.innerHTML.includes("尿素溶解包涵体"), "Comparison drawer should list all sibling answers");

  // 4c. Bilingual English mode
  ctx.language = "en";
  ctx.renderB1SiblingStrip(q70, [q70, q71], { examActive: false, examReview: false, canCompare: true });
  ctx.renderB1CompareDrawer(q70, [q70, q71], true);
  assert(dom.groupPromptBanner.innerHTML.includes("Shared options for questions 70–71"), "EN mode should translate group prompt");
  assert(dom.groupPromptBanner.innerHTML.includes("Group 1/2"), "EN mode should translate progress badge");
  assert(dom.groupPromptBanner.innerHTML.includes("Q70") && dom.groupPromptBanner.innerHTML.includes("Q71"), "EN mode should render Q-numbered pills");
  assert(dom.b1CompareDrawer.innerHTML.includes("Ion-exchange chromatography"), "EN mode drawer should render English option text");

  // 4d. Clicking out-of-queue sibling peeks without mutating state.list or state.index
  ctx.language = "zh";
  ctx.handleB1SiblingClick("ch01-b1-071");
  assert.equal(state.b1PeekQuestion?.id, "ch01-b1-071", "Clicking out-of-queue sibling should set b1PeekQuestion");
  assert.equal(state.list.length, 1, "Peeking must not mutate state.list");
  assert.equal(state.index, 0, "Peeking must not mutate state.index");
  ctx.renderB1SiblingStrip(q71, [q70, q71], { examActive: false, examReview: false, canCompare: true });
  assert(dom.groupPromptBanner.innerHTML.includes("data-b1-return-queue"), "Peeking should render return-to-queue button");

  // Clicking back to in-queue sibling clears peek
  ctx.handleB1SiblingClick("ch01-b1-070");
  assert.equal(state.b1PeekQuestion, null, "Clicking in-queue sibling should clear b1PeekQuestion");
  assert.equal(state.index, 0);
}

// 5. Verify option-shuffled B1 comparison drawer across multiple siblings & no premature answer reveal during answering
{
  function makeEl() {
    const classes = new Set();
    const attrs = new Map();
    return {
      innerHTML: "",
      textContent: "",
      scrollTop: 0,
      classList: {
        add(...ns) { ns.forEach(n => classes.add(n)); },
        remove(...ns) { ns.forEach(n => classes.delete(n)); },
        toggle(n, f) { const on = f === undefined ? !classes.has(n) : Boolean(f); if (on) classes.add(n); else classes.delete(n); return on; },
        contains(n) { return classes.has(n); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
    };
  }

  const dom = {
    groupPromptBanner: makeEl(),
    b1CompareDrawer: makeEl(),
    mainStage: makeEl(),
  };

  const sharedOptions = {
    A: "尿素溶解包涵体",
    B: "电泳",
    C: "离子交换层析",
    D: "凝胶过滤",
    E: "盐析",
  };
  const sharedOptionsEn = {
    A: "Urea solubilization",
    B: "Electrophoresis",
    C: "Ion-exchange chromatography",
    D: "Gel filtration",
    E: "Salting out",
  };
  const sib1 = {
    id: "ch01-b1-070",
    chapter: 1,
    num: 70,
    type: "mcq",
    subType: "B1",
    groupId: "ch01-b1-g1",
    groupPrompt: "（70～72题共用备选答案）",
    stem: "根据蛋白质两性解离性质分离纯化的技术是",
    stemEn: "Technique separating proteins by amphoteric dissociation and pI",
    options: sharedOptions,
    optionsEn: sharedOptionsEn,
    answer: "C",
  };
  const sib2 = {
    id: "ch01-b1-071",
    chapter: 1,
    num: 71,
    type: "mcq",
    subType: "B1",
    groupId: "ch01-b1-g1",
    groupPrompt: "（70～72题共用备选答案）",
    stem: "利用蛋白质变性原理的技术是",
    stemEn: "Technique based on protein denaturation",
    options: sharedOptions,
    optionsEn: sharedOptionsEn,
    answer: "A",
  };
  const sib3 = {
    id: "ch01-b1-072",
    chapter: 1,
    num: 72,
    type: "mcq",
    subType: "B1",
    groupId: "ch01-b1-g1",
    groupPrompt: "（70～72题共用备选答案）",
    stem: "高浓度中性盐沉淀蛋白质的技术是",
    stemEn: "Technique precipitating proteins with high neutral salt",
    options: sharedOptions,
    optionsEn: sharedOptionsEn,
    answer: "E",
  };
  const siblings = [sib1, sib2, sib3];

  const memory = { prefs: { shuffleOptions: true } };
  const state = {
    mode: "practice",
    list: siblings.slice(),
    index: 0,
    revealed: false,
    noteOpen: false,
    shuffleSeed: 1,
    sessionAnswers: {},
    exam: { active: false, submitted: false, answers: {} },
    b1CompareOpen: false,
    b1LastGroupKey: "ch01-b1-g1",
    b1PeekQuestion: null,
  };

  const ctx = vm.createContext({
    Map,
    Set,
    Array,
    Number,
    String,
    Object,
    Boolean,
    Math,
    RegExp,
    $: id => dom[id] || null,
    course: { bilingual: true },
    language: "zh",
    memory,
    state,
    document: { createElement: () => ({ innerHTML: "", content: { textContent: "" } }) },
    DISPLAY_OPTION_LETTERS: ["A", "B", "C", "D", "E", "F", "G", "H"],
    POSITION_DEPENDENT_OPTION_RE: /(?:以上(?:全?都是|都不是|皆是|均是|均不是|均可|均不可|全对|全错|均不对|均不正确|均正确|均无|均非|均对|均错|各项|选项)|与以上无关|all of the above|none of the above|both\s+[A-H]\s+and\s+[A-H])/i,
    POSITION_LETTER_PAIR_RE: /^[A-H]\s*[和与及]\s*[A-H]$/,
    getRec: () => ({ status: "unseen" }),
    isMastered: rec => rec.status === "correct",
    isBad: rec => rec.status === "wrong",
    escapeHtml: s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    bilingual: (zh, en) => (ctx.language === "en" ? en : ctx.language === "both" ? `${zh} / ${en}` : zh),
  });

  const shuffleAndDrawerCode = [
    extractFn(appSrc, "hashString32"),
    extractFn(appSrc, "createSeededRng"),
    extractFn(appSrc, "getB1GroupKey"),
    extractFn(appSrc, "extractOptionPlainText"),
    extractFn(appSrc, "shouldLockOptionOrder"),
    extractFn(appSrc, "getDisplayOptionOrder"),
    extractFn(appSrc, "getDisplayOptionMap"),
    extractFn(appSrc, "formatAnswerForDisplay"),
    extractFn(appSrc, "formatB1PromptText"),
    extractFn(appSrc, "getB1SiblingStatus"),
    extractFn(appSrc, "renderB1SiblingStrip"),
    extractFn(appSrc, "renderB1CompareDrawer"),
  ].join("\n");
  vm.runInContext(shuffleAndDrawerCode, ctx, { filename: "b1-shuffle-compare.js" });

  // Pick a deterministic seed where all 3 canonical answers (C, A, E) move to different display letters
  let chosenSeed = 0;
  for (let seed = 1; seed <= 500; seed++) {
    state.shuffleSeed = seed;
    const m = ctx.getDisplayOptionMap(sib1, seed);
    if (
      m.canonicalToDisplay.C !== "C" &&
      m.canonicalToDisplay.A !== "A" &&
      m.canonicalToDisplay.E !== "E"
    ) {
      chosenSeed = seed;
      break;
    }
  }
  assert(chosenSeed > 0, "Should find a shuffle seed that remaps all three sibling answers");
  state.shuffleSeed = chosenSeed;

  // All siblings in the same B1 group must share the exact same display option mapping
  const map1 = ctx.getDisplayOptionMap(sib1);
  const map2 = ctx.getDisplayOptionMap(sib2);
  const map3 = ctx.getDisplayOptionMap(sib3);
  assert.equal(map1.orderSignature, map2.orderSignature, "B1 siblings must share identical shuffled option order");
  assert.equal(map1.orderSignature, map3.orderSignature, "B1 siblings must share identical shuffled option order");

  // 5a. Answering in progress (unanswered practice mode) must NOT reveal compare toggle or answers
  function computeCanCompare(q) {
    const examActive = state.mode === "exam" && state.exam.active;
    const examReview = state.mode === "exam" && state.exam.submitted;
    const localChoice = state.mode === "exam" ? state.exam.answers[q.id] : state.sessionAnswers[q.id];
    const isStudy = state.mode === "study";
    const showAnsPanel = isStudy || examReview || (!examActive && (state.revealed || (q.type === "mcq" && !!localChoice)));
    return { examActive, examReview, canCompare: !examActive && showAnsPanel && siblings.length >= 2 };
  }

  state.mode = "practice";
  state.sessionAnswers = {};
  state.revealed = false;
  state.b1CompareOpen = true; // Even if previously toggled open, must be gated off while unanswered
  let gate = computeCanCompare(sib1);
  assert.equal(gate.canCompare, false, "Unanswered practice question must not allow B1 compare drawer");
  ctx.renderB1SiblingStrip(sib1, siblings, gate);
  ctx.renderB1CompareDrawer(sib1, siblings, gate.canCompare);
  assert(!dom.groupPromptBanner.innerHTML.includes("data-b1-compare-toggle"), "Unanswered practice must not show compare toggle");
  assert(dom.b1CompareDrawer.classList.contains("hidden"), "Unanswered practice must keep comparison drawer hidden");
  assert.equal(dom.b1CompareDrawer.innerHTML, "", "Unanswered practice must not populate comparison drawer HTML");

  // 5b. Active unsubmitted mock exam (even after answering sib1) must NOT reveal answers or correctness
  state.mode = "exam";
  state.exam = { active: true, submitted: false, answers: { [sib1.id]: "C" } };
  state.b1CompareOpen = true;
  gate = computeCanCompare(sib1);
  assert.equal(gate.canCompare, false, "Active unsubmitted exam must not allow B1 compare drawer");
  ctx.renderB1SiblingStrip(sib1, siblings, gate);
  ctx.renderB1CompareDrawer(sib1, siblings, gate.canCompare);
  assert(!dom.groupPromptBanner.innerHTML.includes("data-b1-compare-toggle"), "Active exam must not show compare toggle");
  assert(!dom.groupPromptBanner.innerHTML.includes("is-correct") && !dom.groupPromptBanner.innerHTML.includes("is-wrong"), "Active exam must not reveal correctness on sibling pills");
  assert(dom.b1CompareDrawer.classList.contains("hidden"), "Active exam must keep comparison drawer hidden");
  assert.equal(dom.b1CompareDrawer.innerHTML, "", "Active exam must not leak sibling answers in drawer");

  // 5c. Post-answer practice (and exam review) with shuffleOptions=true must show remapped display letters + canonical option text for EVERY sibling
  state.mode = "practice";
  state.exam = { active: false, submitted: false, answers: {} };
  state.sessionAnswers = { [sib1.id]: "C" };
  state.b1CompareOpen = true;
  gate = computeCanCompare(sib1);
  assert.equal(gate.canCompare, true, "Answered practice question should allow B1 compare drawer");
  ctx.renderB1CompareDrawer(sib1, siblings, gate.canCompare);
  assert(!dom.b1CompareDrawer.classList.contains("hidden"), "Comparison drawer should open after answering");

  for (const sib of siblings) {
    const expectedDisplayKey = ctx.formatAnswerForDisplay(sib, sib.answer);
    const expectedTextZh = sharedOptions[sib.answer];
    assert.notEqual(expectedDisplayKey, sib.answer, `${sib.id} answer should be remapped under chosenSeed`);
    const rowPattern = new RegExp(
      `data-b1-sibling="${sib.id}"[\\s\\S]*?<strong class="b1-compare-key">${expectedDisplayKey}</strong><span class="b1-compare-opt">${expectedTextZh}</span>`
    );
    assert(
      rowPattern.test(dom.b1CompareDrawer.innerHTML),
      `Shuffled compare drawer row for ${sib.id} must show display letter ${expectedDisplayKey} with canonical option text "${expectedTextZh}"`
    );
  }

  // Verify English mode also looks up optionsEn by canonical key while displaying remapped letter
  ctx.language = "en";
  ctx.renderB1CompareDrawer(sib2, siblings, true);
  for (const sib of siblings) {
    const expectedDisplayKey = ctx.formatAnswerForDisplay(sib, sib.answer);
    const expectedTextEn = sharedOptionsEn[sib.answer];
    const rowPattern = new RegExp(
      `data-b1-sibling="${sib.id}"[\\s\\S]*?<strong class="b1-compare-key">${expectedDisplayKey}</strong><span class="b1-compare-opt">${expectedTextEn}</span>`
    );
    assert(
      rowPattern.test(dom.b1CompareDrawer.innerHTML),
      `Shuffled EN compare drawer row for ${sib.id} must show display letter ${expectedDisplayKey} with canonical EN option text "${expectedTextEn}"`
    );
  }

  // Verify submitted exam review also unlocks compare drawer with remapped letters
  ctx.language = "zh";
  state.mode = "exam";
  state.exam = { active: false, submitted: true, answers: { [sib1.id]: "C", [sib2.id]: "B" } };
  state.b1CompareOpen = true;
  gate = computeCanCompare(sib1);
  assert.equal(gate.canCompare, true, "Submitted exam review should allow B1 compare drawer");
  ctx.renderB1CompareDrawer(sib1, siblings, gate.canCompare);
  for (const sib of siblings) {
    const expectedDisplayKey = ctx.formatAnswerForDisplay(sib, sib.answer);
    const expectedTextZh = sharedOptions[sib.answer];
    const rowPattern = new RegExp(
      `data-b1-sibling="${sib.id}"[\\s\\S]*?<strong class="b1-compare-key">${expectedDisplayKey}</strong><span class="b1-compare-opt">${expectedTextZh}</span>`
    );
    assert(
      rowPattern.test(dom.b1CompareDrawer.innerHTML),
      `Submitted exam review compare drawer row for ${sib.id} must show display letter ${expectedDisplayKey} with "${expectedTextZh}"`
    );
  }

  // Verify turning shuffleOptions off reverts to canonical letters with same option texts
  memory.prefs.shuffleOptions = false;
  ctx.renderB1CompareDrawer(sib1, siblings, true);
  for (const sib of siblings) {
    const rowPattern = new RegExp(
      `data-b1-sibling="${sib.id}"[\\s\\S]*?<strong class="b1-compare-key">${sib.answer}</strong><span class="b1-compare-opt">${sharedOptions[sib.answer]}</span>`
    );
    assert(
      rowPattern.test(dom.b1CompareDrawer.innerHTML),
      `Unshuffled compare drawer row for ${sib.id} must show canonical letter ${sib.answer} with "${sharedOptions[sib.answer]}"`
    );
  }
}

// 6. Verify startExam preserves atomic B1 sampling, shuffle seed rotation, and scorecard scope/type metadata
{
  let seedRotated = 0;
  let capturedPicked = null;
  let capturedMeta = null;
  const b1Pool = biochemData.questions.filter(q => q.subType === "B1").slice(0, 30);
  const startExamCtx = vm.createContext({
    Map,
    Set,
    Array,
    Number,
    String,
    Math,
    state: {
      exam: {
        sourceMode: "chapters",
        chapters: new Set([1]),
        types: new Set(["B1"]),
      },
    },
    buildExamPool: () => b1Pool,
    examTargetSize: () => 12,
    rotateShuffleSeed: () => {
      seedRotated++;
      return 20261226;
    },
    getExamSourceSummary: () => "第 1 章",
    showToast: () => {},
    startExamWithQuestions: (picked, _msg, meta) => {
      capturedPicked = picked;
      capturedMeta = meta;
    },
  });
  const startExamCode = [
    extractFn(appSrc, "getGroupKey"),
    extractFn(appSrc, "compareGroupSiblings"),
    extractFn(appSrc, "sampleAtomicExamQuestions"),
    extractFn(appSrc, "createSeededRng"),
    extractFn(appSrc, "startExam"),
  ].join("\n");
  vm.runInContext(startExamCode, startExamCtx, { filename: "start-exam.js" });
  startExamCtx.startExam();

  assert.equal(seedRotated, 1, "startExam must rotate shuffle seed");
  assert(Array.isArray(capturedPicked) && capturedPicked.length > 0 && capturedPicked.length <= 12, "startExam must pick bounded atomic questions");
  assert.equal(capturedMeta?.scopeLabel, "第 1 章", "startExam must pass scopeLabel metadata for scorecard");
  assert.deepEqual(capturedMeta?.types, ["B1"], "startExam must pass selected types metadata for scorecard");
}

console.log("OK: B1 metadata normalization (423 biochem / 154 histology, 0 collisions), atomic exam sampling, sibling strip, shuffled multi-sibling comparison drawer, answer-hiding gates, bilingual modes, out-of-queue peeking, and startExam metadata verified");
