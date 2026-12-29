/* Unified Print & PDF Studio Sheet Builder (zero-dependency, offline file:// safe) */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.PrintSheet = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function (root) {
  "use strict";

  const ALLOWED_TAGS = new Set([
    "B", "STRONG", "I", "EM", "U", "SUB", "SUP", "BR", "P", "SPAN", "DIV",
    "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "UL", "OL", "LI",
  ]);
  const ALLOWED_SPAN_CLASSES = new Set(["math", "frac", "num", "den"]);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSafeImageSrc(src) {
    const raw = String(src || "").trim();
    if (!raw) return false;
    if (/^(?:javascript|vbscript|data):/i.test(raw)) return false;
    return /^[a-zA-Z0-9_./-]+$/.test(raw) || /^https?:\/\//i.test(raw);
  }

  function sanitizeNodeList(nodes) {
    let out = "";
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node) continue;
      if (node.nodeType === 3) {
        out += escapeHtml(node.textContent || "");
        continue;
      }
      if (node.nodeType !== 1) continue;
      const tag = String(node.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "IFRAME" || tag === "OBJECT" || tag === "EMBED") {
        continue;
      }
      const children = Array.from(node.childNodes || []);
      const inner = sanitizeNodeList(children);
      if (!ALLOWED_TAGS.has(tag)) {
        out += inner;
        continue;
      }
      const low = tag.toLowerCase();
      if (low === "br") {
        out += "<br>";
        continue;
      }
      let attr = "";
      if (low === "span") {
        const rawCls = typeof node.getAttribute === "function" ? (node.getAttribute("class") || "") : (node.attrs?.class || "");
        const cls = String(rawCls).split(/\s+/).filter(c => ALLOWED_SPAN_CLASSES.has(c));
        if (cls.length) attr = ` class="${cls.join(" ")}"`;
      } else if (low === "td" || low === "th") {
        const rawCs = typeof node.getAttribute === "function" ? node.getAttribute("colspan") : node.attrs?.colspan;
        const rawRs = typeof node.getAttribute === "function" ? node.getAttribute("rowspan") : node.attrs?.rowspan;
        const cs = parseInt(rawCs, 10);
        const rs = parseInt(rawRs, 10);
        if (cs > 1 && cs <= 12) attr += ` colspan="${cs}"`;
        if (rs > 1 && rs <= 12) attr += ` rowspan="${rs}"`;
      }
      if (low === "table") {
        out += `<div class="ps-table-wrap"><table class="ps-table">${inner}</table></div>`;
      } else {
        out += `<${low}${attr}>${inner}</${low}>`;
      }
    }
    return out;
  }

  const PARSED_TAG_NAMES = new Set([
    "a", "b", "br", "code", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
    "hr", "i", "iframe", "img", "li", "link", "meta", "object", "ol", "p",
    "pre", "script", "span", "strong", "style", "sub", "sup", "svg",
    "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul", "embed",
  ]);

  function protectScientificAngleBrackets(input) {
    const str = String(input || "");
    if (!str.includes("<")) return str;
    let out = "";
    let i = 0;
    const len = str.length;
    while (i < len) {
      if (str[i] === "<") {
        let j = i + 1;
        const isClosing = j < len && str[j] === "/";
        if (isClosing) j++;
        const nameStart = j;
        while (j < len && /[a-zA-Z0-9]/.test(str[j])) j++;
        const name = str.slice(nameStart, j).toLowerCase();
        const nextCh = j < len ? str[j] : "";
        const validDelim = nextCh === ">" || nextCh === "/" || /\s/.test(nextCh);
        if (name && PARSED_TAG_NAMES.has(name) && validDelim) {
          const closeIdx = str.indexOf(">", j);
          if (closeIdx !== -1) {
            out += str.slice(i, closeIdx + 1);
            i = closeIdx + 1;
            continue;
          }
        }
        out += "&lt;";
        i++;
      } else {
        out += str[i];
        i++;
      }
    }
    return out;
  }

  function decodeBasicEntities(s) {
    return String(s || "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function parseHtmlNodesFallback(html) {
    const str = String(html || "");
    const rootNode = { nodeType: 1, tagName: "ROOT", attrs: {}, childNodes: [] };
    const stack = [rootNode];
    const voidSet = new Set(["br", "hr", "img", "meta", "link", "embed"]);
    let pos = 0;
    const len = str.length;
    while (pos < len) {
      const lt = str.indexOf("<", pos);
      if (lt === -1) {
        if (pos < len) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: decodeBasicEntities(str.slice(pos)) });
        break;
      }
      if (lt > pos) {
        stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: decodeBasicEntities(str.slice(pos, lt)) });
      }
      const gt = str.indexOf(">", lt + 1);
      if (gt === -1) {
        stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: decodeBasicEntities(str.slice(lt)) });
        break;
      }
      const rawTag = str.slice(lt + 1, gt).trim();
      pos = gt + 1;
      if (!rawTag) continue;
      if (rawTag[0] === "/") {
        const closeName = rawTag.slice(1).trim().toUpperCase();
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].tagName === closeName) {
            stack.length = k;
            break;
          }
        }
        continue;
      }
      const selfClose = rawTag.endsWith("/");
      const body = selfClose ? rawTag.slice(0, -1).trim() : rawTag;
      const spaceIdx = body.search(/\s/);
      const tagName = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toUpperCase();
      const attrStr = spaceIdx === -1 ? "" : body.slice(spaceIdx + 1);
      const attrs = {};
      const attrRe = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
      let m;
      while ((m = attrRe.exec(attrStr)) !== null) {
        attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
      }
      const el = { nodeType: 1, tagName, attrs, childNodes: [] };
      stack[stack.length - 1].childNodes.push(el);
      if (!selfClose && !voidSet.has(tagName.toLowerCase())) {
        stack.push(el);
      }
    }
    return rootNode.childNodes;
  }

  function sanitizePrintHtml(input, customSanitizer) {
    const raw = String(input ?? "");
    if (!raw) return "";
    if (typeof customSanitizer === "function") {
      return String(customSanitizer(raw) || "");
    }
    if (!raw.includes("<")) {
      return escapeHtml(raw).replace(/\n/g, "<br>");
    }
    const protectedRaw = protectScientificAngleBrackets(raw);

    if (typeof document !== "undefined" && typeof document.createElement === "function") {
      const tpl = document.createElement("template");
      tpl.innerHTML = protectedRaw;
      return sanitizeNodeList(Array.from(tpl.content.childNodes));
    }

    return sanitizeNodeList(parseHtmlNodesFallback(protectedRaw));
  }

  function getGroupKey(q) {
    if (!q || q.subType !== "B1") return "";
    if (typeof q.groupId === "string" && q.groupId.trim()) return q.groupId.trim();
    if (typeof q.groupPrompt === "string" && q.groupPrompt.trim()) {
      return `ch${q.chapter || 0}::${q.groupPrompt.trim()}`;
    }
    return "";
  }

  function groupPrintQuestions(questions) {
    const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
    const blocks = [];
    let seq = 1;
    let i = 0;
    while (i < list.length) {
      const q = list[i];
      const key = getGroupKey(q);
      if (key) {
        const items = [];
        let j = i;
        while (j < list.length && getGroupKey(list[j]) === key) {
          items.push({ q: list[j], index: seq++ });
          j++;
        }
        if (items.length >= 2) {
          blocks.push({
            kind: "b1-group",
            groupKey: key,
            groupPrompt: q.groupPrompt || "",
            options: q.options || {},
            optionsEn: q.optionsEn || null,
            items,
          });
          i = j;
          continue;
        }
        // Single B1 item falls through as standalone question
        blocks.push({ kind: "single", q, index: items[0].index });
        i = j;
        continue;
      }
      blocks.push({ kind: "single", q, index: seq++ });
      i++;
    }
    return blocks;
  }

  function formatRichText(zh, en, opts) {
    const sanitizer = opts?.sanitizeHtml;
    const zhHtml = sanitizePrintHtml(zh, sanitizer);
    if (!opts?.includeBilingual || !en || !String(en).trim()) {
      return zhHtml;
    }
    const enHtml = sanitizePrintHtml(en, sanitizer);
    if (!zhHtml) return `<span class="ps-en">${enHtml}</span>`;
    return `${zhHtml}<div class="ps-en">${enHtml}</div>`;
  }

  function formatOptionInline(zh, en, opts) {
    const sanitizer = opts?.sanitizeHtml;
    const zhHtml = sanitizePrintHtml(zh, sanitizer);
    if (!opts?.includeBilingual || !en || !String(en).trim()) {
      return zhHtml;
    }
    const enHtml = sanitizePrintHtml(en, sanitizer);
    if (!zhHtml) return `<span class="ps-opt-en">${enHtml}</span>`;
    return `${zhHtml} <span class="ps-opt-en">${enHtml}</span>`;
  }

  function renderFiguresHtml(q, opts) {
    if (!Array.isArray(q?.images) || !q.images.length) return "";
    const captions = opts?.imageCaptions || {};
    const figures = [];
    for (let i = 0; i < q.images.length; i++) {
      const src = q.images[i];
      if (!isSafeImageSrc(src)) continue;
      const capEntry = Object.entries(captions).find(([key]) => src.includes(key));
      const rawCap = capEntry ? capEntry[1] : "题目配图";
      const cleanCap = String(rawCap).replace(/[（(]点击放大[）)]/g, "").trim() || "题目配图";
      figures.push(
        `<figure class="ps-figure"><img src="${escapeHtml(src)}" alt="${escapeHtml(cleanCap)}" /><figcaption>${escapeHtml(cleanCap)}</figcaption></figure>`
      );
    }
    if (!figures.length) return "";
    return `<div class="ps-figures">${figures.join("")}</div>`;
  }

  function getQuestionTypeBadge(q, opts) {
    if (typeof opts?.getQuestionTypeLabel === "function") {
      return String(opts.getQuestionTypeLabel(q) || "");
    }
    if (!q) return "";
    if (q.subType === "X") return "多选题";
    if (q.type === "mcq") return q.subType ? `${q.subType} 型题` : "选择题";
    return q.subType || "主观题";
  }

  function getChapterLabel(q, opts) {
    if (!q || !q.chapter) return "";
    const map = opts?.chapterMap;
    if (map && typeof map.get === "function") {
      const ch = map.get(q.chapter);
      if (ch && ch.title) return ch.title;
    }
    return `第 ${q.chapter} 章`;
  }

  function isMcqQuestion(q) {
    return Boolean(q && q.type === "mcq" && q.options && typeof q.options === "object" && Object.keys(q.options).length > 0);
  }

  function formatAnswerDisplay(q, opts) {
    if (!q) return "—";
    if (isMcqQuestion(q)) {
      const ans = String(q.answer || "").trim();
      if (!ans) return "暂无参考答案";
      return escapeHtml(ans);
    }
    const rawAns = q.answer || q.answerText || "";
    if (!String(rawAns).trim()) return "暂无参考答案";
    return formatRichText(rawAns, q.answerEn, opts);
  }

  function renderOptionsListHtml(options, optionsEn, opts, highlightAnswer) {
    if (!options || typeof options !== "object") return "";
    const keys = Object.keys(options);
    if (!keys.length) return "";
    const ansSet = new Set(String(highlightAnswer || "").toUpperCase().replace(/[^A-Z]/g, "").split(""));
    const items = keys.map(k => {
      const isCorrect = highlightAnswer && ansSet.has(String(k).toUpperCase());
      const textHtml = formatOptionInline(options[k], optionsEn ? optionsEn[k] : "", opts);
      return `<li class="ps-option${isCorrect ? " is-correct" : ""}"><span class="ps-opt-key">${escapeHtml(k)}.</span><span class="ps-opt-text">${textHtml}</span></li>`;
    }).join("");
    return `<ol class="ps-options">${items}</ol>`;
  }

  function renderAnswerGridHtml(questions) {
    const mcqIndices = [];
    for (let i = 0; i < questions.length; i++) {
      if (isMcqQuestion(questions[i])) {
        mcqIndices.push({ seq: i + 1, isMulti: questions[i].subType === "X" });
      }
    }
    if (!mcqIndices.length) return "";
    const cells = mcqIndices.map(item => (
      `<div class="ps-grid-cell"><span class="ps-grid-num">${item.seq}${item.isMulti ? "*" : ""}</span><span class="ps-grid-box"></span></div>`
    )).join("");
    return `
      <section class="ps-answer-grid" aria-label="客观题答题卡">
        <div class="ps-section-label">客观题答题卡（带 * 为多选题）</div>
        <div class="ps-grid-cells">${cells}</div>
      </section>
    `;
  }

  function renderExamAnswerKeyHtml(questions, getRec, opts) {
    if (!questions.length) return "";
    const mcqKeys = [];
    const details = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const seq = i + 1;
      if (isMcqQuestion(q)) {
        mcqKeys.push(`<span class="ps-key-chip"><strong>${seq}.</strong> ${escapeHtml(q.answer || "—")}</span>`);
      }
      const ansHtml = formatAnswerDisplay(q, opts);
      const expHtml = q.explanation && String(q.explanation).trim()
        ? formatRichText(q.explanation, q.explanationEn, opts)
        : "";
      const rec = typeof getRec === "function" ? getRec(q.id) : null;
      const noteText = opts?.includeNotes && rec && typeof rec.note === "string" && rec.note.trim()
        ? sanitizePrintHtml(rec.note.trim(), opts?.sanitizeHtml)
        : "";

      details.push(`
        <div class="ps-key-item">
          <div class="ps-key-head">
            <span class="ps-key-num">${seq}.</span>
            <span class="ps-key-type">${escapeHtml(getQuestionTypeBadge(q, opts))}</span>
            <span class="ps-key-ans">参考答案：<strong>${ansHtml}</strong></span>
          </div>
          ${expHtml ? `<div class="ps-key-exp"><span class="ps-inline-tag">解析</span>${expHtml}</div>` : ""}
          ${noteText ? `<div class="ps-key-note"><span class="ps-inline-tag is-note">笔记</span>${noteText}</div>` : ""}
        </div>
      `);
    }

    return `
      <section class="ps-answer-key ps-page-break">
        <div class="ps-key-banner">
          <h2>参考答案与考点解析</h2>
          <span>${escapeHtml(opts?.courseTitle || "医学题库")} · 共 ${questions.length} 题</span>
        </div>
        ${mcqKeys.length ? `<div class="ps-key-quick-grid">${mcqKeys.join("")}</div>` : ""}
        <div class="ps-key-details${opts?.twoColumn ? " ps-two-col" : ""}">
          ${details.join("")}
        </div>
      </section>
    `;
  }

  function buildExamPaperHtml(questions, opts = {}) {
    const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
    const courseTitle = opts.courseTitle || "医学题库";
    const scopeLabel = opts.scopeLabel || "模拟试卷";
    const stamp = opts.stamp || new Date().toISOString().slice(0, 10);
    const showStudentMeta = opts.showStudentMeta !== false;
    const includeAnswerGrid = opts.includeAnswerGrid !== false;
    const includeAnswerKey = opts.includeAnswerKey !== false;
    const twoColumn = Boolean(opts.twoColumn);
    const getRec = typeof opts.getRec === "function" ? opts.getRec : null;

    if (!list.length) {
      return `<div class="ps-doc ps-exam-paper"><p class="ps-empty">当前范围内暂无可打印题目。</p></div>`;
    }

    const blocks = groupPrintQuestions(list);
    const bodyHtml = blocks.map(block => {
      if (block.kind === "b1-group") {
        const firstIdx = block.items[0].index;
        const lastIdx = block.items[block.items.length - 1].index;
        const promptText = `第 ${firstIdx}–${lastIdx} 题共用备选答案`;
        const sharedOptsHtml = renderOptionsListHtml(block.options, block.optionsEn, opts, "");
        const stemsHtml = block.items.map(({ q, index }) => `
          <div class="ps-b1-subitem">
            <div class="ps-q-stem"><span class="ps-q-num">${index}.</span><div class="ps-q-stem-body">${formatRichText(q.stem, q.stemEn, opts)}</div></div>
            ${renderFiguresHtml(q, opts)}
          </div>
        `).join("");
        return `
          <section class="ps-b1-group">
            <div class="ps-b1-header">${escapeHtml(promptText)}（B1 共用备选答案）</div>
            ${sharedOptsHtml}
            <div class="ps-b1-subitems">${stemsHtml}</div>
          </section>
        `;
      }

      const q = block.q;
      const idx = block.index;
      const isMcq = isMcqQuestion(q);
      const multiTag = q.subType === "X" ? `<span class="ps-badge">多选</span>` : "";
      const subjTag = !isMcq ? `<span class="ps-badge">${escapeHtml(getQuestionTypeBadge(q, opts))}</span>` : "";
      const optionsHtml = isMcq
        ? renderOptionsListHtml(q.options, q.optionsEn, opts, "")
        : `<div class="ps-answer-lines" aria-hidden="true"><div class="ps-answer-line"></div><div class="ps-answer-line"></div><div class="ps-answer-line"></div></div>`;

      return `
        <article class="ps-question">
          <div class="ps-q-stem">
            <span class="ps-q-num">${idx}.</span>
            <div class="ps-q-stem-body">${multiTag}${subjTag}${formatRichText(q.stem, q.stemEn, opts)}</div>
          </div>
          ${renderFiguresHtml(q, opts)}
          ${optionsHtml}
        </article>
      `;
    }).join("");

    return `
      <div class="ps-doc ps-exam-paper">
        <header class="ps-header">
          <div class="ps-header-top">
            <h1 class="ps-title">${escapeHtml(courseTitle)} · 模拟试卷</h1>
            <span class="ps-paper-tag">A4</span>
          </div>
          <div class="ps-meta-row">
            <span>范围：${escapeHtml(scopeLabel)}</span>
            <span>题量：共 ${list.length} 题</span>
            <span>日期：${escapeHtml(stamp)}</span>
          </div>
          ${showStudentMeta ? `
            <div class="ps-student-line">
              <span>姓名：______________</span>
              <span>学号：______________</span>
              <span>用时：______ 分钟</span>
              <span>得分：______ / ______</span>
            </div>
          ` : ""}
        </header>
        ${includeAnswerGrid ? renderAnswerGridHtml(list) : ""}
        <main class="ps-questions${twoColumn ? " ps-two-col" : ""}">
          ${bodyHtml}
        </main>
        ${includeAnswerKey ? renderExamAnswerKeyHtml(list, getRec, opts) : ""}
      </div>
    `;
  }

  function buildStudyHandoutHtml(questions, getRec, opts = {}) {
    const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
    const courseTitle = opts.courseTitle || "医学题库";
    const scopeLabel = opts.scopeLabel || "学习讲义";
    const stamp = opts.stamp || new Date().toISOString().slice(0, 10);
    const includeInlineAnswers = opts.includeInlineAnswers !== false;
    const includeExplanations = opts.includeExplanations !== false;
    const includeNotes = opts.includeNotes !== false;
    const twoColumn = Boolean(opts.twoColumn);

    if (!list.length) {
      return `<div class="ps-doc ps-study-handout"><p class="ps-empty">当前范围内暂无可打印题目。</p></div>`;
    }

    const renderInlineMeta = (q) => {
      const parts = [];
      if (includeInlineAnswers) {
        parts.push(`<div class="ps-inline-ans"><span class="ps-inline-tag">答案</span><strong>${formatAnswerDisplay(q, opts)}</strong></div>`);
      }
      if (includeExplanations && q.explanation && String(q.explanation).trim()) {
        parts.push(`<div class="ps-inline-exp"><span class="ps-inline-tag">解析</span>${formatRichText(q.explanation, q.explanationEn, opts)}</div>`);
      }
      const rec = typeof getRec === "function" ? getRec(q.id) : null;
      if (includeNotes && rec && typeof rec.note === "string" && rec.note.trim()) {
        parts.push(`<div class="ps-inline-note"><span class="ps-inline-tag is-note">笔记</span>${sanitizePrintHtml(rec.note.trim(), opts.sanitizeHtml)}</div>`);
      }
      return parts.length ? `<div class="ps-inline-box">${parts.join("")}</div>` : "";
    };

    const blocks = groupPrintQuestions(list);
    const bodyHtml = blocks.map(block => {
      if (block.kind === "b1-group") {
        const firstIdx = block.items[0].index;
        const lastIdx = block.items[block.items.length - 1].index;
        const sharedOptsHtml = renderOptionsListHtml(block.options, block.optionsEn, opts, "");
        const stemsHtml = block.items.map(({ q, index }) => `
          <div class="ps-b1-subitem">
            <div class="ps-q-stem"><span class="ps-q-num">${index}.</span><div class="ps-q-stem-body">${formatRichText(q.stem, q.stemEn, opts)}</div></div>
            ${renderFiguresHtml(q, opts)}
            ${renderInlineMeta(q)}
          </div>
        `).join("");
        return `
          <section class="ps-b1-group">
            <div class="ps-b1-header">第 ${firstIdx}–${lastIdx} 题共用备选答案（B1）</div>
            ${sharedOptsHtml}
            <div class="ps-b1-subitems">${stemsHtml}</div>
          </section>
        `;
      }

      const q = block.q;
      const idx = block.index;
      const isMcq = isMcqQuestion(q);
      const chLabel = getChapterLabel(q, opts);
      const typeLabel = getQuestionTypeBadge(q, opts);
      const optionsHtml = isMcq
        ? renderOptionsListHtml(q.options, q.optionsEn, opts, includeInlineAnswers ? q.answer : "")
        : "";

      return `
        <article class="ps-question ps-handout-item">
          <div class="ps-q-meta-line">
            <span class="ps-badge">${escapeHtml(typeLabel)}</span>
            ${chLabel ? `<span class="ps-meta-ch">${escapeHtml(chLabel)}</span>` : ""}
          </div>
          <div class="ps-q-stem">
            <span class="ps-q-num">${idx}.</span>
            <div class="ps-q-stem-body">${formatRichText(q.stem, q.stemEn, opts)}</div>
          </div>
          ${renderFiguresHtml(q, opts)}
          ${optionsHtml}
          ${renderInlineMeta(q)}
        </article>
      `;
    }).join("");

    return `
      <div class="ps-doc ps-study-handout">
        <header class="ps-header ps-header-compact">
          <div class="ps-header-top">
            <h1 class="ps-title">${escapeHtml(courseTitle)} · 精简学习讲义</h1>
            <span class="ps-paper-tag">A4${twoColumn ? " · 双栏" : ""}</span>
          </div>
          <div class="ps-meta-row">
            <span>范围：${escapeHtml(scopeLabel)}</span>
            <span>题量：共 ${list.length} 题</span>
            <span>日期：${escapeHtml(stamp)}</span>
          </div>
        </header>
        <main class="ps-questions${twoColumn ? " ps-two-col" : ""}">
          ${bodyHtml}
        </main>
      </div>
    `;
  }

  function formatElapsed(sec) {
    const total = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function buildExamResultHtml(summary, missedQuestions, opts = {}) {
    const s = summary || {};
    const courseTitle = opts.courseTitle || "医学题库";
    const scopeLabel = (typeof s.scopeLabel === "string" && s.scopeLabel.trim()) ? s.scopeLabel.trim() : "模拟试卷";
    const stamp = opts.stamp || (s.date ? new Date(s.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));
    const isReplay = Boolean(opts.isReplay);
    const scoreText = s.score === null || s.score === undefined ? "待自评" : `${s.score} 分`;
    const correctVal = Number(s.correct) || 0;
    const wrongVal = Number(s.wrong) || 0;
    const blankVal = Number(s.blank) || 0;
    const fuzzyVal = Number(s.fuzzy) || 0;
    const pendingVal = Number(s.pendingSelfGrade) || 0;
    const totalVal = Number(s.total) || (correctVal + wrongVal + fuzzyVal + blankVal + pendingVal);
    const chStats = s.chapterStats && typeof s.chapterStats === "object" ? s.chapterStats : {};
    const chEntries = Object.entries(chStats).sort((a, b) => Number(a[0]) - Number(b[0]));

    const chapterRows = chEntries.map(([chKey, cs]) => {
      const chLabel = getChapterLabel({ chapter: Number(chKey) }, opts) || `第 ${chKey} 章`;
      const total = Number(cs.total) || 0;
      const correctNum = Number(cs.correct) || 0;
      const wrongOrBlank = (Number(cs.wrong) || 0) + (Number(cs.blank) || 0) + (Number(cs.fuzzy) || 0);
      const pendingNum = Number(cs.pending) || 0;
      const graded = total - pendingNum;
      const accNum = graded > 0 ? Math.round((correctNum / graded) * 100) : null;
      return `
        <tr>
          <td>${escapeHtml(chLabel)}</td>
          <td>${total}</td>
          <td>${correctNum}</td>
          <td>${wrongOrBlank}</td>
          <td>${accNum === null ? "—" : `${accNum}%`}</td>
        </tr>
      `;
    }).join("");

    const missed = Array.isArray(missedQuestions) ? missedQuestions.filter(Boolean) : [];
    const examAnswers = opts.examAnswers && typeof opts.examAnswers === "object" ? opts.examAnswers : {};
    const getRec = typeof opts.getRec === "function" ? opts.getRec : null;

    const missedHtml = missed.length
      ? missed.map((q, i) => {
          const userAns = examAnswers[q.id];
          const userAnsHtml = userAns ? `你的作答：<strong>${escapeHtml(String(userAns))}</strong> · ` : "";
          const expHtml = q.explanation && String(q.explanation).trim()
            ? `<div class="ps-inline-exp"><span class="ps-inline-tag">解析</span>${formatRichText(q.explanation, q.explanationEn, opts)}</div>`
            : "";
          const rec = getRec ? getRec(q.id) : null;
          const noteHtml = rec && typeof rec.note === "string" && rec.note.trim()
            ? `<div class="ps-inline-note"><span class="ps-inline-tag is-note">笔记</span>${sanitizePrintHtml(rec.note.trim(), opts.sanitizeHtml)}</div>`
            : "";
          return `
            <article class="ps-question ps-missed-item">
              <div class="ps-q-meta-line">
                <span class="ps-badge">${escapeHtml(getQuestionTypeBadge(q, opts))}</span>
                <span class="ps-meta-ch">${escapeHtml(getChapterLabel(q, opts))}</span>
              </div>
              <div class="ps-q-stem">
                <span class="ps-q-num">${i + 1}.</span>
                <div class="ps-q-stem-body">${formatRichText(q.stem, q.stemEn, opts)}</div>
              </div>
              ${renderFiguresHtml(q, opts)}
              ${isMcqQuestion(q) ? renderOptionsListHtml(q.options, q.optionsEn, opts, q.answer) : ""}
              <div class="ps-inline-box">
                <div class="ps-inline-ans">${userAnsHtml}<span class="ps-inline-tag">参考答案</span><strong>${formatAnswerDisplay(q, opts)}</strong></div>
                ${expHtml}
                ${noteHtml}
              </div>
            </article>
          `;
        }).join("")
      : `<p class="ps-empty">本次模拟无错题记录，表现优秀！</p>`;

    return `
      <div class="ps-doc ps-exam-result">
        <header class="ps-header">
          <div class="ps-header-top">
            <h1 class="ps-title">${escapeHtml(courseTitle)} · ${isReplay ? "历史模拟成绩单" : "模拟自测成绩单"}</h1>
            <span class="ps-paper-tag">A4</span>
          </div>
          <div class="ps-meta-row">
            <span>范围：${escapeHtml(scopeLabel)}</span>
            <span>总题数：${totalVal} 题</span>
            <span>用时：${formatElapsed(s.elapsedSec)}</span>
            <span>日期：${escapeHtml(stamp)}</span>
          </div>
        </header>

        <section class="ps-score-card">
          <div class="ps-score-metric is-primary"><strong>${escapeHtml(scoreText)}</strong><span>综合得分</span></div>
          <div class="ps-score-metric"><strong>${correctVal}</strong><span>答对 / 掌握</span></div>
          <div class="ps-score-metric"><strong>${wrongVal}</strong><span>答错 / 未掌握</span></div>
          ${fuzzyVal > 0 ? `<div class="ps-score-metric"><strong>${fuzzyVal}</strong><span>模糊</span></div>` : ""}
          <div class="ps-score-metric"><strong>${blankVal}</strong><span>未作答</span></div>
          ${pendingVal > 0 ? `<div class="ps-score-metric"><strong>${pendingVal}</strong><span>待自评</span></div>` : ""}
        </section>

        ${chapterRows ? `
          <section class="ps-result-section">
            <h2 class="ps-section-heading">分章节正确率统计</h2>
            <div class="ps-table-wrap">
              <table class="ps-table">
                <thead>
                  <tr><th>章节</th><th>题数</th><th>答对</th><th>错/未答</th><th>正确率</th></tr>
                </thead>
                <tbody>${chapterRows}</tbody>
              </table>
            </div>
          </section>
        ` : ""}

        <section class="ps-result-section${missed.length > 0 ? " ps-page-break" : ""}">
          <h2 class="ps-section-heading">错题复盘与考点解析（共 ${missed.length} 题）</h2>
          ${missedHtml}
        </section>
      </div>
    `;
  }

  function buildMiniPreviewHtml(questions, getRec, opts = {}) {
    const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
    const courseTitle = opts.courseTitle || "医学题库";
    const isExam = opts.preset !== "study-sheet";
    const presetLabel = isExam ? "模拟试卷" : "精简讲义";
    const total = list.length;

    if (!total) {
      return `<div class="export-preview-empty">当前范围内暂无可打印题目。可切换上方导出范围或调整筛选条件。</div>`;
    }

    const q = list[0];
    const stemHtml = formatRichText(q.stem, q.stemEn, opts);
    const isMcq = isMcqQuestion(q);
    const optsHtml = isMcq
      ? renderOptionsListHtml(q.options, q.optionsEn, opts, !isExam && opts.includeInlineAnswers !== false ? q.answer : "")
      : "";
    const rec = typeof getRec === "function" ? getRec(q.id) : null;
    const notePreview = !isExam && opts.includeNotes !== false && rec && typeof rec.note === "string" && rec.note.trim()
      ? `<div class="print-mini-note"><strong>笔记：</strong>${sanitizePrintHtml(rec.note.trim(), opts.sanitizeHtml)}</div>`
      : "";
    const answerPreview = !isExam
      ? `<div class="print-mini-ans"><strong>答案：</strong>${formatAnswerDisplay(q, opts)}</div>${notePreview}`
      : "";
    const dividerHtml = isExam && opts.includeAnswerKey !== false
      ? `<div class="print-mini-divider"><span>第 2 页 · 参考答案与解析</span></div>`
      : "";
    const gridHintHtml = isExam && opts.includeAnswerGrid !== false
      ? `<div class="print-mini-grid-pill">含客观题答题卡网格${opts.twoColumn ? " · 双栏排版" : ""}</div>`
      : (opts.twoColumn ? `<div class="print-mini-grid-pill">双栏紧凑排版</div>` : "");

    return `
      <div class="print-mini-paper${opts.twoColumn ? " is-two-col" : ""}">
        <div class="print-mini-header">
          <span class="print-mini-title">${escapeHtml(courseTitle)} · ${escapeHtml(presetLabel)}（${total} 题）</span>
          <span class="print-mini-size">A4</span>
        </div>
        ${gridHintHtml}
        <div class="print-mini-question">
          <div class="print-mini-stem"><span class="print-mini-num">1.</span><div class="print-mini-stem-body">${stemHtml}</div></div>
          ${optsHtml}
          ${answerPreview}
        </div>
        ${dividerHtml}
      </div>
    `;
  }

  return {
    escapeHtml,
    sanitizePrintHtml,
    groupPrintQuestions,
    buildExamPaperHtml,
    buildStudyHandoutHtml,
    buildExamResultHtml,
    buildMiniPreviewHtml,
  };
});
