import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const utilsSrc = readFileSync(new URL("../utils.js", import.meta.url), "utf8");
const aiTutorSrc = readFileSync(new URL("../ai-tutor.js", import.meta.url), "utf8");
const katexSrc = readFileSync(new URL("../vendor/katex/katex.min.js", import.meta.url), "utf8");

function loadAiTutor({ withKatex = false, customKatex = null } = {}) {
  const ctx = {
    console,
    URL,
    Date,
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
    setTimeout,
    clearTimeout,
    window: {},
    document: {
      currentScript: null,
      head: { appendChild() {} },
      querySelector: () => null,
      createElement: () => ({ setAttribute() {}, style: {} }),
    },
    location: { protocol: "https:" },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  if (withKatex) {
    vm.runInContext(katexSrc, ctx, { filename: "katex.min.js" });
  }
  if (customKatex) {
    ctx.katex = customKatex;
  }
  vm.runInContext(utilsSrc, ctx, { filename: "utils.js" });
  vm.runInContext(aiTutorSrc, ctx, { filename: "ai-tutor.js" });
  return ctx.window.QuizAiTutor;
}

function streamRender(tutor, fullText, chunkSize) {
  const renderer = tutor.createIncrementalRenderer();
  let committedAll = "";
  let lastTrailing = "";
  const step = Math.max(1, chunkSize);
  for (let pos = step; pos < fullText.length; pos += step) {
    const res = renderer.update(fullText.slice(0, pos));
    if (res.hasNewCommitted) committedAll += res.committedHtml;
    lastTrailing = res.trailingHtml;
  }
  const finalRes = renderer.update(fullText);
  if (finalRes.hasNewCommitted) committedAll += finalRes.committedHtml;
  lastTrailing = finalRes.trailingHtml;
  return {
    html: committedAll + lastTrailing,
    committedOffset: renderer.committedOffset,
  };
}

const RICH_CORPUS = [
  "# 糖酵解与三羧酸循环核心总结",
  "",
  "在有氧条件下，**葡萄糖**经糖酵解生成*丙酮酸*，再进入线粒体彻底氧化。注意区分 ~~底物水平磷酸化~~ 与氧化磷酸化，以及 `$$` 和 `\\[` 这类行内代码标记。",
  "",
  "## 1. 关键限速酶对比表",
  "",
  "| 途径 | 限速酶 | 变构激活剂 | 变构抑制剂 |",
  "| --- | --- | --- | --- |",
  "| 糖酵解 | PFK-1 | AMP、F-2,6-BP | ATP、柠檬酸 |",
  "| 糖异生 | FBPase-1 | 柠檬酸 | AMP、F-2,6-BP |",
  "| TCA 循环 | 异柠檬酸脱氢酶 | ADP、$Ca^{2+}$ | ATP、NADH |",
  "",
  "### 2. 反应式与能量计算",
  "",
  "米氏方程（美元符号块级公式，内部含空行）：",
  "",
  "$$",
  "v = \\frac{V_{\\max}[S]}{K_m + [S]}",
  "",
  "\\Delta G = \\Delta G^{\\circ\\prime} + RT \\ln Q",
  "$$",
  "",
  "括号块级公式（内部同样含空行）：",
  "",
  "\\[",
  "\\text{Glucose} + 2\\text{NAD}^+ + 2\\text{ADP} + 2\\text{P}_i",
  "",
  "\\longrightarrow 2\\text{Pyruvate} + 2\\text{NADH} + 2\\text{ATP}",
  "\\]",
  "",
  "行内公式示例：$K_m = \\frac{k_{-1}+k_2}{k_1}$ 与 \\(\\Delta G < 0\\)，以及转义美元符号 \\$100。",
  "",
  "---",
  "",
  "#### 3. 列表与嵌套列表",
  "",
  "- 不可逆步骤一：己糖激酶（HK）",
  "  - 肝细胞中主要为葡萄糖激酶（GK）",
  "  - 对葡萄糖亲和力较低（$K_m$ 较高）",
  "- 不可逆步骤二：PFK-1",
  "- 不可逆步骤三：丙酮酸激酶（PK）",
  "",
  "1. 第一步：乙酰 CoA 与草酰乙酸缩合",
  "2. 第二步：柠檬酸异构化为异柠檬酸",
  "   1. 经顺乌头酸中间体",
  "   2. 氟乙酸可抑制乌头酸酶",
  "3. 第三步：两次氧化脱羧",
  "",
  "> 临床提示：维生素 $B_1$ 缺乏会影响丙酮酸脱氢酶复合体活性。",
  "> 进而导致乳酸堆积与脚气病。",
  "",
  "> 独立引用块：验证相邻引用块之间的空行切分。",
  "",
  "```python",
  "def michaelis_menten(s, vmax, km):",
  "    # Keep internal blank line inside fenced code block",
  "",
  "    return (vmax * s) / (km + s)",
  "```",
  "",
  "参考链接：[生化笔记](https://example.com/biochem) 结束段落。",
].join("\n");

// 1. Exact HTML equivalence across multiple chunk sizes (fallback mode & real KaTeX mode)
for (const withKatex of [false, true]) {
  const tutor = loadAiTutor({ withKatex });
  const expected = tutor.renderMarkdown(RICH_CORPUS);
  assert(expected.length > 0, "Expected non-empty rendered HTML");

  for (const chunkSize of [1, 7, 23, 60, 250]) {
    const { html, committedOffset } = streamRender(tutor, RICH_CORPUS, chunkSize);
    assert.equal(
      html,
      expected,
      `HTML mismatch (withKatex=${withKatex}, chunkSize=${chunkSize})`
    );
    assert(
      committedOffset > 0 && committedOffset < RICH_CORPUS.length,
      `Expected committedOffset to advance past completed blocks (got ${committedOffset})`
    );
  }

  // CRLF line endings equivalence
  const crlfCorpus = RICH_CORPUS.replace(/\n/g, "\r\n");
  const expectedCrlf = tutor.renderMarkdown(crlfCorpus);
  assert.equal(expectedCrlf, expected, "CRLF full render should match LF");
  const { html: crlfStreamHtml } = streamRender(tutor, crlfCorpus, 19);
  assert.equal(crlfStreamHtml, expectedCrlf, "CRLF incremental render should match full render");
}

// 2. Regression: partial table headers and incomplete headings must never stall or diverge
{
  const tutor = loadAiTutor({ withKatex: false });
  const partialCases = [
    "| Col A | Col B |",
    "| Col A | Col B |\n| ---",
    "| Col A | Col B |\n| --- | --- |",
    "| Col A | Col B |\n| --- | --- |\n| 1 | 2 |",
    "### ",
    "##   ",
    "# ",
    "### 标题\n\n| A | B |\n| --- | --- |\n| x | y |",
  ];
  for (const sample of partialCases) {
    const renderer = tutor.createIncrementalRenderer();
    let committed = "";
    let trailing = "";
    for (let i = 1; i <= sample.length; i++) {
      const prefix = sample.slice(0, i);
      const res = renderer.update(prefix);
      if (res.hasNewCommitted) committed += res.committedHtml;
      trailing = res.trailingHtml;
      assert.equal(
        committed + trailing,
        tutor.renderMarkdown(prefix),
        `Partial prefix mismatch for ${JSON.stringify(prefix)}`
      );
    }
  }
}

// 3. Regression: unclosed fenced code, $$, and \[ blocks with internal \n\n stay uncommitted
{
  const tutor = loadAiTutor({ withKatex: true });

  // Unclosed fenced code block
  {
    const r = tutor.createIncrementalRenderer();
    const openFence = "```js\nconst a = 1;\n\nconst b = 2;\n";
    const s1 = r.update(openFence);
    assert.equal(s1.committedOffset, 0, "Unclosed fence with \\n\\n must not commit");
    assert.equal(s1.hasNewCommitted, false);
    const closedFence = openFence + "```\n\nAfter code";
    const s2 = r.update(closedFence);
    assert(s2.committedOffset > openFence.length, "Closed fence followed by \\n\\n should commit");
    assert.equal(s2.committedHtml + s2.trailingHtml, tutor.renderMarkdown(closedFence));
  }

  // Unclosed $$ display math
  {
    const r = tutor.createIncrementalRenderer();
    const openDollar = "$$\na + b = c\n\nd + e = f\n";
    const s1 = r.update(openDollar);
    assert.equal(s1.committedOffset, 0, "Unclosed $$ with \\n\\n must not commit");
    const closedDollar = openDollar + "$$\n\nAfter math";
    const s2 = r.update(closedDollar);
    assert(s2.committedOffset > openDollar.length, "Closed $$ followed by \\n\\n should commit");
    assert.equal(s2.committedHtml + s2.trailingHtml, tutor.renderMarkdown(closedDollar));
  }

  // Unclosed \[ bracket math
  {
    const r = tutor.createIncrementalRenderer();
    const openBracket = "\\[\nx = 1\n\ny = 2\n";
    const s1 = r.update(openBracket);
    assert.equal(s1.committedOffset, 0, "Unclosed \\[ with \\n\\n must not commit");
    const closedBracket = openBracket + "\\]\n\nAfter bracket math";
    const s2 = r.update(closedBracket);
    assert(s2.committedOffset > openBracket.length, "Closed \\[ followed by \\n\\n should commit");
    assert.equal(s2.committedHtml + s2.trailingHtml, tutor.renderMarkdown(closedBracket));
  }
}

// 4. Regression: reset() and shortened-text safety
{
  const tutor = loadAiTutor({ withKatex: false });
  const r = tutor.createIncrementalRenderer();
  const s1 = r.update("First paragraph\n\nSecond paragraph");
  assert(s1.committedOffset > 0);
  r.reset();
  assert.equal(r.committedOffset, 0);
  const s2 = r.update("Short");
  assert.equal(s2.committedOffset, 0);
  assert.equal(s2.trailingHtml, tutor.renderMarkdown("Short"));

  // Shortened text without explicit reset
  r.update("Longer first block\n\nTrailing");
  assert(r.committedOffset > 0);
  const s3 = r.update("Tiny");
  assert.equal(s3.committedOffset, 0);
  assert.equal(s3.trailingHtml, tutor.renderMarkdown("Tiny"));
}

// 5. Regression: KATEX_CACHE remains bounded at MAX_KATEX_CACHE = 500
{
  let renderCalls = 0;
  const mockKatex = {
    renderToString(tex) {
      renderCalls++;
      return `<span class="katex-mock">${tex}</span>`;
    },
  };
  const tutor = loadAiTutor({ customKatex: mockKatex });

  // Fill 500 distinct formulas
  for (let i = 0; i < 500; i++) {
    tutor.renderMarkdown(`$x_{${i}}$`);
  }
  assert.equal(renderCalls, 500);

  // Cache hit for first formula (still within 500 capacity)
  tutor.renderMarkdown("$x_{0}$");
  assert.equal(renderCalls, 500, "Formula 0 should still be cached at size 500");

  // Insert 501st formula -> evicts oldest entry (x_0)
  tutor.renderMarkdown("$x_{500}$");
  assert.equal(renderCalls, 501);

  // Re-rendering x_0 must now miss cache
  tutor.renderMarkdown("$x_{0}$");
  assert.equal(renderCalls, 502, "Formula 0 should have been evicted when cache exceeded 500");

  // Recent entry x_500 must still hit cache
  tutor.renderMarkdown("$x_{500}$");
  assert.equal(renderCalls, 502, "Formula 500 should remain cached");
}

console.log(
  "OK: incremental streaming equivalence (fallback + KaTeX + CRLF), partial tables/headings, unclosed fences/math, reset safety, and bounded KATEX_CACHE (500)"
);
