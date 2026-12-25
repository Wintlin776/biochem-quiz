import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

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
  vm.createContext(appCtx);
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

  console.log("OK: tutor syncContext deduplication, empty-list sync, metadata decoupling, renderMessages gating, completed HTML caching, Clear reset, onKatexReady cache invalidation, Markdown link URL isolation, consolidated unavailable notices, and auth error classification");
}

await runTutorTests();
