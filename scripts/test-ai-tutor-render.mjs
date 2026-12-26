import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const utilsSrc = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
const aiTutorSrc = readFileSync(new URL("../ai-tutor.js", import.meta.url), "utf8");
const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const katexSrc = readFileSync(new URL("../vendor/katex/katex.min.js", import.meta.url), "utf8");

function extractFunctionSource(src, name) {
  const sig = `function ${name}(`;
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig} in source`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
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
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

function createMockElement(tagName, stats, id = "") {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  let _innerHTML = "";
  let _textContent = "";
  const children = [];

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style: {
      removeProperty() {},
      setProperty() {},
    },
    dataset: {},
    value: "",
    disabled: false,
    scrollTop: 0,
    scrollHeight: 800,
    clientHeight: 400,
    className: "",
    tabIndex: 0,
    classList: {
      add(...cls) { cls.forEach(c => classes.add(c)); },
      remove(...cls) { cls.forEach(c => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    click() {
      (listeners.get("click") || []).forEach(fn => fn({ type: "click", preventDefault() {} }));
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    replaceChildren() { children.length = 0; },
    contains(node) { return children.includes(node); },
    focus() {},
    querySelector(sel) {
      if (sel.startsWith("#")) return el._byId.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll() { return []; },
    _byId: new Map(),
    get innerHTML() { return _innerHTML; },
    set innerHTML(v) {
      _innerHTML = String(v);
      if (tagName === "template") {
        stats.templateParses++;
        const plain = _innerHTML.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        el.content = {
          nodeType: 11,
          childNodes: [{ nodeType: 3, nodeValue: plain }],
        };
      } else if (el.id === "aiMessages") {
        stats.messagesInnerHtmlWrites++;
      }
    },
    get textContent() { return _textContent; },
    set textContent(v) { _textContent = String(v); },
  };
  return el;
}

// ---------------------------------------------------------------------------
// 1. Verify app.js render() and renderQuizView() syncContext() call counts
// ---------------------------------------------------------------------------
{
  const renderSrc = extractFunctionSource(appSrc, "render");
  const renderQuizViewSrc = extractFunctionSource(appSrc, "renderQuizView");

  const stats = { templateParses: 0, messagesInnerHtmlWrites: 0 };
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) {
      const el = createMockElement("div", stats, id);
      el.querySelector = () => createMockElement("span", stats);
      el.querySelectorAll = () => [];
      elements.set(id, el);
    }
    return elements.get(id);
  };

  let syncCount = 0;
  const state = {
    view: "quiz",
    mode: "practice",
    chapter: 0,
    list: [],
    index: 0,
    revealed: false,
    noteOpen: false,
    sessionAnswers: {},
    multiDrafts: {},
    exam: { active: false, submitted: false, questions: [], answers: {} },
  };

  const appCtx = {
    $,
    state,
    course: { showSourcePage: false, plainMcqExplanations: false, richEnglish: false },
    language: "zh",
    CHAPTER_MAP: new Map([[1, { title: "Ch 1" }]]),
    aiTutor: {
      syncContext() { syncCount++; },
    },
    updateSidebarCounters() {},
    renderChapterTree() {},
    renderHome() {},
    renderExamSetup() {},
    renderExamResult() {},
    renderRightSheet() {},
    syncVentVisibility() {},
    getStageTitle: () => "Quiz",
    syncFilterUI() {},
    isChapterExcluded: () => false,
    chapterTagLabel: () => "",
    getChapterTag: () => ({ outOfScope: false, poop: false }),
    getRec: () => ({ status: "unseen", bookmarked: false, note: "" }),
    isMastered: () => false,
    isFuzzy: () => false,
    isActiveWrong: () => false,
    languagePicker() {},
    bilingual: (zh) => zh || "",
    escapeHtml: s => String(s || ""),
    renderRich: s => String(s || ""),
    sanitizeRichHtml: s => String(s || ""),
    renderNotePreview() {},
    syncNoteToggleUI() {},
    setPressedState() {},
    formatRelativeReview: () => "",
    persistLastSession() {},
    Object,
    Array,
    String,
    Number,
    Math,
  };
  appCtx.memory = { prefs: { shuffleOptions: false } };
  vm.createContext(appCtx);
  const shuffleSrc = appSrc.slice(appSrc.indexOf("const DISPLAY_OPTION_LETTERS"), appSrc.indexOf("function syncShuffleUI"));
  vm.runInContext(shuffleSrc, appCtx);
  const sample = { id: "sample", type: "mcq", options: { A: "one", B: "two", C: "three" } };
  assert.equal(appCtx.getDisplayOptionMap(sample, 10).orderSignature, "A,B,C");
  appCtx.memory.prefs.shuffleOptions = true;
  const orders = new Set();
  for (let seed = 1; seed <= 32; seed++) {
    const map = appCtx.getDisplayOptionMap(sample, seed);
    orders.add(map.orderSignature);
    const displayed = appCtx.formatAnswerForDisplay(sample, "AC", map);
    assert.equal([...displayed].map(k => map.displayToCanonical[k]).sort().join(""), "AC");
    const sibling = { ...sample, subType: "B1", groupId: "shared" };
    assert.equal(appCtx.getDisplayOptionMap(sibling, seed).orderSignature,
      appCtx.getDisplayOptionMap({ ...sibling, id: "other" }, seed).orderSignature);
  }
  assert.ok(orders.size > 1);
  assert.equal(appCtx.getDisplayOptionMap({ ...sample, options: { ...sample.options, D: "以上均是" } }, 5).shuffled, false);
  appCtx.memory.prefs.shuffleOptions = false;
  vm.runInContext(`${renderSrc}\n${renderQuizViewSrc}`, appCtx, { filename: "app-render-subset.js" });

  // 1a. Quiz view with non-empty list: syncContext called ONCE
  state.view = "quiz";
  state.list = [{
    id: "q1",
    chapter: 1,
    num: 1,
    type: "mcq",
    subType: "A1",
    stem: "Test stem",
    options: { A: "Opt A", B: "Opt B" },
    answer: "A",
    explanation: "Because A",
  }];
  syncCount = 0;
  appCtx.render(false);
  assert.equal(syncCount, 1, "render() in quiz view with questions must call syncContext() exactly once");

  // 1b. Quiz view with empty list: early return in renderQuizView() must STILL call syncContext() once
  state.list = [];
  syncCount = 0;
  appCtx.render(false);
  assert.equal(syncCount, 1, "render() in quiz view with empty list must call syncContext() once");

  // 1c. Non-quiz views: render() must call syncContext() once
  for (const v of ["home", "examSetup", "examResult"]) {
    state.view = v;
    syncCount = 0;
    appCtx.render(false);
    assert.equal(syncCount, 1, `render() in ${v} view must call syncContext() once`);
  }
}

// ---------------------------------------------------------------------------
// 2-5. Verify ai-tutor.js metadata extraction, renderMessages gating, caching,
//      Clear button reset, and onKatexReady() cache invalidation
// ---------------------------------------------------------------------------
function createTutorHarness(opts = {}) {
  const protocol = opts.protocol || "https:";
  const syncKey = opts.syncKey !== undefined ? opts.syncKey : "test-sync-key-12345";
  const stats = {
    templateParses: 0,
    messagesInnerHtmlWrites: 0,
    markdownRenders: 0,
    fetchPayloads: [],
  };

  const instrumentedSrc = aiTutorSrc.replace(
    "function renderSafeMarkdown(rawText) {",
    "function renderSafeMarkdown(rawText) { globalThis.__stats.markdownRenders++;"
  );

  const byId = new Map();
  const container = createMockElement("aside", stats, "aiTutorSection");
  const toggleBtn = createMockElement("button", stats, "btnToggleAi");
  byId.set("aiTutorSection", container);
  byId.set("btnToggleAi", toggleBtn);

  const shellIds = [
    "aiClearBtn", "aiExpandBtn", "aiCloseBtn", "aiContextChip", "aiModelSelect",
    "aiNoticeBanner", "aiQuickPrompts", "aiMessages", "aiAttachmentPreview",
    "aiFileInput", "aiAttachBtn", "aiPromptInput", "aiSendBtn",
  ];
  for (const id of shellIds) {
    const child = createMockElement("div", stats, id);
    container._byId.set(id, child);
  }

  const pendingScripts = [];
  let nowOffset = 0;
  const origDateNow = Date.now;

  const ctx = {
    console,
    URL,
    Date: Object.assign(function (...args) { return new Date(...args); }, {
      now: () => origDateNow() + nowOffset,
    }),
    Math,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    RegExp,
    Error,
    Promise,
    AbortController,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    __stats: stats,
    localStorage: {
      getItem: k => (k === "medical_quiz_shared_sync_key_v1" ? syncKey : null),
      setItem() {},
    },
    location: { protocol },
    window: {
      innerWidth: 1440,
      innerHeight: 900,
      matchMedia: () => ({ matches: false }),
      addEventListener() {},
      ...(Object.hasOwn(opts, "quizCourses") ? { QuizCourses: opts.quizCourses } : {}),
    },
    document: {
      currentScript: null,
      head: {
        appendChild(el) {
          if (el.tagName === "SCRIPT") pendingScripts.push(el);
        },
      },
      getElementById: id => byId.get(id) || null,
      querySelector: () => null,
      createElement: tag => createMockElement(tag, stats),
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(utilsSrc, ctx, { filename: "utils.js" });
  vm.runInContext(instrumentedSrc, ctx, { filename: "ai-tutor.js" });

  let nextReply = "默认回复";
  let nextFetchHandler = null;
  ctx.fetch = async (url, init) => {
    stats.fetchPayloads.push(JSON.parse(init.body));
    if (typeof nextFetchHandler === "function") {
      const handler = nextFetchHandler;
      nextFetchHandler = null;
      return handler(url, init);
    }
    const reply = nextReply;
    const sse = `event: meta\ndata: ${JSON.stringify({ interactionId: `int-${stats.fetchPayloads.length}`, model: "gemini-helium" })}\n\nevent: delta\ndata: ${JSON.stringify({ text: reply })}\n\nevent: done\ndata: ${JSON.stringify({ interactionId: `int-${stats.fetchPayloads.length}` })}\n\n`;
    const encoded = new TextEncoder().encode(sse);
    let sent = false;
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        getReader() {
          return {
            async read() {
              if (sent) return { done: true, value: undefined };
              sent = true;
              return { done: false, value: encoded };
            },
          };
        },
      },
    };
  };

  return {
    ctx,
    stats,
    container,
    setNextReply(r) { nextReply = r; },
    setNextFetchHandler(fn) { nextFetchHandler = fn; },
    advanceClock(ms) { nowOffset += ms; },
    async triggerKatexLoaded() {
      vm.runInContext(katexSrc, ctx, { filename: "katex.min.js" });
      // Resolve script onload chain (katex.min.js -> mhchem.min.js)
      while (pendingScripts.length) {
        const s = pendingScripts.shift();
        if (typeof s.onload === "function") s.onload();
        await new Promise(r => setTimeout(r, 0));
      }
      await new Promise(r => setTimeout(r, 10));
    },
  };
}

const Q1 = {
  id: "biochem-ch3-q12",
  chapter: 3,
  num: 12,
  type: "mcq",
  subType: "A1",
  stem: "<p>关于 <em>K</em><sub>m</sub> 值的表格对比：<table><tr><th>酶</th><th>Km</th></tr></table></p>",
  stemEn: "<p>Table comparison of <em>K</em><sub>m</sub> values.</p>",
  options: {
    A: "<em>K</em><sub>m</sub> 与酶浓度成正比",
    B: "<em>K</em><sub>m</sub> 等于 1/2 <em>V</em><sub>max</sub> 时的 [S]",
    C: "<em>K</em><sub>m</sub> 越大亲和力越强",
    D: "竞争性抑制使 <em>K</em><sub>m</sub> 减小",
    E: "非竞争性抑制使 <em>V</em><sub>max</sub> 增大",
  },
  optionsEn: {
    A: "Proportional to enzyme concentration",
    B: "Equals [S] at half Vmax",
    C: "Larger Km means higher affinity",
    D: "Competitive inhibitor lowers Km",
    E: "Non-competitive inhibitor raises Vmax",
  },
  images: ["assets/enzyme-curve.png"],
  answer: "B",
  answerEn: "B",
  explanation: "<p><em>K</em><sub>m</sub> 是特征常数。</p>",
};

const Q2 = {
  id: "biochem-ch4-q1",
  chapter: 4,
  num: 1,
  type: "mcq",
  subType: "A1",
  stem: "<p>糖酵解的限速酶是？</p>",
  options: { A: "PFK-1", B: "醛缩酶" },
  answer: "A",
  explanation: "<p>PFK-1 是最关键限速酶。</p>",
};

async function runTutorTests() {
  const h = createTutorHarness();
  let currentQuestion = Q1;
  let showAnsPanel = false;
  let localChoice = "";

  const tutor = h.ctx.window.QuizAiTutor.mount({
    course: "biochem",
    getContext: () => ({
      q: currentQuestion,
      chapterTitle: "第 3 章 酶",
      language: "bi",
      localChoice,
      note: "",
      showAnsPanel,
      isExamActive: false,
    }),
  });

  // 2. renderContent() skips htmlToReadableText() while still updating chip & quick prompts
  tutor.toggle();
  tutor.syncContext();
  assert.equal(h.stats.templateParses, 0, "Opening and syncing panel must not call htmlToReadableText()");
  assert.equal(
    h.container.querySelector("#aiContextChip").textContent,
    "第 3 章 第 12 题 · 含 1 张配图 · 含表格 · 防剧透提示"
  );
  assert.equal(h.stats.messagesInnerHtmlWrites, 1, "Initial open renders empty hint once");

  // Idle quiz interaction: reveal answer -> chip updates, NO template parses, NO renderMessages()
  showAnsPanel = true;
  localChoice = "B";
  tutor.syncContext();
  assert.equal(h.stats.templateParses, 0, "Answer reveal sync must not call htmlToReadableText()");
  assert.equal(
    h.container.querySelector("#aiContextChip").textContent,
    "第 3 章 第 12 题 · 含 1 张配图 · 含表格 · 已含答案解析"
  );
  assert.equal(h.stats.messagesInnerHtmlWrites, 1, "Unchanged empty thread must skip renderMessages()");

  // 3. sendPrompt() still calls buildQuestionPayload() -> htmlToReadableText() & sends full payload
  h.setNextReply("答案是 **B**，因为 $K_m = \\frac{k_{-1}+k_2}{k_1}$。");
  h.container.querySelector("#aiPromptInput").value = "解释一下 Km";
  h.container.querySelector("#aiSendBtn").click();
  await new Promise(r => setTimeout(r, 20));

  assert(h.stats.templateParses > 0, "sendPrompt() must still run htmlToReadableText() for /api/ai payload");
  assert.equal(h.stats.fetchPayloads.length, 1);
  const sentQ = h.stats.fetchPayloads[0].question;
  assert.equal(sentQ.answer, "B");
  assert.equal(sentQ.options.B, "K m 等于 1/2 V max 时的 [S]");
  assert.deepEqual(sentQ.assetImages, ["assets/enzyme-curve.png"]);
  assert(
    h.container.querySelector("#aiMessages").innerHTML.includes("math-fallback"),
    "Before KaTeX loads, math should render with math-fallback"
  );

  // Repeated idle syncContext() calls must NOT re-render messages or reparse Markdown
  const writesAfterSend = h.stats.messagesInnerHtmlWrites;
  const mdAfterSend = h.stats.markdownRenders;
  h.stats.templateParses = 0;
  for (let i = 0; i < 10; i++) {
    showAnsPanel = i % 2 === 0;
    tutor.syncContext();
  }
  assert.equal(h.stats.templateParses, 0, "Repeated syncContext() must not parse HTML");
  assert.equal(h.stats.messagesInnerHtmlWrites, writesAfterSend, "Unchanged thread must skip renderMessages()");
  assert.equal(h.stats.markdownRenders, mdAfterSend, "Unchanged thread must skip renderSafeMarkdown()");

  // 4. Switching to Q2 and back to Q1 reuses cached assistant HTML (0 Markdown renders on switch-back)
  currentQuestion = Q2;
  tutor.syncContext();
  assert.equal(h.stats.messagesInnerHtmlWrites, writesAfterSend + 1, "Switching to Q2 renders Q2 thread");

  const mdBeforeSwitchBack = h.stats.markdownRenders;
  currentQuestion = Q1;
  tutor.syncContext();
  assert.equal(h.stats.messagesInnerHtmlWrites, writesAfterSend + 2, "Switching back to Q1 renders Q1 thread");
  assert.equal(
    h.stats.markdownRenders,
    mdBeforeSwitchBack,
    "Completed assistant message on Q1 must hit HTML cache without calling renderSafeMarkdown()"
  );

  // 5a. onKatexReady() while panel is open bumps generation, invalidates fallback cache, and re-renders with KaTeX
  const writesBeforeKatex = h.stats.messagesInnerHtmlWrites;
  const mdBeforeKatex = h.stats.markdownRenders;
  await h.triggerKatexLoaded();
  assert.equal(h.stats.messagesInnerHtmlWrites, writesBeforeKatex + 1, "onKatexReady() must re-render open panel");
  assert.equal(h.stats.markdownRenders, mdBeforeKatex + 1, "onKatexReady() must invalidate cached fallback HTML");
  const katexHtml = h.container.querySelector("#aiMessages").innerHTML;
  assert(katexHtml.includes("katex"), "Re-rendered HTML must contain KaTeX markup");
  assert(!katexHtml.includes("math-fallback"), "Re-rendered HTML must no longer contain math-fallback");

  // After KaTeX re-render, switching away and back caches the new KaTeX HTML
  currentQuestion = Q2;
  tutor.syncContext();
  const mdBeforeSecondSwitchBack = h.stats.markdownRenders;
  currentQuestion = Q1;
  tutor.syncContext();
  assert.equal(
    h.stats.markdownRenders,
    mdBeforeSecondSwitchBack,
    "Post-KaTeX HTML must be cached on subsequent question switch-back"
  );

  // 5b. Two-step Clear button arms confirmation on first click and resets lastRenderedMsgState on second click
  const writesBeforeClear = h.stats.messagesInnerHtmlWrites;
  const clearBtn = h.container.querySelector("#aiClearBtn");
  clearBtn.click();
  assert.equal(h.stats.messagesInnerHtmlWrites, writesBeforeClear, "First Clear click must arm confirmation without clearing messages");
  clearBtn.click();
  assert.equal(h.stats.messagesInnerHtmlWrites, writesBeforeClear + 1, "Confirmed Clear click must re-render messages");
  assert(
    h.container.querySelector("#aiMessages").innerHTML.includes("ai-empty-hint"),
    "Confirmed Clear click must immediately render empty hint"
  );

  // 5c. onKatexReady() while panel is closed still invalidates cached fallback HTML on reopen
  const h2 = createTutorHarness();
  let qRef = Q1;
  const tutor2 = h2.ctx.window.QuizAiTutor.mount({
    course: "biochem",
    getContext: () => ({
      q: qRef,
      chapterTitle: "第 3 章 酶",
      language: "zh",
      localChoice: "B",
      note: "",
      showAnsPanel: true,
      isExamActive: false,
    }),
  });
  tutor2.toggle();
  tutor2.syncContext();
  h2.setNextReply("公式：$$\\Delta G = \\Delta H - T\\Delta S$$");
  h2.container.querySelector("#aiPromptInput").value = "公式是什么";
  h2.container.querySelector("#aiSendBtn").click();
  await new Promise(r => setTimeout(r, 20));
  assert(h2.container.querySelector("#aiMessages").innerHTML.includes("math-fallback-block"));

  // Close panel, then KaTeX finishes loading, then reopen panel
  tutor2.close();
  await h2.triggerKatexLoaded();
  const mdBeforeReopen = h2.stats.markdownRenders;
  tutor2.toggle();
  assert.equal(h2.stats.markdownRenders, mdBeforeReopen + 1, "Reopening after KaTeX load must invalidate fallback cache");
  assert(h2.container.querySelector("#aiMessages").innerHTML.includes("katex-block"));
  assert(!h2.container.querySelector("#aiMessages").innerHTML.includes("math-fallback-block"));

  // 6. Markdown link URLs must stay isolated from LaTeX, inline code, and emphasis in fallback and KaTeX modes
  function assertLinkUrlIsolation(renderMarkdown, modeLabel) {
    const rawTagInHrefRe = /<a\s+href="[^"]*<[a-zA-Z]/;
    const anchorTagRe = /<a\b[^>]*>/g;
    const hostileInputs = [
      ["inline $x$ math in URL", "[docs](https://example.com/$x$)"],
      ["inline \\(x\\) math in URL", "[docs](https://example.com/\\(x\\))"],
      ["inline code in URL", "[docs](https://example.com/`x`)"],
      ["bold **x** in URL", "[docs](https://example.com/**x**)"],
      ["italic *x* in URL", "[docs](https://example.com/*x*)"],
      ["strikethrough ~~x~~ in URL", "[docs](https://example.com/~~x~~)"],
    ];

    for (const [label, md] of hostileInputs) {
      const html = renderMarkdown(md);
      assert.equal(
        rawTagInHrefRe.test(html),
        false,
        `[${modeLabel}] ${label} must not inject raw HTML tags inside href: ${html}`
      );
      const anchors = html.match(anchorTagRe) || [];
      for (const tag of anchors) {
        assert(
          tag.includes('target="_blank" rel="noopener noreferrer"'),
          `[${modeLabel}] ${label} anchor must preserve target/rel attributes: ${tag}`
        );
      }
    }

    // Emphasis markers in URL still produce a valid, intact anchor without <strong>/<del>/<em> inside href
    const boldUrlHtml = renderMarkdown("[docs](https://example.com/**x**)");
    assert(
      boldUrlHtml.includes('<a href="https://example.com/**x**" target="_blank" rel="noopener noreferrer">docs</a>'),
      `[${modeLabel}] URL with **x** must render intact anchor without <strong> in href: ${boldUrlHtml}`
    );

    // Link labels with inline LaTeX and bold text must still render inside the anchor text
    const richLabelHtml = renderMarkdown("[公式 $x^2$ 与 **加粗**](https://example.com/docs?a=1&b=$5)");
    assert.equal(
      rawTagInHrefRe.test(richLabelHtml),
      false,
      `[${modeLabel}] Rich label link must not inject raw tags into href: ${richLabelHtml}`
    );
    assert(
      richLabelHtml.includes('<a href="https://example.com/docs?a=1&amp;b=$5" target="_blank" rel="noopener noreferrer">'),
      `[${modeLabel}] Query params with & and $ must stay valid and single-escaped: ${richLabelHtml}`
    );
    assert(
      richLabelHtml.includes("<strong>加粗</strong>"),
      `[${modeLabel}] Bold formatting inside link label must still render: ${richLabelHtml}`
    );
    if (modeLabel === "fallback") {
      assert(
        richLabelHtml.includes("math-fallback"),
        `[${modeLabel}] Inline LaTeX inside link label must render in fallback mode: ${richLabelHtml}`
      );
    } else {
      assert(
        richLabelHtml.includes("katex"),
        `[${modeLabel}] Inline LaTeX inside link label must render in KaTeX mode: ${richLabelHtml}`
      );
    }

    // Bold-wrapped standard link continues to work
    const wrappedHtml = renderMarkdown("**[docs](https://example.com)**");
    assert(
      wrappedHtml.includes('<strong><a href="https://example.com/" target="_blank" rel="noopener noreferrer">docs</a></strong>'),
      `[${modeLabel}] Bold-wrapped link must render properly: ${wrappedHtml}`
    );
  }

  const h3 = createTutorHarness();
  assertLinkUrlIsolation(h3.ctx.window.QuizAiTutor.renderMarkdown, "fallback");
  await h3.triggerKatexLoaded();
  assertLinkUrlIsolation(h3.ctx.window.QuizAiTutor.renderMarkdown, "katex");

  // 7. Consolidated unavailable notices & hidden quick prompts (no_key and offline)
  {
    const hNoKey = createTutorHarness({ syncKey: "" });
    const tutorNoKey = hNoKey.ctx.window.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({
        q: Q1,
        chapterTitle: "第 3 章 酶",
        language: "zh",
        localChoice: "",
        note: "",
        showAnsPanel: false,
        isExamActive: false,
      }),
    });
    tutorNoKey.toggle();
    tutorNoKey.syncContext();
    const noticeNoKey = hNoKey.container.querySelector("#aiNoticeBanner");
    const qpNoKey = hNoKey.container.querySelector("#aiQuickPrompts");
    const msgNoKey = hNoKey.container.querySelector("#aiMessages").innerHTML;
    assert.equal(noticeNoKey.classList.contains("hidden"), true, "Empty no_key state must keep #aiNoticeBanner hidden");
    assert.equal(noticeNoKey.innerHTML, "", "Hidden #aiNoticeBanner must have empty content");
    assert.equal(qpNoKey.classList.contains("hidden"), true, "no_key state must hide #aiQuickPrompts");
    assert.equal(qpNoKey.innerHTML, "", "no_key state must not render disabled quick prompt chips");
    assert.equal((msgNoKey.match(/ai-empty-hint is-unavailable/g) || []).length, 1, "no_key state must render exactly one unavailable card");
    assert.equal((msgNoKey.match(/index\.html\?sync=1/g) || []).length, 1, "no_key state must render exactly one setup link");

    const hOffline = createTutorHarness({ protocol: "file:", syncKey: "" });
    const tutorOffline = hOffline.ctx.window.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({
        q: Q1,
        chapterTitle: "第 3 章 酶",
        language: "zh",
        localChoice: "",
        note: "",
        showAnsPanel: false,
        isExamActive: false,
      }),
    });
    tutorOffline.toggle();
    tutorOffline.syncContext();
    const noticeOffline = hOffline.container.querySelector("#aiNoticeBanner");
    const qpOffline = hOffline.container.querySelector("#aiQuickPrompts");
    const msgOffline = hOffline.container.querySelector("#aiMessages").innerHTML;
    assert.equal(noticeOffline.classList.contains("hidden"), true, "Empty offline state must keep #aiNoticeBanner hidden");
    assert.equal(qpOffline.classList.contains("hidden"), true, "offline state must hide #aiQuickPrompts");
    assert(msgOffline.includes("ai-empty-hint is-unavailable"), "offline state must render unavailable card");
    assert(!/file:\/\/|cloudflare/i.test(msgOffline), `offline copy must not expose file:// or Cloudflare jargon: ${msgOffline}`);
  }

  // 8. Non-retryable 401/403 vs retryable 429/500/network error classification
  {
    const hErr = createTutorHarness();
    const tutorErr = hErr.ctx.window.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({
        q: Q1,
        chapterTitle: "第 3 章 酶",
        language: "zh",
        localChoice: "",
        note: "",
        showAnsPanel: false,
        isExamActive: false,
      }),
    });
    tutorErr.toggle();
    tutorErr.syncContext();

    async function sendAndGetMessagesHtml(fetchHandler) {
      hErr.advanceClock(20_000);
      hErr.setNextFetchHandler(fetchHandler);
      hErr.container.querySelector("#aiPromptInput").value = "请解释一下这道题";
      hErr.container.querySelector("#aiSendBtn").click();
      await new Promise(r => setTimeout(r, 20));
      return hErr.container.querySelector("#aiMessages").innerHTML;
    }

    // 401 invalid key -> setup link + restore, NO retry button
    const html401 = await sendAndGetMessagesHtml(async () => ({
      ok: false,
      status: 401,
      headers: { get: () => null },
      json: async () => ({ error: "同步口令格式无效，请返回首页检查" }),
    }));
    assert(!html401.includes("data-retry-idx"), "401 response must not render a retry button");
    assert(html401.includes('href="index.html?sync=1"'), "401 response must render passphrase setup link");
    assert(html401.includes("data-restore-idx"), "401 response must keep restore-to-input button");

    // 403 structured codes -> admin guidance + restore, NO retry button
    for (const [code, serverMsg] of [
      ["passphrase_pending", "该口令正在等待管理员审核批准"],
      ["passphrase_disabled", "该口令已被管理员停用"],
      ["ai_disabled", "当前口令暂未开启 Gemini AI 助教权限，请联系管理员授权"],
      ["ai_not_authorized", "当前口令尚未加入成员名单，请联系管理员在后台添加并开启 AI 权限"],
    ]) {
      const h403 = createTutorHarness();
      const t403 = h403.ctx.window.QuizAiTutor.mount({
        course: "biochem",
        getContext: () => ({
          q: Q1,
          chapterTitle: "第 3 章 酶",
          language: "zh",
          localChoice: "",
          note: "",
          showAnsPanel: false,
          isExamActive: false,
        }),
      });
      t403.toggle();
      t403.syncContext();
      h403.setNextFetchHandler(async () => ({
        ok: false,
        status: 403,
        headers: { get: () => null },
        json: async () => ({ code, error: serverMsg }),
      }));
      h403.container.querySelector("#aiPromptInput").value = "测试 403";
      h403.container.querySelector("#aiSendBtn").click();
      await new Promise(r => setTimeout(r, 20));
      const html403 = h403.container.querySelector("#aiMessages").innerHTML;
      assert(!html403.includes("data-retry-idx"), `403 (${code}) must not render a retry button`);
      assert(html403.includes("ai-recovery-hint"), `403 (${code}) must render administrator guidance`);
      assert(html403.includes("管理员"), `403 (${code}) guidance must mention administrator approval/help`);
      assert(html403.includes("data-restore-idx"), `403 (${code}) must keep restore-to-input button`);
    }

    // 429 rate limit -> retry button + restore button
    const html429 = await sendAndGetMessagesHtml(async () => ({
      ok: false,
      status: 429,
      headers: { get: name => (name === "Retry-After" ? "5" : null) },
      json: async () => ({ code: "rate_limited", error: "请求过于频繁", retryAfter: 5 }),
    }));
    assert(html429.includes("data-retry-idx"), "429 response must retain retry button");
    assert(html429.includes("data-restore-idx"), "429 response must retain restore-to-input button");

    // 500 server error -> retry button + restore button
    const html500 = await sendAndGetMessagesHtml(async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      json: async () => ({ error: "服务器内部错误" }),
    }));
    assert(html500.includes("data-retry-idx"), "500 response must retain retry button");
    assert(html500.includes("data-restore-idx"), "500 response must retain restore-to-input button");

    // Network error -> retry button + restore button
    const htmlNet = await sendAndGetMessagesHtml(async () => {
      throw new Error("Failed to fetch");
    });
    assert(htmlNet.includes("data-retry-idx"), "Network error must retain retry button");
    assert(htmlNet.includes("data-restore-idx"), "Network error must retain restore-to-input button");
  }

  // 9. Course lookup via Object.hasOwn in mount() and buildQuestionPayload()
  {
    async function mountAndSend(quizCourses, mountCourse, afterMount) {
      const hCourse = createTutorHarness({ quizCourses });
      const tutorCourse = hCourse.ctx.window.QuizAiTutor.mount({
        course: mountCourse,
        getContext: () => ({
          q: Q1,
          chapterTitle: "第 3 章 酶",
          language: "zh",
          localChoice: "",
          note: "",
          showAnsPanel: false,
          isExamActive: false,
        }),
      });
      if (typeof afterMount === "function") afterMount(hCourse);
      tutorCourse.toggle();
      tutorCourse.syncContext();
      hCourse.container.querySelector("#aiPromptInput").value = "测试课程解析";
      hCourse.container.querySelector("#aiSendBtn").click();
      await new Promise(r => setTimeout(r, 20));
      assert.equal(hCourse.stats.fetchPayloads.length, 1, "Expected one /api/ai request");
      return {
        body: hCourse.stats.fetchPayloads[0],
        hCourse,
      };
    }

    // 9a. Valid course key in window.QuizCourses
    {
      const { body } = await mountAndSend(
        {
          biochem: { name: "生物化学", aiLabel: "生物化学与分子生物学" },
          histology: { name: "组织学与胚胎学", aiLabel: "组织学与胚胎学（自定义）" },
        },
        "histology"
      );
      assert.equal(body.course, "histology", "Valid course key must be preserved by mount()");
      assert.equal(body.question.courseLabel, "组织学与胚胎学（自定义）", "buildQuestionPayload() must resolve courseCfg.aiLabel");
      assert.deepEqual(body.question.assetImages, ["histology/assets/enzyme-curve.png"], "Non-biochem course must prefix relative asset paths");
    }

    // 9b. Null-prototype window.QuizCourses map
    {
      const nullProtoCourses = Object.create(null);
      nullProtoCourses.immunology = { name: "医学免疫学" };
      const { body } = await mountAndSend(nullProtoCourses, "immunology");
      assert.equal(body.course, "immunology", "Null-prototype QuizCourses must work with Object.hasOwn in mount()");
      assert.equal(body.question.courseLabel, "医学免疫学", "Null-prototype QuizCourses must work with Object.hasOwn in buildQuestionPayload()");
      assert.deepEqual(body.question.assetImages, ["immunology/assets/enzyme-curve.png"]);
    }

    // 9c. Unknown course key falls back to "biochem"
    {
      const { body } = await mountAndSend(
        {
          biochem: { name: "生物化学", aiLabel: "生化定制标签" },
          histology: { name: "组织学与胚胎学" },
        },
        "unknown-course"
      );
      assert.equal(body.course, "biochem", "Unknown course key must fall back to biochem");
      assert.equal(body.question.courseLabel, "生化定制标签", "Fallback biochem course must resolve its own QuizCourses entry");
      assert.deepEqual(body.question.assetImages, ["assets/enzyme-curve.png"], "Fallback biochem course must not prefix asset paths");
    }

    // 9d. Inherited prototype keys (e.g. "toString") must NOT match in mount() or buildQuestionPayload()
    {
      const protoCourses = Object.create({
        biochem: { name: "Inherited Biochem" },
        histology: { name: "Inherited Histology" },
      });
      const { body } = await mountAndSend(protoCourses, "toString");
      assert.equal(body.course, "biochem", "Inherited prototype key 'toString' must fall back to biochem");
      assert.equal(
        body.question.courseLabel,
        "生物化学与分子生物学",
        "Inherited 'biochem' on QuizCourses prototype must not be used by buildQuestionPayload()"
      );

      // Also verify inherited course key on QuizCourses prototype is ignored by mount()
      const { body: bodyInheritedCourse } = await mountAndSend(protoCourses, "histology");
      assert.equal(bodyInheritedCourse.course, "biochem", "Inherited course key on prototype must not match in mount()");
      assert.equal(bodyInheritedCourse.question.courseLabel, "生物化学与分子生物学");

      // And verify non-biochem portalSyncHref fallback when no_key state is rendered for inherited key
      const hProtoNoKey = createTutorHarness({ syncKey: "", quizCourses: { histology: { name: "组织学与胚胎学" } } });
      const tutorProtoNoKey = hProtoNoKey.ctx.window.QuizAiTutor.mount({
        course: "toString",
        getContext: () => ({
          q: Q1,
          chapterTitle: "第 3 章 酶",
          language: "zh",
          localChoice: "",
          note: "",
          showAnsPanel: false,
          isExamActive: false,
        }),
      });
      tutorProtoNoKey.toggle();
      tutorProtoNoKey.syncContext();
      assert(
        hProtoNoKey.container.querySelector("#aiMessages").innerHTML.includes('href="index.html?sync=1"'),
        "Inherited key 'toString' must fall back to biochem portalSyncHref"
      );
    }

    // 9e. Missing window.QuizCourses (undefined at mount and/or at payload build time)
    {
      const { body } = await mountAndSend(undefined, "histology");
      assert.equal(body.course, "biochem", "Missing window.QuizCourses must fall back to biochem");
      assert.equal(
        body.question.courseLabel,
        "生物化学与分子生物学",
        "Missing window.QuizCourses must fall back to default courseLabel"
      );

      // Present at mount, removed before buildQuestionPayload()
      const { body: bodyRemovedAfterMount } = await mountAndSend(
        { histology: { name: "组织学与胚胎学" } },
        "histology",
        hCourse => { hCourse.ctx.window.QuizCourses = undefined; }
      );
      assert.equal(bodyRemovedAfterMount.course, "histology");
      assert.equal(
        bodyRemovedAfterMount.question.courseLabel,
        "生物化学与分子生物学",
        "Removing window.QuizCourses before send must safely fall back to default courseLabel"
      );
    }
  }

  console.log("OK: tutor syncContext deduplication, empty-list sync, metadata decoupling, renderMessages gating, completed HTML caching, Clear reset, onKatexReady cache invalidation, Markdown link URL isolation, consolidated unavailable notices, auth error classification, and Object.hasOwn course lookups");
}

// ---------------------------------------------------------------------------
// 7. Desktop AI Tutor focus flow, Escape dismissal, re-render focus recovery,
//    and LiveAnnouncer clear/abort status announcements
// ---------------------------------------------------------------------------
async function runDesktopA11yTests() {
  const focusManagerSrc = readFileSync(new URL("../focus-manager.js", import.meta.url), "utf8");

  class A11yMockElement {
    constructor(tagName, id = "", doc = null) {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.nodeType = 1;
      this._doc = doc;
      this._attrs = new Map();
      this._classes = new Set();
      this._listeners = new Map();
      this._innerHTML = "";
      this._textContent = "";
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.value = "";
      this.disabled = false;
      this.hidden = false;
      this.inert = false;
      this.scrollTop = 0;
      this.scrollHeight = 800;
      this.clientHeight = 400;
      this.style = {
        removeProperty() {},
        setProperty() {},
      };
      this.classList = {
        add: (...cls) => cls.forEach(c => this._classes.add(c)),
        remove: (...cls) => cls.forEach(c => this._classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (this._classes.has(c)) this._classes.delete(c);
            else this._classes.add(c);
          } else if (force) this._classes.add(c);
          else this._classes.delete(c);
        },
        contains: c => this._classes.has(c),
      };
      this._byId = new Map();
      this._dynamicBtns = [];
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this._doc?.body) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    setAttribute(k, v) { this._attrs.set(k, String(v)); }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    hasAttribute(k) { return this._attrs.has(k); }
    removeAttribute(k) { this._attrs.delete(k); }
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, []);
      this._listeners.get(ev).push(fn);
    }
    click() {
      if (this.disabled) return;
      (this._listeners.get("click") || []).forEach(fn => fn({ type: "click", preventDefault() {}, target: this }));
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel === "[inert]" && cur.inert) return cur;
        if (sel === "details:not([open])") return null;
        if (sel === ".header-overflow-wrap" && cur._classes.has("header-overflow-wrap")) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    matches(sel) {
      if (sel.includes("button") && this.tagName === "BUTTON" && !this.disabled) return true;
      if (sel.includes("textarea") && this.tagName === "TEXTAREA" && !this.disabled) return true;
      if (sel.includes("input") && this.tagName === "INPUT" && !this.disabled) return true;
      if (sel.includes("select") && this.tagName === "SELECT" && !this.disabled) return true;
      if (sel.includes("[tabindex]") && this.hasAttribute("tabindex") && this.getAttribute("tabindex") !== "-1") return true;
      return false;
    }
    getClientRects() {
      if (this.hidden || this._classes.has("hidden")) return [];
      return [{ width: 100, height: 24 }];
    }
    focus() {
      if (this.disabled || this.hidden || this._classes.has("hidden") || this.inert || this.closest("[inert]")) return;
      if (this._doc) this._doc.activeElement = this;
    }
    querySelector(sel) {
      if (sel.startsWith("#")) return this._byId.get(sel.slice(1)) || null;
      return null;
    }
    querySelectorAll(sel) {
      if (sel === "[data-rm-att]" || sel === ".ai-att-remove") {
        return this._dynamicBtns.filter(b => b.dataset.rmAtt !== undefined);
      }
      if (sel === "[data-retry-idx]") {
        return this._dynamicBtns.filter(b => b.dataset.retryIdx !== undefined);
      }
      if (sel === "[data-continue-idx]") {
        return this._dynamicBtns.filter(b => b.dataset.continueIdx !== undefined);
      }
      if (sel === "[data-restore-idx]") {
        return this._dynamicBtns.filter(b => b.dataset.restoreIdx !== undefined);
      }
      if (sel === "[data-copy-idx]" || sel === "[data-note-idx]" || sel === "[data-qp-idx]") {
        return [];
      }
      if (sel.includes("#aiMessages [data-retry-idx]")) {
        const msgWrap = this._byId.get("aiMessages");
        return msgWrap ? msgWrap._dynamicBtns.filter(b => b.dataset.retryIdx !== undefined || b.dataset.continueIdx !== undefined) : [];
      }
      if (sel.includes("#aiMessages [data-restore-idx]")) {
        const msgWrap = this._byId.get("aiMessages");
        return msgWrap ? msgWrap._dynamicBtns.filter(b => b.dataset.restoreIdx !== undefined) : [];
      }
      if (sel.includes("button:not([disabled])")) {
        const out = [];
        const walk = node => {
          for (const ch of node.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      }
      return [];
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = String(v);
      if (this.tagName === "TEMPLATE") {
        const plain = this._innerHTML.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        this.content = {
          nodeType: 11,
          childNodes: [{ nodeType: 3, nodeValue: plain }],
        };
      } else if (this.id === "aiAttachmentPreview") {
        // Disconnect old dynamic buttons
        for (const old of this._dynamicBtns) old.parentElement = null;
        this._dynamicBtns = [];
        this.children = [];
        const re = /data-rm-att="(\d+)"/g;
        let m;
        while ((m = re.exec(this._innerHTML))) {
          const b = new A11yMockElement("button", "", this._doc);
          b.classList.add("ai-att-remove");
          b.dataset.rmAtt = m[1];
          this.appendChild(b);
          this._dynamicBtns.push(b);
        }
        if (this._doc && this._doc.activeElement && !this._doc.activeElement.isConnected) {
          this._doc.activeElement = this._doc.body;
        }
      } else if (this.id === "aiMessages") {
        for (const old of this._dynamicBtns) old.parentElement = null;
        this._dynamicBtns = [];
        this.children = [];
        for (const [attr, prop] of [
          ["data-retry-idx", "retryIdx"],
          ["data-continue-idx", "continueIdx"],
          ["data-restore-idx", "restoreIdx"],
        ]) {
          const re = new RegExp(`${attr}="(\\d+)"`, "g");
          let m;
          while ((m = re.exec(this._innerHTML))) {
            const b = new A11yMockElement("button", "", this._doc);
            b.dataset[prop] = m[1];
            this.appendChild(b);
            this._dynamicBtns.push(b);
          }
        }
        if (this._doc && this._doc.activeElement && !this._doc.activeElement.isConnected) {
          this._doc.activeElement = this._doc.body;
        }
      }
    }
    get textContent() { return this._textContent; }
    set textContent(v) { this._textContent = String(v); }
  }

  function createA11yHarness({ syncKey = "test-sync-key-12345", protocol = "https:", innerWidth = 1280 } = {}) {
    const announcements = [];
    const byId = new Map();
    const doc = {
      body: null,
      documentElement: null,
      activeElement: null,
      currentScript: null,
      head: { appendChild() {} },
      getElementById: id => byId.get(id) || null,
      querySelector: () => null,
      createElement: tag => new A11yMockElement(tag, "", doc),
      addEventListener() {},
      removeEventListener() {},
    };
    doc.body = new A11yMockElement("body", "", doc);
    doc.documentElement = new A11yMockElement("html", "", doc);
    doc.activeElement = doc.body;

    const container = doc.body.appendChild(new A11yMockElement("aside", "aiTutorSection", doc));
    container.classList.add("hidden");
    const toggleBtn = doc.body.appendChild(new A11yMockElement("button", "btnToggleAi", doc));
    byId.set("aiTutorSection", container);
    byId.set("btnToggleAi", toggleBtn);

    const shellSpecs = [
      ["aiClearBtn", "button"],
      ["aiCloseBtn", "button"],
      ["aiContextChip", "span"],
      ["aiModelSelect", "select"],
      ["aiNoticeBanner", "div"],
      ["aiQuickPrompts", "div"],
      ["aiMessages", "div"],
      ["aiAttachmentPreview", "div"],
      ["aiFileInput", "input"],
      ["aiAttachBtn", "button"],
      ["aiPromptInput", "textarea"],
      ["aiSendBtn", "button"],
    ];
    for (const [id, tag] of shellSpecs) {
      const child = container.appendChild(new A11yMockElement(tag, id, doc));
      if (id === "aiFileInput") child.hidden = true;
      container._byId.set(id, child);
      byId.set(id, child);
    }

    let nowOffset = 0;
    const origDateNow = Date.now;
    let customFetch = null;

    const win = {
      innerWidth,
      innerHeight: 800,
      matchMedia: q => ({
        matches: q.includes("1120") ? innerWidth <= 1120 : (q.includes("820") ? innerWidth <= 820 : false),
      }),
      addEventListener() {},
      getComputedStyle: el => ({
        display: el.hidden || el.classList.contains("hidden") ? "none" : "block",
        visibility: "visible",
      }),
      HTMLElement: A11yMockElement,
      Element: A11yMockElement,
      Node: A11yMockElement,
      LiveAnnouncer: {
        announce(msg, priority) {
          announcements.push({ msg, priority });
        },
      },
      document: doc,
    };
    win.window = win;

    const ctx = {
      console,
      URL,
      Date: Object.assign(function (...args) { return new Date(...args); }, {
        now: () => origDateNow() + nowOffset,
      }),
      Math,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      RegExp,
      Error,
      Promise,
      AbortController,
      TextDecoder,
      TextEncoder,
      setTimeout,
      clearTimeout,
      HTMLElement: A11yMockElement,
      Element: A11yMockElement,
      Node: A11yMockElement,
      localStorage: {
        getItem: k => (k === "medical_quiz_shared_sync_key_v1" ? syncKey : null),
        setItem() {},
      },
      location: { protocol },
      window: win,
      document: doc,
      fetch: (...args) => customFetch(...args),
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(utilsSrc, ctx, { filename: "utils.js" });
    vm.runInContext(focusManagerSrc, ctx, { filename: "focus-manager.js" });
    vm.runInContext(aiTutorSrc, ctx, { filename: "ai-tutor.js" });

    return {
      ctx,
      win,
      doc,
      container,
      toggleBtn,
      announcements,
      setFetch(fn) { customFetch = fn; },
      advanceClock(ms) { nowOffset += ms; },
      setSyncKey(k) { syncKey = k; },
    };
  }

  // 7a. FocusManager exports focusInitialTarget and restoreTriggerFocus
  {
    const h = createA11yHarness();
    assert.equal(typeof h.win.FocusManager.focusInitialTarget, "function", "FocusManager must export focusInitialTarget");
    assert.equal(typeof h.win.FocusManager.restoreTriggerFocus, "function", "FocusManager must export restoreTriggerFocus");
  }

  // 7b. Desktop open focus entry: ready -> #aiPromptInput; no_key -> #aiCloseBtn; offline -> #aiCloseBtn;
  //     unavailable close button -> #aiTutorSection with tabindex="-1"
  {
    // Ready state
    const hReady = createA11yHarness({ syncKey: "valid-key-12345" });
    const tutorReady = hReady.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: false, isExamActive: false }),
    });
    tutorReady.syncContext();
    hReady.toggleBtn.focus();
    tutorReady.toggle();
    assert.equal(hReady.doc.activeElement, hReady.container.querySelector("#aiPromptInput"), "Desktop open in ready state must focus #aiPromptInput");

    // #aiCloseBtn click restores focus to #btnToggleAi
    hReady.container.querySelector("#aiCloseBtn").click();
    assert.equal(tutorReady.isOpen(), false, "#aiCloseBtn must close panel");
    assert.equal(hReady.doc.activeElement, hReady.toggleBtn, "#aiCloseBtn click on desktop must restore focus to #btnToggleAi");

    // Programmatic close({ restoreFocus: false }) must NOT pull focus to #btnToggleAi
    tutorReady.toggle();
    hReady.doc.activeElement = hReady.doc.body;
    tutorReady.close({ restoreFocus: false });
    assert.equal(tutorReady.isOpen(), false);
    assert.equal(hReady.doc.activeElement, hReady.doc.body, "close({ restoreFocus: false }) must not pull focus to #btnToggleAi");

    // close({ restoreFocus: true }) restores focus to #btnToggleAi
    tutorReady.toggle();
    tutorReady.close({ restoreFocus: true });
    assert.equal(hReady.doc.activeElement, hReady.toggleBtn, "close({ restoreFocus: true }) on desktop must restore focus to #btnToggleAi");

    // no_key state -> fallback to #aiCloseBtn
    const hNoKey = createA11yHarness({ syncKey: "" });
    const tutorNoKey = hNoKey.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: false, isExamActive: false }),
    });
    tutorNoKey.syncContext();
    hNoKey.toggleBtn.focus();
    tutorNoKey.toggle();
    assert.equal(hNoKey.container.querySelector("#aiPromptInput").disabled, true, "#aiPromptInput should be disabled in no_key state");
    assert.equal(hNoKey.doc.activeElement, hNoKey.container.querySelector("#aiCloseBtn"), "Desktop open in no_key state must fall back to #aiCloseBtn");

    // offline state -> fallback to #aiCloseBtn
    const hOffline = createA11yHarness({ protocol: "file:" });
    const tutorOffline = hOffline.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: false, isExamActive: false }),
    });
    tutorOffline.syncContext();
    hOffline.toggleBtn.focus();
    tutorOffline.toggle();
    assert.equal(hOffline.doc.activeElement, hOffline.container.querySelector("#aiCloseBtn"), "Desktop open in offline state must fall back to #aiCloseBtn");

    // If all controls inside container are disabled/hidden -> fallback to #aiTutorSection with tabindex="-1"
    const hContainerFallback = createA11yHarness({ syncKey: "" });
    const tutorFallback = hContainerFallback.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: false, isExamActive: false }),
    });
    tutorFallback.syncContext();
    hContainerFallback.container.querySelector("#aiCloseBtn").disabled = true;
    hContainerFallback.container.querySelector("#aiModelSelect").disabled = true;
    tutorFallback.toggle();
    assert.equal(hContainerFallback.doc.activeElement, hContainerFallback.container, "Fallback when controls are unavailable must focus #aiTutorSection");
    assert.equal(hContainerFallback.container.getAttribute("tabindex"), "-1", "Fallback container must receive tabindex=-1");
  }

  // 7c. Clear button live announcements + focus recovery (enabled & disabled composer)
  {
    const h = createA11yHarness({ syncKey: "valid-key-12345" });
    h.setFetch(async () => {
      const sse = `event: meta\ndata: ${JSON.stringify({ interactionId: "i1", model: "gemini-helium" })}\n\nevent: delta\ndata: ${JSON.stringify({ text: "回答内容" })}\n\nevent: done\ndata: ${JSON.stringify({ interactionId: "i1" })}\n\n`;
      const encoded = new TextEncoder().encode(sse);
      let sent = false;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: { getReader: () => ({ async read() { if (sent) return { done: true }; sent = true; return { done: false, value: encoded }; } }) },
      };
    });
    const tutor = h.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: true, isExamActive: false }),
    });
    tutor.syncContext();
    tutor.toggle();
    h.container.querySelector("#aiPromptInput").value = "测试提问";
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 20));
    h.announcements.length = 0;

    const clearBtn = h.container.querySelector("#aiClearBtn");
    clearBtn.focus();
    clearBtn.click();
    assert.equal(h.announcements.length, 1, "Arming clear confirmation must announce once");
    assert.equal(h.announcements[0].priority, "polite", "Clear arm announcement must be polite");
    assert(h.announcements[0].msg.includes("确认清空"), `Unexpected clear arm announcement: ${h.announcements[0].msg}`);

    clearBtn.click();
    assert.equal(clearBtn.disabled, true, "Clear button disables after clearing");
    assert.equal(h.doc.activeElement, h.container.querySelector("#aiPromptInput"), "Confirming clear must move focus to enabled #aiPromptInput");
    assert.equal(h.announcements.length, 2, "Confirming clear must announce completion");
    assert.equal(h.announcements[1].priority, "polite");
    assert(h.announcements[1].msg.includes("已清空"), `Unexpected clear completion announcement: ${h.announcements[1].msg}`);

    // Now test clear confirm when composer is disabled (no_key) -> focus moves to #aiCloseBtn
    h.advanceClock(3000);
    tutor.syncContext();
    h.container.querySelector("#aiPromptInput").value = "第二轮";
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 20));
    h.setSyncKey("");
    tutor.syncContext();
    assert.equal(h.container.querySelector("#aiPromptInput").disabled, true);
    clearBtn.focus();
    clearBtn.click();
    clearBtn.click();
    assert.equal(h.doc.activeElement, h.container.querySelector("#aiCloseBtn"), "Confirming clear with disabled composer must move focus to #aiCloseBtn");
  }

  // 7d. Stream abort announcement & retry / continue focus recovery
  {
    const h = createA11yHarness({ syncKey: "valid-key-12345" });
    let abortReaderReject = null;
    let mode = "abort-partial";
    h.setFetch(async (_url, init) => {
      if (mode === "abort-partial") {
        const partial = new TextEncoder().encode(`event: delta\ndata: ${JSON.stringify({ text: "部分回答" })}\n\n`);
        let chunkIndex = 0;
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          body: {
            getReader: () => ({
              read() {
                if (chunkIndex === 0) {
                  chunkIndex++;
                  return Promise.resolve({ done: false, value: partial });
                }
                return new Promise((_res, rej) => {
                  abortReaderReject = () => {
                    const err = new Error("Aborted");
                    err.name = "AbortError";
                    rej(err);
                  };
                  init.signal.addEventListener("abort", abortReaderReject);
                });
              },
            }),
          },
        };
      }
      if (mode === "fail") {
        return {
          ok: false,
          status: 500,
          headers: { get: () => null },
          json: async () => ({ error: "服务器暂时异常" }),
        };
      }
      // Hang open so streaming stays active during synchronous click check
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: {
          getReader: () => ({
            read() {
              return new Promise((_res, rej) => {
                init.signal.addEventListener("abort", () => {
                  const err = new Error("Aborted");
                  err.name = "AbortError";
                  rej(err);
                });
              });
            },
          }),
        },
      };
    });

    const tutor = h.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: true, isExamActive: false }),
    });
    tutor.syncContext();
    tutor.toggle();
    h.container.querySelector("#aiPromptInput").value = "解释糖酵解";
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 15));
    h.announcements.length = 0;

    // Click #aiSendBtn ("停止") to abort partial reply
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 20));
    assert(
      h.announcements.some(a => a.priority === "polite" && a.msg === "已停止生成"),
      `Aborting partial reply must announce polite "已停止生成", got: ${JSON.stringify(h.announcements)}`
    );
    assert(
      !h.announcements.some(a => a.msg.includes("已回复完成")),
      `Aborting partial reply must NOT announce completion, got: ${JSON.stringify(h.announcements)}`
    );

    // Clicking [data-continue-idx] on aborted partial message must move focus to #aiSendBtn
    h.advanceClock(3000);
    tutor.syncContext();
    mode = "hang";
    const continueBtn = h.container.querySelector("#aiMessages").querySelectorAll("[data-continue-idx]")[0];
    assert(continueBtn, "Aborted partial reply must render a [data-continue-idx] button");
    continueBtn.focus();
    continueBtn.click();
    assert.equal(h.doc.activeElement, h.container.querySelector("#aiSendBtn"), "Activating [data-continue-idx] must move focus to #aiSendBtn");

    // Stop hang stream, trigger failed message, then test [data-retry-idx] focus recovery
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 15));
    h.advanceClock(3000);
    tutor.syncContext();
    mode = "fail";
    h.container.querySelector("#aiPromptInput").value = "触发失败";
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 20));

    h.advanceClock(3000);
    tutor.syncContext();
    mode = "hang";
    const retryBtn = h.container.querySelector("#aiMessages").querySelectorAll("[data-retry-idx]")[0];
    assert(retryBtn, "Failed reply must render a [data-retry-idx] button");
    retryBtn.focus();
    retryBtn.click();
    assert.equal(h.doc.activeElement, h.container.querySelector("#aiSendBtn"), "Activating [data-retry-idx] must move focus to #aiSendBtn");
    h.container.querySelector("#aiSendBtn").click();
    await new Promise(r => setTimeout(r, 15));
  }

  // 7e. Attachment removal focus recovery: next .ai-att-remove -> #aiAttachBtn when empty
  {
    const h = createA11yHarness({ syncKey: "valid-key-12345" });
    h.setFetch(async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      json: async () => ({ error: "fail" }),
    }));
    // Use restoreToComposer via a failed message with attachments? Simpler: trigger paste with FileReader/Image mock
    const fakeImages = [
      { name: "img1.png", type: "image/png", size: 100 },
      { name: "img2.png", type: "image/png", size: 100 },
    ];
    h.ctx.FileReader = class {
      readAsDataURL() {
        this.result = "data:image/png;base64,AAAA";
        setTimeout(() => this.onload?.(), 0);
      }
    };
    h.ctx.Image = class {
      set src(_v) {
        this.width = 100;
        this.height = 100;
        setTimeout(() => this.onload?.(), 0);
      }
    };
    const origCreate = h.doc.createElement;
    h.doc.createElement = tag => {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage() {} }),
          toDataURL: () => "data:image/png;base64,BBBB",
        };
      }
      return origCreate(tag);
    };

    const tutor = h.win.QuizAiTutor.mount({
      course: "biochem",
      getContext: () => ({ q: Q1, chapterTitle: "第 3 章", language: "zh", localChoice: "", note: "", showAnsPanel: false, isExamActive: false }),
    });
    tutor.syncContext();
    tutor.toggle();

    const fileInput = h.container.querySelector("#aiFileInput");
    const changeHandlers = fileInput._listeners.get("change") || [];
    for (const fn of changeHandlers) {
      await fn({ target: { files: fakeImages, value: "" } });
    }
    const attWrap = h.container.querySelector("#aiAttachmentPreview");
    let rmBtns = attWrap.querySelectorAll("[data-rm-att]");
    assert.equal(rmBtns.length, 2, "Two attachments should render two remove buttons");

    // Remove first attachment -> focus moves to remaining .ai-att-remove button
    rmBtns[0].focus();
    rmBtns[0].click();
    rmBtns = attWrap.querySelectorAll("[data-rm-att]");
    assert.equal(rmBtns.length, 1, "One attachment should remain");
    assert.equal(h.doc.activeElement, rmBtns[0], "Removing an attachment must move focus to the next .ai-att-remove button");

    // Remove last attachment -> focus moves to #aiAttachBtn
    rmBtns[0].click();
    assert.equal(attWrap.querySelectorAll("[data-rm-att]").length, 0);
    assert.equal(h.doc.activeElement, h.container.querySelector("#aiAttachBtn"), "Removing last attachment must move focus to #aiAttachBtn");
  }

  // 7f. app.js Escape handler: desktop closes aiTutor with restoreFocus: true;
  //     open modal dialog closes only modal and leaves aiTutor open
  {
    const escapeBlockMatch = appSrc.match(/document\.addEventListener\("keydown", e => \{[\s\S]*?if \(e\.key === "Escape"\) \{[\s\S]*?\n      \}/);
    assert(escapeBlockMatch, "Could not locate Escape handler in app.js");
    const escapeBody = escapeBlockMatch[0] + "\n    });";

    let keydownHandler = null;
    const modals = {
      lightbox: { open: false },
      examLeaveModal: { open: false },
      dataModal: { open: false },
    };
    const calls = [];
    let aiOpen = true;
    const escapeCtx = {
      document: {
        activeElement: null,
        addEventListener(ev, fn) { if (ev === "keydown") keydownHandler = fn; },
      },
      window: { innerWidth: 1280 },
      topbarEl: { classList: { contains: () => false } },
      searchToggleBtn: null,
      state: { tagPopoverOpen: false },
      $: id => modals[id] || null,
      closeLightbox() { modals.lightbox.open = false; calls.push("closeLightbox"); },
      closeExamLeaveModal() { modals.examLeaveModal.open = false; calls.push("closeExamLeaveModal"); },
      closeDataModal() { modals.dataModal.open = false; calls.push("closeDataModal"); },
      closeMobileDrawers() { calls.push("closeMobileDrawers"); },
      setSearchOpen() { calls.push("setSearchOpen"); },
      setTagPopoverOpen() { calls.push("setTagPopoverOpen"); },
      aiTutor: {
        isOpen: () => aiOpen,
        close(opts) { aiOpen = false; calls.push({ closeAi: opts }); },
      },
    };
    vm.createContext(escapeCtx);
    vm.runInContext(escapeBody, escapeCtx, { filename: "app-escape-subset.js" });
    assert(typeof keydownHandler === "function");

    // Modal open over AI tutor -> Escape closes only modal, leaves AI tutor open
    modals.dataModal.open = true;
    aiOpen = true;
    calls.length = 0;
    keydownHandler({ key: "Escape", target: { tagName: "DIV" }, defaultPrevented: false });
    assert.deepEqual(calls, ["closeDataModal"], "Escape with #dataModal open must close only #dataModal");
    assert.equal(aiOpen, true, "AI tutor must stay open when Escape closes a modal dialog");

    // No modal open on desktop (> 1120px) -> Escape closes AI tutor with restoreFocus: true
    calls.length = 0;
    keydownHandler({ key: "Escape", target: { tagName: "TEXTAREA" }, defaultPrevented: false });
    assert.equal(aiOpen, false, "Escape on desktop must close open AI tutor");
    const closeCall = calls.find(c => typeof c === "object" && c.closeAi);
    assert.equal(
      closeCall?.closeAi?.restoreFocus,
      true,
      "Desktop Escape must call aiTutor.close({ restoreFocus: true })"
    );
  }

  console.log("OK: desktop AI tutor focus entry/restoration, Escape dismissal & modal stacking, re-render focus recovery, and clear/abort live announcements");
}

await runTutorTests();
await runDesktopA11yTests();
