(function () {
  "use strict";

  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const MODEL_PREF_STORAGE_NAME = "medical_quiz_ai_model_v1";
  const MAX_ATTACHMENTS = 2;
  const MAX_IMAGE_DIM = 1400;

  // Derive self-hosted KaTeX base path from this script tag (works on root, subdirs, and file://)
  const KATEX_BASE = (() => {
    try {
      const s = document.currentScript && document.currentScript.src;
      if (s) return new URL("vendor/katex/", s).href;
    } catch {}
    return "vendor/katex/";
  })();

  let katexLoadPromise = null;
  const katexReadyListeners = new Set();

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error("Failed to load " + src));
      document.head.appendChild(el);
    });
  }

  function ensureKatexLoaded() {
    if (typeof globalThis !== "undefined" && globalThis.katex && typeof globalThis.katex.renderToString === "function") {
      return Promise.resolve(true);
    }
    if (katexLoadPromise) return katexLoadPromise;
    katexLoadPromise = new Promise(resolve => {
      try {
        if (!document.querySelector('link[data-katex-css="1"]')) {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = KATEX_BASE + "katex.min.css?v=2";
          link.setAttribute("data-katex-css", "1");
          document.head.appendChild(link);
        }
        loadScriptOnce(KATEX_BASE + "katex.min.js?v=2")
          .then(() => loadScriptOnce(KATEX_BASE + "contrib/mhchem.min.js?v=2").catch(() => {}))
          .then(() => {
            if (typeof KATEX_CACHE !== "undefined") KATEX_CACHE.clear();
            katexReadyListeners.forEach(fn => {
              try { fn(); } catch {}
            });
            resolve(true);
          })
          .catch(() => {
            katexLoadPromise = null;
            resolve(false);
          });
      } catch {
        katexLoadPromise = null;
        resolve(false);
      }
    });
    return katexLoadPromise;
  }

  function onKatexReady(fn) {
    if (typeof fn === "function") katexReadyListeners.add(fn);
    return () => katexReadyListeners.delete(fn);
  }

  const MODELS = [
    { id: "gemini-helium", label: "Gemini Helium（推荐）" },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
    { id: "gemini-3.5-flash-lite", label: "Flash-Lite（最快）" },
    { id: "gemini-4-neon", label: "Gemini 4 Neon（深度）" },
  ];

  const MODEL_LABEL_MAP = new Map(MODELS.map(m => [m.id, m.label]));

  function resolveModelId(modelId) {
    for (const m of MODELS) {
      if (m.id === modelId) return m.id;
    }
    return "";
  }

  function getModelLabel(modelId) {
    const id = String(modelId || "").trim();
    if (!id) return "";
    return MODEL_LABEL_MAP.get(id) || id;
  }

  function cloneAttachments(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(a => a && typeof a.mimeType === "string" && typeof a.data === "string")
      .slice(0, MAX_ATTACHMENTS)
      .map(a => ({
        mimeType: a.mimeType,
        data: a.data,
        previewUrl: a.previewUrl || `data:${a.mimeType};base64,${a.data}`,
        name: a.name || "图片",
      }));
  }

  const escapeHtml = window.QuizUtils.escapeHtml;

  // Convert rich quiz HTML (tables, fractions, sub/sup) into clean readable text/Markdown for Gemini
  function htmlToReadableText(html) {
    if (!html) return "";
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html);

    function walk(node) {
      if (node.nodeType === 3) return node.nodeValue || "";
      if (node.nodeType === 11) return Array.from(node.childNodes).map(walk).join("");
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toLowerCase();
      if (tag === "br") return "\n";
      if (tag === "span" && node.classList.contains("frac")) {
        const num = node.querySelector(".num");
        const den = node.querySelector(".den");
        if (num && den) {
          return `(${walk(num).trim()}) / (${walk(den).trim()})`;
        }
      }
      if (tag === "sub") return `_${Array.from(node.childNodes).map(walk).join("")}`;
      if (tag === "sup") return `^${Array.from(node.childNodes).map(walk).join("")}`;
      if (tag === "table") {
        const rows = Array.from(node.querySelectorAll("tr")).map(tr =>
          Array.from(tr.querySelectorAll("th, td")).map(cell =>
            walk(cell).replace(/\s*\n\s*/g, " ").trim()
          )
        ).filter(r => r.length > 0);
        if (!rows.length) return "";
        const maxCols = Math.max(...rows.map(r => r.length));
        const pad = r => Array.from({ length: maxCols }, (_, i) => r[i] || "");
        const lines = [];
        lines.push("| " + pad(rows[0]).join(" | ") + " |");
        lines.push("| " + Array(maxCols).fill("---").join(" | ") + " |");
        rows.slice(1).forEach(r => lines.push("| " + pad(r).join(" | ") + " |"));
        return "\n" + lines.join("\n") + "\n";
      }
      const inner = Array.from(node.childNodes).map(walk).join("");
      if (tag === "p" || tag === "div" || tag === "li") {
        return tag === "li" ? `- ${inner.trim()}\n` : `${inner}\n`;
      }
      return inner;
    }

    return walk(tpl.content)
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  const KATEX_CACHE = new Map();
  const MAX_KATEX_CACHE = 500;

  function renderLatex(tex, displayMode) {
    const clean = String(tex || "").trim();
    if (!clean) return "";
    const cacheKey = (displayMode ? "D:" : "I:") + clean;
    if (KATEX_CACHE.has(cacheKey)) {
      return KATEX_CACHE.get(cacheKey);
    }
    const katexApi = typeof globalThis !== "undefined" ? globalThis.katex : undefined;
    let out = "";
    if (katexApi && typeof katexApi.renderToString === "function") {
      try {
        const rendered = katexApi.renderToString(clean, {
          displayMode: !!displayMode,
          throwOnError: false,
          strict: "ignore",
          trust: false,
        });
        out = displayMode ? `<div class="katex-block">${rendered}</div>` : rendered;
      } catch {}
    }
    if (!out) {
      ensureKatexLoaded();
      out = displayMode
        ? `<div class="math-fallback-block"><code>${escapeHtml(clean)}</code></div>`
        : `<span class="math-fallback"><code>${escapeHtml(clean)}</code></span>`;
    }
    if (KATEX_CACHE.size >= MAX_KATEX_CACHE) {
      const oldestKey = KATEX_CACHE.keys().next().value;
      if (oldestKey !== undefined) KATEX_CACHE.delete(oldestKey);
    }
    KATEX_CACHE.set(cacheKey, out);
    return out;
  }

  function formatInlineEmphasis(escaped) {
    let s = escaped;
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/(^|[^\*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    return s;
  }

  function formatInlineMarkdown(raw) {
    const links = [];
    let s = String(raw || "").replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)\uE000\uE001]+)\)/g,
      (match, label, rawUrl) => {
        let safeHref = "";
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return match;
          }
          safeHref = escapeHtml(parsed.href);
        } catch {
          return match;
        }
        const safeLabel = formatInlineEmphasis(escapeHtml(label));
        const idx = links.push(
          `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`
        ) - 1;
        return `\uE000LINK_${idx}\uE001`;
      }
    );
    s = formatInlineEmphasis(escapeHtml(s));
    if (links.length) {
      s = s.replace(/\uE000LINK_(\d+)\uE001/g, (_m, idx) => links[Number(idx)]);
    }
    return s;
  }

  // Safe Markdown + KaTeX LaTeX renderer:
  // 1) Strips private-use sentinel chars from untrusted input
  // 2) Extracts code blocks, inline code, display/inline LaTeX into tokens
  // 3) Parses block & inline Markdown with HTML-escaping on all plain text
  // 4) Restores protected tokens (KaTeX rendered with trust:false)
  function renderSafeMarkdown(rawText) {
    const codeBlocks = [];
    const inlineCodes = [];
    const displayMaths = [];
    const inlineMaths = [];

    let src = String(rawText || "")
      .replace(/\r\n/g, "\n")
      .replace(/[\uE000\uE001]/g, "");

    // Fenced code blocks
    src = src.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = codeBlocks.push({ lang: String(lang || ""), code: code.replace(/\n$/, "") }) - 1;
      return `\n\uE000CODEBLOCK_${idx}\uE001\n`;
    });

    // Inline code spans
    src = src.replace(/`([^`\n]+)`/g, (_m, code) => {
      const idx = inlineCodes.push(code) - 1;
      return `\uE000INLINECODE_${idx}\uE001`;
    });

    // Display math: $$...$$ and \[...\]
    src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => {
      const idx = displayMaths.push(tex) - 1;
      return `\n\uE000DMATH_${idx}\uE001\n`;
    });
    src = src.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex) => {
      const idx = displayMaths.push(tex) - 1;
      return `\n\uE000DMATH_${idx}\uE001\n`;
    });

    // Escaped literal dollar signs
    src = src.replace(/\\\$/g, "\uE000DOLLAR\uE001");

    // Inline math: \(...\) and unescaped single-line $...$
    src = src.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex) => {
      const idx = inlineMaths.push(tex) - 1;
      return `\uE000IMATH_${idx}\uE001`;
    });
    src = src.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_m, tex) => {
      const idx = inlineMaths.push(tex) - 1;
      return `\uE000IMATH_${idx}\uE001`;
    });

    const TABLE_SEP_RE = /^\|?\s*[:\-]+\s*(\|\s*[:\-]+\s*)+\|?$/;
    const HEADING_RE = /^(#{1,4})\s+\S/;

    function isTableAt(lines, idx) {
      return idx + 1 < lines.length
        && lines[idx].trim().startsWith("|")
        && TABLE_SEP_RE.test(lines[idx + 1].trim());
    }

    function isHeadingAt(line) {
      return HEADING_RE.test(line);
    }

    function parseList(lines, startIdx, ordered) {
      const markerRe = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/;
      const items = [];
      let i = startIdx;
      while (i < lines.length && markerRe.test(lines[i])) {
        const prevI = i;
        const baseIndent = (lines[i].match(/^(\s*)/) || ["", ""])[1].length;
        const text = lines[i].replace(markerRe, "");
        i++;
        const subLines = [];
        while (i < lines.length) {
          const line = lines[i];
          if (!line.trim()) break;
          const ind = (line.match(/^(\s*)/) || ["", ""])[1].length;
          if (ind >= baseIndent + 2 && (/^\s*[-*•]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line))) {
            subLines.push(line.slice(baseIndent + 2));
            i++;
          } else {
            break;
          }
        }
        const subHtml = subLines.length ? parseBlocks(subLines) : "";
        items.push(`<li>${formatInlineMarkdown(text)}${subHtml}</li>`);
        if (i === prevI) i++;
      }
      const tag = ordered ? "ol" : "ul";
      return { html: `<${tag}>${items.join("")}</${tag}>`, nextIdx: i };
    }

    function parseBlocks(lines) {
      const out = [];
      let i = 0;

      while (i < lines.length) {
        const prevI = i;
        const line = lines[i];
        const trimmed = line.trim();

        // Fenced code block token
        const cbMatch = trimmed.match(/^\uE000CODEBLOCK_(\d+)\uE001$/);
        if (cbMatch) {
          const cb = codeBlocks[Number(cbMatch[1])];
          const cls = cb.lang ? ` class="language-${escapeHtml(cb.lang)}"` : "";
          out.push(`<pre class="md-code-block"><code${cls}>${escapeHtml(cb.code)}</code></pre>`);
          i++;
          continue;
        }

        // Display math token
        const dmMatch = trimmed.match(/^\uE000DMATH_(\d+)\uE001$/);
        if (dmMatch) {
          out.push(`\uE000DMATH_${Number(dmMatch[1])}\uE001`);
          i++;
          continue;
        }

        // Horizontal rule
        if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
          out.push('<hr class="md-hr" />');
          i++;
          continue;
        }

        // Blockquote (supports nested Markdown & LaTeX)
        if (/^\s*>\s?/.test(line)) {
          const bqLines = [];
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            bqLines.push(lines[i].replace(/^\s*>\s?/, ""));
            i++;
          }
          out.push(`<blockquote>${parseBlocks(bqLines)}</blockquote>`);
          continue;
        }

        // GFM table
        if (isTableAt(lines, i)) {
          const parseRow = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
          const head = parseRow(line);
          i += 2;
          const bodyRows = [];
          while (i < lines.length && lines[i].trim().startsWith("|")) {
            bodyRows.push(parseRow(lines[i]));
            i++;
          }
          let tbl = '<div class="table-wrap"><table><thead><tr>';
          tbl += head.map(c => `<th>${formatInlineMarkdown(c)}</th>`).join("");
          tbl += "</tr></thead><tbody>";
          bodyRows.forEach(r => {
            tbl += "<tr>" + r.map(c => `<td>${formatInlineMarkdown(c)}</td>`).join("") + "</tr>";
          });
          tbl += "</tbody></table></div>";
          out.push(tbl);
          continue;
        }

        // Headings (must have non-whitespace text so streaming "### " never stalls)
        if (isHeadingAt(line)) {
          const hm = line.match(/^(#{1,4})\s+(.+)$/);
          if (hm) {
            const lvl = Math.min(5, Math.max(3, hm[1].length + 2));
            out.push(`<h${lvl}>${formatInlineMarkdown(hm[2])}</h${lvl}>`);
            i++;
            continue;
          }
        }

        // Unordered list
        if (/^\s*[-*•]\s+/.test(line)) {
          const res = parseList(lines, i, false);
          out.push(res.html);
          i = res.nextIdx;
          continue;
        }

        // Ordered list
        if (/^\s*\d+[.)]\s+/.test(line)) {
          const res = parseList(lines, i, true);
          out.push(res.html);
          i = res.nextIdx;
          continue;
        }

        // Blank line
        if (!trimmed) {
          i++;
          continue;
        }

        // Paragraph (always consumes at least the current line — impossible to stall)
        const pLines = [];
        do {
          pLines.push(formatInlineMarkdown(lines[i]));
          i++;
        } while (
          i < lines.length &&
          lines[i].trim() &&
          !/^\uE000(?:CODEBLOCK|DMATH)_\d+\uE001$/.test(lines[i].trim()) &&
          !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
          !/^\s*>\s?/.test(lines[i]) &&
          !isHeadingAt(lines[i]) &&
          !/^\s*[-*•]\s+/.test(lines[i]) &&
          !/^\s*\d+[.)]\s+/.test(lines[i]) &&
          !isTableAt(lines, i)
        );
        out.push(`<p>${pLines.join("<br>")}</p>`);

        if (i === prevI) {
          out.push(`<p>${formatInlineMarkdown(lines[i])}</p>`);
          i++;
        }
      }

      return out.join("");
    }

    let html = parseBlocks(src.split("\n"));
    html = html.replace(/\uE000DOLLAR\uE001/g, "$");
    html = html.replace(/\uE000DMATH_(\d+)\uE001/g, (_m, idx) => renderLatex(displayMaths[Number(idx)], true));
    html = html.replace(/\uE000IMATH_(\d+)\uE001/g, (_m, idx) => renderLatex(inlineMaths[Number(idx)], false));
    html = html.replace(/\uE000INLINECODE_(\d+)\uE001/g, (_m, idx) => `<code>${escapeHtml(inlineCodes[Number(idx)])}</code>`);
    return html;
  }

  // Scan from startOffset (at a top-level boundary) for the latest blank-line
  // boundary (\n\n or \r\n\r\n) outside open fenced code blocks, inline code,
  // display math ($$...$$), and bracket math (\[...\]).
  function findCommittedBoundary(text, startOffset) {
    const len = text.length;
    let i = startOffset;
    let lastBoundary = startOffset;
    let inFence = false;
    let inDollarMath = false;
    let dollarMathStart = -1;
    let inBracketMath = false;
    let bracketMathStart = -1;

    while (i < len) {
      if (inFence) {
        if (text[i] === "`" && text[i + 1] === "`" && text[i + 2] === "`") {
          inFence = false;
          i += 3;
          continue;
        }
        i++;
        continue;
      }

      if (inDollarMath) {
        if (text[i] === "$" && text[i + 1] === "$" && i > dollarMathStart) {
          inDollarMath = false;
          dollarMathStart = -1;
          i += 2;
          continue;
        }
        i++;
        continue;
      }

      if (inBracketMath) {
        if (text[i] === "\\" && text[i + 1] === "]" && i > bracketMathStart) {
          inBracketMath = false;
          bracketMathStart = -1;
          i += 2;
          continue;
        }
        i++;
        continue;
      }

      const ch = text[i];

      // Fenced code block start: ```[a-zA-Z0-9_+-]*\r?\n
      if (ch === "`" && text[i + 1] === "`" && text[i + 2] === "`") {
        let j = i + 3;
        while (j < len && /[a-zA-Z0-9_+-]/.test(text[j])) j++;
        if (j < len && text[j] === "\r" && text[j + 1] === "\n") {
          inFence = true;
          i = j + 2;
          continue;
        }
        if (j < len && text[j] === "\n") {
          inFence = true;
          i = j + 1;
          continue;
        }
      }

      // Single-line inline code span: `([^`\n]+)`
      if (ch === "`") {
        let j = i + 1;
        while (j < len && text[j] !== "`" && text[j] !== "\n" && text[j] !== "\r") {
          j++;
        }
        if (j > i + 1 && j < len && text[j] === "`") {
          i = j + 1;
          continue;
        }
      }

      // Display math start: $$
      if (ch === "$" && text[i + 1] === "$") {
        inDollarMath = true;
        dollarMathStart = i + 2;
        i += 2;
        continue;
      }

      // Bracket display math start: \[
      if (ch === "\\" && text[i + 1] === "[") {
        inBracketMath = true;
        bracketMathStart = i + 2;
        i += 2;
        continue;
      }

      // Blank-line boundary: \n[ \t]*\n or \r\n[ \t]*\r\n
      if (ch === "\n" || (ch === "\r" && text[i + 1] === "\n")) {
        const firstEnd = ch === "\r" ? i + 2 : i + 1;
        let j = firstEnd;
        while (j < len && (text[j] === " " || text[j] === "\t")) j++;
        if (j < len && (text[j] === "\n" || (text[j] === "\r" && text[j + 1] === "\n"))) {
          let boundary = text[j] === "\r" ? j + 2 : j + 1;
          while (boundary < len) {
            let k = boundary;
            while (k < len && (text[k] === " " || text[k] === "\t")) k++;
            if (k < len && text[k] === "\n") {
              boundary = k + 1;
            } else if (k + 1 < len && text[k] === "\r" && text[k + 1] === "\n") {
              boundary = k + 2;
            } else {
              break;
            }
          }
          lastBoundary = boundary;
          i = boundary;
          continue;
        }
        i = firstEnd;
        continue;
      }

      i++;
    }

    return lastBoundary;
  }

  function createIncrementalMarkdownRenderer() {
    let committedOffset = 0;
    return {
      get committedOffset() {
        return committedOffset;
      },
      reset() {
        committedOffset = 0;
      },
      update(fullText) {
        const text = String(fullText || "");
        if (text.length < committedOffset) {
          committedOffset = 0;
        }
        const nextBoundary = findCommittedBoundary(text, committedOffset);
        let committedHtml = "";
        if (nextBoundary > committedOffset) {
          committedHtml = renderSafeMarkdown(text.slice(committedOffset, nextBoundary));
          committedOffset = nextBoundary;
        }
        const trailingText = text.slice(committedOffset);
        const trailingHtml = trailingText ? renderSafeMarkdown(trailingText) : "";
        return {
          committedHtml,
          trailingHtml,
          committedOffset,
          hasNewCommitted: committedHtml.length > 0,
        };
      },
    };
  }

  async function copyTextToClipboard(text) {
    const str = String(text || "");
    if (!str || !navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      return false;
    }
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      return false;
    }
  }

  function resizeImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("不支持的图片格式"));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) return reject(new Error("图片尺寸无效"));
          if (w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
            const scale = MAX_IMAGE_DIM / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          const mimeType = file.type === "image/png" && file.size < 450 * 1024 ? "image/png" : "image/jpeg";
          const dataUrl = canvas.toDataURL(mimeType, mimeType === "image/jpeg" ? 0.86 : undefined);
          const comma = dataUrl.indexOf(",");
          resolve({
            mimeType,
            data: dataUrl.slice(comma + 1),
            previewUrl: dataUrl,
            name: file.name || "图片",
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function mount(config) {
    const courses = window.QuizCourses || {};
    const course = config && typeof config.course === "string" && Object.hasOwn(courses, config.course)
      ? config.course
      : "biochem";
    const toggleBtn = document.getElementById(config.toggleBtnId || "btnToggleAi");
    const container = document.getElementById(config.containerId || "aiTutorSection");
    if (!toggleBtn || !container) return null;

    const mobileToggle = document.getElementById("btnMobileAi");
    const overlayLayout = window.matchMedia("(max-width: 1120px)");
    const mobileSheetLayout = window.matchMedia("(max-width: 820px)");
    const viewport = window.visualViewport;
    let overlayModalOpen = false;
    const desktopPromptHint = "针对本题提问（Ctrl/Cmd+V 粘贴截图，Enter 发送）";

    const portalSyncHref = config.portalSyncHref || (course === "biochem" ? "index.html?sync=1" : "../index.html?sync=1");
    const cloudSupported = location.protocol === "http:" || location.protocol === "https:";
    const threads = new Map(); // qid -> { interactionId, spoilerFreeAtStart, messages: [], revision, draftText, draftAttachments }
    let open = false;
    let sheetExpanded = false;
    let currentCtx = null;
    let katexGeneration = 0;
    let lastRenderedMsgState = null; // { qid, count, revision, katexGen, emptyState }
    let pendingAttachments = [];
    let activeController = null;
    let streaming = false;
    let streamRafId = null;
    let streamDelayTimer = null;
    let scrollRafId = null;
    let scrollTimerId = null;
    let stickyBottom = true;
    let streamState = null;
    let lastStreamRenderAt = 0;
    let pendingStreamUpdate = null;
    let cooldownUntil = 0;
    let cooldownTimer = null;
    let clearConfirmArmed = false;
    let clearConfirmTimer = null;
    let lastNoticeText = "";
    let selectedModel = "gemini-helium";
    try {
      const saved = resolveModelId(localStorage.getItem(MODEL_PREF_STORAGE_NAME));
      if (saved) selectedModel = saved;
    } catch {}

    function getSharedKey() {
      try {
        return (localStorage.getItem(SHARED_SYNC_KEY) || "").trim();
      } catch {
        return "";
      }
    }

    function getAvailabilityState() {
      if (!cloudSupported) return "offline";
      if (getSharedKey().length < 6) return "no_key";
      if (streaming) return "streaming";
      if (cooldownUntil > Date.now()) return "cooldown";
      return "ready";
    }

    function getThread(qid) {
      if (!threads.has(qid)) {
        threads.set(qid, {
          interactionId: "",
          spoilerFreeAtStart: true,
          messages: [],
          revision: 0,
          draftText: "",
          draftAttachments: [],
        });
      }
      return threads.get(qid);
    }

    function saveDraftForQuestion(qid) {
      if (!qid) return;
      const inputEl = container.querySelector("#aiPromptInput");
      const text = inputEl ? inputEl.value : "";
      const attachments = cloneAttachments(pendingAttachments);
      if (!threads.has(qid) && !text && !attachments.length) return;
      const thread = getThread(qid);
      thread.draftText = text;
      thread.draftAttachments = attachments;
    }

    function loadDraftForQuestion(qid) {
      const inputEl = container.querySelector("#aiPromptInput");
      if (qid && threads.has(qid)) {
        const thread = threads.get(qid);
        if (inputEl) inputEl.value = thread.draftText || "";
        pendingAttachments = cloneAttachments(thread.draftAttachments);
      } else {
        if (inputEl) inputEl.value = "";
        pendingAttachments = [];
      }
      renderAttachments();
    }

    function updateClearButton() {
      const btn = container.querySelector("#aiClearBtn");
      if (!btn) return;
      const qid = currentCtx?.q?.id;
      const hasMessages = !!(qid && threads.has(qid) && threads.get(qid).messages.length > 0);
      if (!hasMessages) {
        if (clearConfirmTimer) {
          clearTimeout(clearConfirmTimer);
          clearConfirmTimer = null;
        }
        clearConfirmArmed = false;
        btn.disabled = true;
        btn.textContent = "清空";
        btn.classList.remove("is-confirming");
        btn.setAttribute("title", "当前暂无对话可清空");
        return;
      }
      btn.disabled = false;
      if (clearConfirmArmed) {
        btn.textContent = "确认清空？";
        btn.classList.add("is-confirming");
        btn.setAttribute("title", "再次点击确认清空本题对话");
      } else {
        btn.textContent = "清空";
        btn.classList.remove("is-confirming");
        btn.setAttribute("title", "清空本题对话");
      }
    }

    function resetClearConfirm() {
      if (clearConfirmTimer) {
        clearTimeout(clearConfirmTimer);
        clearConfirmTimer = null;
      }
      if (clearConfirmArmed) {
        clearConfirmArmed = false;
      }
      updateClearButton();
    }

    function normalizeAssetPath(src) {
      const clean = String(src || "").trim().replace(/^\.?\//, "");
      if (!clean || /^https?:\/\//i.test(clean) || /^data:/i.test(clean)) return "";
      if (course !== "biochem" && !clean.startsWith(`${course}/`)) {
        return `${course}/${clean}`;
      }
      return clean;
    }

    function collectAssetImages(q) {
      const set = new Set();
      if (q && Array.isArray(q.images)) {
        q.images.forEach(s => {
          const n = normalizeAssetPath(s);
          if (n) set.add(n);
        });
      }
      const imgWrap = document.getElementById("qImages");
      if (imgWrap) {
        imgWrap.querySelectorAll("img").forEach(img => {
          const attr = img.getAttribute("src") || "";
          const n = normalizeAssetPath(attr);
          if (n) set.add(n);
        });
      }
      return Array.from(set).slice(0, 4);
    }

    function getQuestionMeta(ctx) {
      const q = ctx.q;
      return {
        spoilerFree: !ctx.showAnsPanel,
        hasTable: /<table/i.test(q.stem || "") || /<table/i.test(q.answer || ""),
        assetImages: collectAssetImages(q),
      };
    }

    function buildQuestionPayload(ctx) {
      const q = ctx.q;
      const { spoilerFree, hasTable, assetImages } = getQuestionMeta(ctx);
      const options = {};
      const optionsEn = {};
      const sourceOptions = ctx.displayOptions && typeof ctx.displayOptions === "object"
        ? ctx.displayOptions
        : q.options;
      const sourceOptionsEn = ctx.displayOptionsEn && typeof ctx.displayOptionsEn === "object"
        ? ctx.displayOptionsEn
        : q.optionsEn;
      if (sourceOptions && typeof sourceOptions === "object") {
        Object.keys(sourceOptions).sort().forEach(k => {
          options[k] = htmlToReadableText(sourceOptions[k]);
          if (sourceOptionsEn && sourceOptionsEn[k]) optionsEn[k] = htmlToReadableText(sourceOptionsEn[k]);
        });
      }
      const courseCfg = window.QuizCourses && Object.hasOwn(window.QuizCourses, course)
        ? window.QuizCourses[course]
        : null;
      const effectiveAnswer = q.type === "mcq" && ctx.displayAnswer ? ctx.displayAnswer : q.answer;
      return {
        spoilerFree,
        hasTable,
        assetImages,
        payload: {
          courseLabel: (courseCfg && (courseCfg.aiLabel || courseCfg.name)) || "生物化学与分子生物学",
          chapter: q.chapter,
          chapterTitle: ctx.chapterTitle || "",
          type: q.type,
          subType: q.subType,
          num: q.num,
          groupPrompt: q.groupPrompt || "",
          stem: htmlToReadableText(q.stem),
          stemEn: q.stemEn ? htmlToReadableText(q.stemEn) : "",
          options: Object.keys(options).length ? options : undefined,
          optionsEn: Object.keys(optionsEn).length ? optionsEn : undefined,
          userChoice: ctx.localChoice || "",
          note: ctx.note || "",
          assetImages,
          answer: spoilerFree ? undefined : htmlToReadableText(effectiveAnswer),
          answerEn: spoilerFree || !q.answerEn ? undefined : htmlToReadableText(q.answerEn),
          explanation: spoilerFree ? undefined : htmlToReadableText(q.explanation),
        },
      };
    }

    function quickPromptsFor(info) {
      const list = info.spoilerFree
        ? [
            { label: "思路提示（不剧透）", prompt: "请结合当前题目给我分步解题思路提示，但不要直接说出答案字母或最终结论。" },
            { label: "解释关键术语", prompt: "请解释这道题题干和选项里的核心专业术语与概念区别。" },
          ]
        : [
            { label: "为什么选这个", prompt: "请结合本题知识点，用通俗准确的逻辑讲解正确答案为什么成立。" },
            { label: "逐项排错", prompt: "请逐一分析每个选项为什么正确或错误，指出干扰项陷阱。" },
            { label: "记忆口诀", prompt: "请帮我把这道题的核心考点提炼成简短好记的口诀或对比表。" },
            { label: "临床关联", prompt: "这道题的知识点在临床或考试中常与哪些疾病、机制或高频题一起考？" },
          ];
      if (info.assetImages.length > 0) {
        list.unshift({
          label: info.spoilerFree ? "解读当前配图" : "结合配图详解",
          prompt: info.spoilerFree
            ? "请仔细观察这道题附带的配图，指出图中关键结构或曲线特征作为提示，不要直接说出最终答案。"
            : "请结合这道题附带的配图与参考答案，逐一对应图中标注/曲线特征进行详细讲解。",
        });
      }
      return list;
    }

    function buildShell() {
      container.innerHTML = `
        <div class="ai-header">
          <div class="ai-title-row">
            <span class="ai-brand">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.7 1.9L21.5 19l-1.8.7L19 21.5l-.7-1.8L16.5 19l1.8-1.1L19 16z"/></svg>
              <strong>Gemini AI 助教</strong>
            </span>
            <div class="ai-header-actions">
              <button id="aiClearBtn" class="ai-mini-btn" type="button" title="清空本题对话">清空</button>
              <button id="aiExpandBtn" class="ai-mini-btn ai-expand-btn" type="button" aria-pressed="false" title="展开助教" aria-label="展开助教">
                <svg class="ai-expand-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
                <span class="ai-expand-label">展开</span>
              </button>
              <button id="aiCloseBtn" class="ai-mini-btn" type="button" title="收起助教" aria-label="收起助教">
                <span class="ai-close-label">收起</span>
                <svg class="ai-close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
              </button>
            </div>
          </div>
          <div class="ai-subbar">
            <span id="aiContextChip" class="ai-context-chip"></span>
            <select id="aiModelSelect" class="compact-select ai-model-select" aria-label="选择 Gemini 模型">
              ${MODELS.map(m => `<option value="${m.id}">${escapeHtml(m.label)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div id="aiNoticeBanner" class="ai-status-banner hidden"></div>
        <div id="aiQuickPrompts" class="ai-quick-prompts"></div>
        <div id="aiMessages" class="ai-messages" role="log" aria-live="polite"></div>
        <div class="ai-composer-wrap">
          <div id="aiAttachmentPreview" class="ai-attachments hidden"></div>
          <div class="ai-composer">
            <input id="aiFileInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden />
            <button id="aiAttachBtn" class="icon-btn ai-attach-btn" type="button" title="上传或直接粘贴截图" aria-label="添加图片">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
            </button>
            <label for="aiPromptInput" class="sr-only">向 AI 助教提问</label>
            <textarea id="aiPromptInput" class="ai-input" rows="2" placeholder="${desktopPromptHint}"></textarea>
            <button id="aiSendBtn" class="btn-primary ai-send-btn" type="button">发送</button>
          </div>
        </div>
      `;

      const messagesWrap = container.querySelector("#aiMessages");
      if (messagesWrap) {
        messagesWrap.addEventListener("scroll", () => {
          stickyBottom = messagesWrap.scrollHeight - messagesWrap.scrollTop - messagesWrap.clientHeight < 90;
        }, { passive: true });
      }

      const modelSelect = container.querySelector("#aiModelSelect");
      modelSelect.value = selectedModel;
      modelSelect.addEventListener("change", () => {
        const nextModel = resolveModelId(modelSelect.value);
        if (!nextModel) return;
        selectedModel = nextModel;
        try { localStorage.setItem(MODEL_PREF_STORAGE_NAME, selectedModel); } catch {}
      });

      const expandBtn = container.querySelector("#aiExpandBtn");
      if (expandBtn) {
        expandBtn.addEventListener("click", () => {
          setSheetExpanded(!sheetExpanded);
        });
      }

      container.querySelector("#aiCloseBtn").addEventListener("click", () => {
        close({ restoreFocus: true });
      });

      container.querySelector("#aiClearBtn").addEventListener("click", () => {
        if (!currentCtx?.q) return;
        const thread = threads.get(currentCtx.q.id);
        if (!thread || !thread.messages.length) {
          updateClearButton();
          return;
        }
        if (!clearConfirmArmed) {
          clearConfirmArmed = true;
          updateClearButton();
          window.LiveAnnouncer?.announce("再次点击确认清空本题对话", "polite");
          clearConfirmTimer = setTimeout(() => {
            clearConfirmTimer = null;
            clearConfirmArmed = false;
            updateClearButton();
          }, 3000);
          return;
        }
        resetClearConfirm();
        stopStreaming();
        thread.interactionId = "";
        thread.spoilerFreeAtStart = true;
        thread.messages = [];
        thread.revision++;
        if (!thread.draftText && (!thread.draftAttachments || !thread.draftAttachments.length)) {
          threads.delete(currentCtx.q.id);
        }
        lastRenderedMsgState = null;
        renderContent();
        focusPanelEntry();
        window.LiveAnnouncer?.announce("已清空本题对话", "polite");
      });

      container.querySelector("#aiAttachBtn").addEventListener("click", () => {
        const state = getAvailabilityState();
        if (state === "offline" || state === "no_key") return;
        container.querySelector("#aiFileInput").click();
      });

      container.querySelector("#aiFileInput").addEventListener("change", async e => {
        const files = Array.from(e.target.files || []);
        e.target.value = "";
        await addImageFiles(files);
      });

      const input = container.querySelector("#aiPromptInput");
      input.addEventListener("input", () => {
        if (currentCtx?.q?.id) {
          saveDraftForQuestion(currentCtx.q.id);
        }
      });
      input.addEventListener("keydown", e => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          sendPrompt(input.value);
        }
      });
      input.addEventListener("paste", async e => {
        const state = getAvailabilityState();
        if (state === "offline" || state === "no_key") return;
        const items = Array.from(e.clipboardData?.items || []);
        const imageFiles = items
          .filter(it => it.type && it.type.startsWith("image/"))
          .map(it => it.getAsFile())
          .filter(Boolean);
        if (imageFiles.length) {
          e.preventDefault();
          await addImageFiles(imageFiles);
        }
      });

      container.querySelector("#aiSendBtn").addEventListener("click", () => {
        if (streaming) {
          stopStreaming();
        } else {
          sendPrompt(input.value);
        }
      });
    }

    async function addImageFiles(files) {
      const state = getAvailabilityState();
      if (state === "offline" || state === "no_key") return;
      const remaining = MAX_ATTACHMENTS - pendingAttachments.length;
      if (remaining <= 0) {
        config.showToast?.(`每次提问最多附加 ${MAX_ATTACHMENTS} 张图片`);
        return;
      }
      for (const f of files.slice(0, remaining)) {
        try {
          const img = await resizeImageFile(f);
          pendingAttachments.push(img);
        } catch (err) {
          config.showToast?.(err?.message || "图片处理失败");
        }
      }
      if (currentCtx?.q?.id) {
        saveDraftForQuestion(currentCtx.q.id);
      }
      renderAttachments();
    }

    function focusElement(el) {
      if (!el) return false;
      if (window.FocusManager && typeof window.FocusManager.focusSafely === "function") {
        return window.FocusManager.focusSafely(el);
      }
      if (el.disabled || typeof el.focus !== "function") return false;
      el.focus({ preventScroll: true });
      return true;
    }

    function focusPanelEntry() {
      const preferred = () => {
        const inputEl = container.querySelector("#aiPromptInput");
        if (inputEl && !inputEl.disabled) return inputEl;
        return container.querySelector("#aiCloseBtn") || container;
      };
      if (window.FocusManager && typeof window.FocusManager.focusInitialTarget === "function") {
        window.FocusManager.focusInitialTarget(container, preferred);
        return;
      }
      const target = preferred();
      if (target && typeof target.focus === "function") {
        if (target === container && !container.hasAttribute?.("tabindex")) {
          container.setAttribute("tabindex", "-1");
        }
        target.focus({ preventScroll: true });
      }
    }

    function focusComposerAfterAction() {
      const sendBtn = container.querySelector("#aiSendBtn");
      if (sendBtn && !sendBtn.disabled && focusElement(sendBtn)) return;
      const inputEl = container.querySelector("#aiPromptInput");
      if (inputEl && !inputEl.disabled && focusElement(inputEl)) return;
      focusPanelEntry();
    }

    function focusAttachmentFallback() {
      const attachBtn = container.querySelector("#aiAttachBtn");
      if (attachBtn && !attachBtn.disabled && focusElement(attachBtn)) return;
      focusPanelEntry();
    }

    function renderAttachments(opts) {
      const wrap = container.querySelector("#aiAttachmentPreview");
      if (!wrap) return;
      const activeEl = document.activeElement;
      const activeInWrap = Boolean(activeEl && typeof wrap.contains === "function" && wrap.contains(activeEl));
      const hasExplicitIdx = Boolean(opts && typeof opts.focusAfterRemove === "number");
      const shouldRecoverFocus = hasExplicitIdx || activeInWrap;
      const targetIdx = hasExplicitIdx
        ? opts.focusAfterRemove
        : (activeEl && activeEl.dataset && activeEl.dataset.rmAtt !== undefined ? Number(activeEl.dataset.rmAtt) : 0);

      if (!pendingAttachments.length) {
        wrap.classList.add("hidden");
        wrap.innerHTML = "";
        if (shouldRecoverFocus) {
          focusAttachmentFallback();
        }
        return;
      }
      wrap.classList.remove("hidden");
      wrap.innerHTML = pendingAttachments.map((a, idx) => `
        <div class="ai-att-item">
          <img src="${a.previewUrl}" alt="${escapeHtml(a.name)}" />
          <button type="button" class="ai-att-remove" data-rm-att="${idx}" aria-label="移除图片">×</button>
        </div>
      `).join("");
      const removeBtns = Array.from(wrap.querySelectorAll("[data-rm-att]"));
      removeBtns.forEach(btn => {
        btn.addEventListener("click", () => {
          const rmIdx = Number(btn.dataset.rmAtt);
          pendingAttachments.splice(rmIdx, 1);
          if (currentCtx?.q?.id) {
            saveDraftForQuestion(currentCtx.q.id);
          }
          renderAttachments({ focusAfterRemove: rmIdx });
        });
      });
      if (shouldRecoverFocus) {
        const clampedIdx = Math.max(0, Math.min(targetIdx, removeBtns.length - 1));
        const nextBtn = removeBtns[clampedIdx] || removeBtns[0];
        if (!nextBtn || !focusElement(nextBtn)) {
          focusAttachmentFallback();
        }
      }
    }

    function cancelPendingScroll() {
      if (scrollRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
      if (scrollTimerId !== null) {
        clearTimeout(scrollTimerId);
        scrollTimerId = null;
      }
    }

    function scheduleScrollToBottom(wrap) {
      if (!stickyBottom || !wrap || scrollRafId !== null || scrollTimerId !== null) return;
      const doScroll = () => {
        scrollRafId = null;
        scrollTimerId = null;
        if (!stickyBottom) return;
        wrap.scrollTop = wrap.scrollHeight;
      };
      if (typeof requestAnimationFrame === "function") {
        scrollRafId = requestAnimationFrame(doScroll);
      } else {
        scrollTimerId = setTimeout(doScroll, 0);
      }
    }

    function resetStreamState() {
      if (streamState && streamState.renderer) {
        streamState.renderer.reset();
      }
      streamState = null;
    }

    function clearPendingStreamRender() {
      if (streamRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(streamRafId);
        streamRafId = null;
      }
      if (streamDelayTimer !== null) {
        clearTimeout(streamDelayTimer);
        streamDelayTimer = null;
      }
      cancelPendingScroll();
      pendingStreamUpdate = null;
      resetStreamState();
    }

    function stopStreaming() {
      clearPendingStreamRender();
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
      streaming = false;
      container.querySelector("#aiMessages")?.setAttribute("aria-busy", "false");
      updateSendButton();
    }

    function scheduleCooldownRefresh() {
      if (cooldownTimer) {
        clearTimeout(cooldownTimer);
        cooldownTimer = null;
      }
      const remainMs = cooldownUntil - Date.now();
      if (remainMs <= 0) return;
      const msToNextSecond = remainMs % 1000;
      const delay = msToNextSecond > 0
        ? Math.min(remainMs, msToNextSecond) + 20
        : Math.min(remainMs, 1000) + 20;
      cooldownTimer = setTimeout(() => {
        cooldownTimer = null;
        if (Date.now() < cooldownUntil) {
          scheduleCooldownRefresh();
        }
        updateSendButton();
      }, delay);
    }

    function applyCooldown(ms) {
      const target = Date.now() + Math.max(0, ms);
      if (target > cooldownUntil) cooldownUntil = target;
      scheduleCooldownRefresh();
      updateSendButton();
    }

    function updateSendButton() {
      const state = getAvailabilityState();
      const unavailable = state === "offline" || state === "no_key";
      const sendBlocked = state !== "ready";

      const btn = container.querySelector("#aiSendBtn");
      if (btn) {
        const cooldownRemainMs = Math.max(0, cooldownUntil - Date.now());
        if (state === "streaming") {
          btn.textContent = "停止";
          btn.classList.add("is-stop");
          btn.disabled = false;
        } else if (cooldownRemainMs > 0) {
          const remainSec = Math.max(1, Math.ceil(cooldownRemainMs / 1000));
          btn.textContent = `稍候 ${remainSec}s`;
          btn.classList.remove("is-stop");
          btn.disabled = true;
        } else {
          btn.textContent = "发送";
          btn.classList.remove("is-stop");
          btn.disabled = unavailable;
        }
      }

      const inputEl = container.querySelector("#aiPromptInput");
      if (inputEl) {
        inputEl.disabled = unavailable;
      }

      const attachBtn = container.querySelector("#aiAttachBtn");
      if (attachBtn) {
        attachBtn.disabled = unavailable;
      }

      container.querySelectorAll("#aiQuickPrompts .ai-qp-chip").forEach(chip => {
        chip.disabled = sendBlocked;
      });

      container.querySelectorAll("#aiMessages [data-retry-idx], #aiMessages [data-continue-idx]").forEach(actionBtn => {
        actionBtn.disabled = sendBlocked;
      });

      container.querySelectorAll("#aiMessages [data-restore-idx]").forEach(restoreBtn => {
        restoreBtn.disabled = unavailable;
      });

      updateClearButton();
    }

    function updateStreamingMessage(idx, msg) {
      const wrap = container.querySelector("#aiMessages");
      if (!wrap) return;
      const bodyEl = wrap.querySelector(`.ai-msg[data-msg-idx="${idx}"] .ai-msg-body`);
      if (!bodyEl) {
        renderMessages();
        return;
      }
      if (
        !streamState ||
        streamState.idx !== idx ||
        streamState.msg !== msg ||
        streamState.bodyEl !== bodyEl ||
        !bodyEl.contains(streamState.committedEl) ||
        !bodyEl.contains(streamState.trailingEl)
      ) {
        bodyEl.textContent = "";
        const committedEl = document.createElement("div");
        committedEl.className = "ai-stream-committed";
        const trailingEl = document.createElement("div");
        trailingEl.className = "ai-stream-trailing";
        bodyEl.appendChild(committedEl);
        bodyEl.appendChild(trailingEl);
        streamState = {
          idx,
          msg,
          renderer: createIncrementalMarkdownRenderer(),
          bodyEl,
          committedEl,
          trailingEl,
          errorEl: null,
        };
      }

      if (msg.text) {
        if (msg.text.length < streamState.renderer.committedOffset) {
          streamState.committedEl.textContent = "";
        }
        const { committedHtml, trailingHtml, hasNewCommitted } = streamState.renderer.update(msg.text);
        if (hasNewCommitted) {
          streamState.committedEl.insertAdjacentHTML("beforeend", committedHtml);
        }
        streamState.trailingEl.innerHTML = trailingHtml;
      } else {
        streamState.trailingEl.innerHTML = msg.streaming
          ? '<span class="ai-thinking">正在思考并解析当前题目…</span>'
          : "";
      }

      if (msg.error) {
        if (!streamState.errorEl || !bodyEl.contains(streamState.errorEl)) {
          const errorEl = document.createElement("div");
          errorEl.className = "ai-msg-error";
          bodyEl.appendChild(errorEl);
          streamState.errorEl = errorEl;
        }
        streamState.errorEl.textContent = msg.error;
      } else if (streamState.errorEl) {
        streamState.errorEl.remove();
        streamState.errorEl = null;
      }

      lastStreamRenderAt = Date.now();
      scheduleScrollToBottom(wrap);
    }

    function scheduleStreamingUpdate(idx, msg) {
      pendingStreamUpdate = { idx, msg };
      if (streamRafId !== null || streamDelayTimer !== null) return;
      const runFlush = () => {
        streamRafId = null;
        streamDelayTimer = null;
        const job = pendingStreamUpdate;
        pendingStreamUpdate = null;
        if (job) updateStreamingMessage(job.idx, job.msg);
      };
      const elapsed = Date.now() - lastStreamRenderAt;
      const waitMs = elapsed >= 60 ? 0 : (60 - elapsed);
      if (waitMs > 0) {
        streamDelayTimer = setTimeout(() => {
          streamDelayTimer = null;
          if (typeof requestAnimationFrame === "function") {
            streamRafId = requestAnimationFrame(runFlush);
          } else {
            runFlush();
          }
        }, waitMs);
      } else if (typeof requestAnimationFrame === "function") {
        streamRafId = requestAnimationFrame(runFlush);
      } else {
        streamDelayTimer = setTimeout(runFlush, 0);
      }
    }

    function restoreToComposer(retryPayload) {
      if (!retryPayload) return;
      const state = getAvailabilityState();
      if (state === "offline" || state === "no_key") return;
      const inputEl = container.querySelector("#aiPromptInput");
      if (inputEl) {
        inputEl.value = retryPayload.prompt || "";
      }
      pendingAttachments = cloneAttachments(retryPayload.attachments);
      const restoredModel = resolveModelId(retryPayload.model);
      if (restoredModel) {
        selectedModel = restoredModel;
        const modelSelect = container.querySelector("#aiModelSelect");
        if (modelSelect) modelSelect.value = selectedModel;
        try { localStorage.setItem(MODEL_PREF_STORAGE_NAME, selectedModel); } catch {}
      }
      if (currentCtx?.q?.id) {
        saveDraftForQuestion(currentCtx.q.id);
      }
      renderAttachments();
      if (inputEl && !inputEl.disabled) {
        inputEl.focus({ preventScroll: true });
        try {
          const end = inputEl.value.length;
          inputEl.setSelectionRange(end, end);
        } catch {}
      }
      config.showToast?.("已恢复到输入框");
    }

    function classifyFailure(msg) {
      const status = Number(msg?.errorStatus || 0);
      const code = String(msg?.errorCode || "");
      if (status === 401 || code === "invalid_key" || code === "unregistered_passphrase") {
        return {
          retryable: false,
          showSetupLink: true,
          guidance: "",
        };
      }
      if (status === 403) {
        let guidance = "当前口令暂无 AI 助教使用权限，请联系管理员核对授权状态后再试。";
        if (code === "passphrase_pending") {
          guidance = "无需重复重试，请等待管理员审核通过后再使用。";
        } else if (code === "passphrase_disabled") {
          guidance = "请联系管理员重新启用口令后再使用，无需重复重试。";
        } else if (code === "ai_disabled") {
          guidance = "请联系管理员在后台开启 AI 助教权限后再试，无需重复重试。";
        } else if (code === "ai_not_authorized") {
          guidance = "请联系管理员将口令加入成员名单并开通权限，无需重复重试。";
        }
        return {
          retryable: false,
          showSetupLink: false,
          guidance,
        };
      }
      return {
        retryable: true,
        showSetupLink: false,
        guidance: "",
      };
    }

    function renderMessages() {
      cancelPendingScroll();
      resetStreamState();
      const wrap = container.querySelector("#aiMessages");
      if (!wrap || !currentCtx?.q) return;
      const qid = currentCtx.q.id;
      const thread = getThread(qid);
      const state = getAvailabilityState();
      const emptyState = thread.messages.length
        ? ""
        : (state === "offline" || state === "no_key" ? state : "ready");
      lastRenderedMsgState = {
        qid,
        count: thread.messages.length,
        revision: thread.revision,
        katexGen: katexGeneration,
        emptyState,
      };
      if (!thread.messages.length) {
        if (state === "offline") {
          wrap.innerHTML = `<div class="ai-empty-hint is-unavailable">当前处于离线浏览模式，AI 助教需要联网访问在线题库后才能使用。请通过在线网址打开页面后再提问。</div>`;
        } else if (state === "no_key") {
          wrap.innerHTML = `<div class="ai-empty-hint is-unavailable">尚未设置云同步口令，AI 助教暂不可用。请先前往首页完成配置。<div class="ai-empty-actions"><a class="ai-empty-link" href="${escapeHtml(portalSyncHref)}">前往首页设置口令</a></div></div>`;
        } else {
          wrap.innerHTML = `<div class="ai-empty-hint">已准备就绪，点上方快捷按钮或直接输入关于本题的疑问即可开始对话。</div>`;
        }
        updateClearButton();
        return;
      }
      wrap.innerHTML = thread.messages.map((m, idx) => {
        if (m.role === "user") {
          const attTag = m.attachmentsCount ? `<span class="ai-att-badge">附 ${m.attachmentsCount} 张图</span>` : "";
          return `<div class="ai-msg user" data-msg-idx="${idx}" data-role="user"><div class="ai-msg-body">${attTag}${escapeHtml(m.text).replace(/\n/g, "<br>")}</div></div>`;
        }
        const modelLabel = getModelLabel(m.model);
        const modelTag = modelLabel ? `<span class="ai-msg-meta">${escapeHtml(modelLabel)}</span>` : "";
        let bodyHtml = "";
        if (m.text) {
          if (!m.streaming) {
            if (
              m._renderedText === m.text &&
              m._renderedKatexGen === katexGeneration &&
              typeof m._renderedHtml === "string"
            ) {
              bodyHtml = m._renderedHtml;
            } else {
              bodyHtml = renderSafeMarkdown(m.text);
              m._renderedHtml = bodyHtml;
              m._renderedText = m.text;
              m._renderedKatexGen = katexGeneration;
            }
          } else {
            bodyHtml = renderSafeMarkdown(m.text);
          }
        } else if (m.streaming) {
          bodyHtml = '<span class="ai-thinking">正在思考并解析当前题目…</span>';
        }

        let statusHtml = "";
        if (!m.streaming && m.failed) {
          const errText = m.error || "请求失败，未收到完整回复";
          const failure = classifyFailure(m);
          const guidanceHtml = failure.guidance
            ? `<p class="ai-recovery-hint">${escapeHtml(failure.guidance)}</p>`
            : "";
          const actionParts = [];
          if (failure.retryable && m.retryPayload) {
            actionParts.push(`<button type="button" class="ai-recovery-btn is-primary" data-retry-idx="${idx}">重试</button>`);
          } else if (failure.showSetupLink) {
            actionParts.push(`<a class="ai-recovery-btn is-primary" href="${escapeHtml(portalSyncHref)}">前往首页设置口令</a>`);
          }
          if (m.retryPayload) {
            actionParts.push(`<button type="button" class="ai-recovery-btn" data-restore-idx="${idx}">恢复到输入框</button>`);
          }
          const recoveryActions = actionParts.length
            ? `<div class="ai-recovery-actions">${actionParts.join("")}</div>`
            : "";
          statusHtml = `<div class="ai-msg-recovery"><p class="ai-recovery-text">${escapeHtml(errText)}</p>${guidanceHtml}${recoveryActions}</div>`;
        } else if (!m.streaming && m.aborted) {
          const stoppedText = m.text ? "已停止生成" : "已停止生成，尚未收到回复内容";
          const primaryAction = m.text
            ? `<button type="button" class="ai-recovery-btn is-primary" data-continue-idx="${idx}">继续生成</button>`
            : (m.retryPayload
              ? `<button type="button" class="ai-recovery-btn is-primary" data-retry-idx="${idx}">重新发送</button>`
              : "");
          const restoreAction = m.retryPayload
            ? `<button type="button" class="ai-recovery-btn" data-restore-idx="${idx}">恢复到输入框</button>`
            : "";
          statusHtml = `<div class="ai-msg-stopped"><p class="ai-recovery-text">${escapeHtml(stoppedText)}</p><div class="ai-recovery-actions">${primaryAction}${restoreAction}</div></div>`;
        } else if (m.error) {
          statusHtml = `<div class="ai-msg-error">${escapeHtml(m.error)}</div>`;
        }

        const continueBtn = (!m.streaming && m.truncated && !m.aborted)
          ? `<button type="button" class="ai-act-btn ai-continue-btn" data-continue-idx="${idx}">继续生成</button>`
          : "";
        const actions = (!m.streaming && m.text)
          ? `<div class="ai-msg-actions">
               ${modelTag}
               ${continueBtn}
               <button type="button" class="ai-act-btn" data-copy-idx="${idx}">复制</button>
               <button type="button" class="ai-act-btn" data-note-idx="${idx}">写入个人笔记</button>
             </div>`
          : (modelTag && !m.failed && !m.aborted ? `<div class="ai-msg-actions">${modelTag}</div>` : "");
        return `<div class="ai-msg assistant${m.streaming ? " streaming" : ""}" data-msg-idx="${idx}" data-role="assistant"><div class="ai-msg-body rich-content">${bodyHtml}${statusHtml}</div>${actions}</div>`;
      }).join("");

      wrap.querySelectorAll("[data-retry-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.retryIdx);
          const m = thread.messages[idx];
          if (!m?.retryPayload) return;
          sendPrompt(m.retryPayload.prompt, {
            attachments: m.retryPayload.attachments,
            model: m.retryPayload.model,
            skipClearComposer: true,
            retryAssistantIdx: idx,
          });
          if (streaming) {
            focusComposerAfterAction();
          }
        });
      });

      wrap.querySelectorAll("[data-restore-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          const m = thread.messages[Number(btn.dataset.restoreIdx)];
          if (!m?.retryPayload) return;
          restoreToComposer(m.retryPayload);
        });
      });

      wrap.querySelectorAll("[data-continue-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          sendPrompt("请从刚才中断的位置继续说完，不要重复前文。", {
            skipClearComposer: true,
          });
          if (streaming) {
            focusComposerAfterAction();
          }
        });
      });

      wrap.querySelectorAll("[data-copy-idx]").forEach(btn => {
        btn.addEventListener("click", async () => {
          const m = thread.messages[Number(btn.dataset.copyIdx)];
          if (!m?.text) return;
          const ok = await copyTextToClipboard(m.text);
          config.showToast?.(ok ? "已复制 AI 回答" : "复制失败，请手动选中复制");
        });
      });

      wrap.querySelectorAll("[data-note-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          const m = thread.messages[Number(btn.dataset.noteIdx)];
          if (!m?.text) return;
          config.onAppendNote?.(m.text);
        });
      });

      updateSendButton();
      wrap.scrollTop = wrap.scrollHeight;
      stickyBottom = true;
    }

    function renderContent(opts) {
      if (!currentCtx?.q) return;
      const skipMessages = !!(opts && opts.skipMessages);
      const q = currentCtx.q;
      const info = getQuestionMeta(currentCtx);
      const chipParts = [];
      if (q.chapter !== undefined && q.num !== undefined) {
        chipParts.push(`第 ${q.chapter} 章 第 ${q.num} 题`);
      } else {
        chipParts.push("已载入当前题");
      }
      if (info.assetImages.length) chipParts.push(`含 ${info.assetImages.length} 张配图`);
      if (info.hasTable) chipParts.push("含表格");
      chipParts.push(info.spoilerFree ? "防剧透提示" : "已含答案解析");
      const chip = container.querySelector("#aiContextChip");
      if (chip) chip.textContent = chipParts.join(" · ");

      const thread = getThread(q.id);
      const availState = getAvailabilityState();
      const unavailable = availState === "offline" || availState === "no_key";

      const notice = container.querySelector("#aiNoticeBanner");
      if (notice) {
        if (unavailable && thread.messages.length > 0) {
          notice.classList.remove("hidden");
          if (availState === "offline") {
            notice.innerHTML = "当前处于离线浏览模式，AI 助教需要联网访问在线题库后才能使用。";
          } else {
            notice.innerHTML = `尚未设置云同步口令，AI 助教暂不可用。<a href="${escapeHtml(portalSyncHref)}">前往首页设置口令</a>`;
          }
          const noticeText = (notice.textContent || "").replace(/\s+/g, " ").trim();
          if (noticeText && noticeText !== lastNoticeText) {
            lastNoticeText = noticeText;
            window.LiveAnnouncer?.announce(noticeText, "assertive");
          }
        } else {
          notice.classList.add("hidden");
          notice.innerHTML = "";
          if (unavailable) {
            const emptyNoticeText = availState === "offline"
              ? "当前处于离线浏览模式，AI 助教需要联网访问在线题库后才能使用。"
              : "尚未设置云同步口令，AI 助教暂不可用。请先前往首页完成配置。";
            if (emptyNoticeText !== lastNoticeText) {
              lastNoticeText = emptyNoticeText;
              window.LiveAnnouncer?.announce(emptyNoticeText, "assertive");
            }
          } else {
            lastNoticeText = "";
          }
        }
      }

      const qp = container.querySelector("#aiQuickPrompts");
      if (qp) {
        qp.classList.toggle("hidden", unavailable);
        if (unavailable) {
          qp.innerHTML = "";
        } else {
          const prompts = quickPromptsFor(info);
          qp.innerHTML = prompts.map((p, i) =>
            `<button type="button" class="chip ai-qp-chip" data-qp-idx="${i}">${escapeHtml(p.label)}</button>`
          ).join("");
          qp.querySelectorAll("[data-qp-idx]").forEach(btn => {
            btn.addEventListener("click", () => {
              const p = prompts[Number(btn.dataset.qpIdx)];
              if (p) sendPrompt(p.prompt, { skipClearComposer: true });
            });
          });
        }
      }

      renderAttachments();
      const emptyState = thread.messages.length
        ? ""
        : (unavailable ? availState : "ready");
      const messagesUnchanged = !!(
        lastRenderedMsgState &&
        lastRenderedMsgState.qid === q.id &&
        lastRenderedMsgState.count === thread.messages.length &&
        lastRenderedMsgState.revision === thread.revision &&
        lastRenderedMsgState.katexGen === katexGeneration &&
        lastRenderedMsgState.emptyState === emptyState
      );
      if (!skipMessages && !messagesUnchanged) {
        renderMessages();
      }
      updateSendButton();
    }

    function setSheetExpanded(next) {
      sheetExpanded = !!next && mobileSheetLayout.matches;
      container.classList.toggle("is-expanded", sheetExpanded);
      const btn = container.querySelector("#aiExpandBtn");
      if (!btn) return;
      btn.setAttribute("aria-pressed", sheetExpanded ? "true" : "false");
      const labelText = sheetExpanded ? "还原" : "展开";
      const titleText = sheetExpanded ? "还原助教高度" : "展开助教";
      btn.title = titleText;
      btn.setAttribute("aria-label", titleText);
      const labelEl = btn.querySelector(".ai-expand-label");
      if (labelEl) labelEl.textContent = labelText;
    }

    function updateSheetViewport() {
      if (!overlayModalOpen || !mobileSheetLayout.matches || !viewport) {
        container.style.removeProperty("--ai-visible-height");
        container.style.removeProperty("--ai-covered-bottom");
        return;
      }
      const coveredBottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      container.style.setProperty("--ai-visible-height", `${viewport.height}px`);
      container.style.setProperty("--ai-covered-bottom", `${coveredBottom}px`);
    }

    function reconcileOverlayModal(showPanel, opts) {
      const next = showPanel && overlayLayout.matches;
      const promptInput = container.querySelector("#aiPromptInput");
      if (promptInput) {
        promptInput.placeholder = (next && mobileSheetLayout.matches) ? "针对本题提问…" : desktopPromptHint;
      }
      if (!mobileSheetLayout.matches && sheetExpanded) {
        setSheetExpanded(false);
      }
      if (next === overlayModalOpen) {
        updateSheetViewport();
        return;
      }
      const allowRestore = !(opts && opts.restoreFocus === false);
      const restoreFocus = allowRestore && overlayModalOpen && !showPanel;
      overlayModalOpen = next;
      const getLauncher = () => (mobileSheetLayout.matches ? mobileToggle : toggleBtn);
      if (next) {
        const leftEl = document.getElementById("leftSidebar");
        const rightEl = document.getElementById("rightSidebar");
        window.FocusManager?.setOverlayDrawerState(leftEl, false, { restoreFocus: false });
        window.FocusManager?.setOverlayDrawerState(rightEl, false, { restoreFocus: false });
        window.FocusManager?.setOverlayDrawerState(container, true, {
          trigger: getLauncher,
          initialFocus: () => container.querySelector("#aiCloseBtn"),
          onClose: () => {
            close({ restoreFocus: true });
          },
          label: "Gemini AI 助教",
        });
        updateSheetViewport();
      } else {
        container.style.removeProperty("--ai-visible-height");
        container.style.removeProperty("--ai-covered-bottom");
        window.FocusManager?.setOverlayDrawerState(container, false, {
          restoreFocus,
          trigger: getLauncher,
        });
      }
    }

    function reconcileBackdrop(showPanel) {
      const ws = document.querySelector(".workspace");
      const backdrop = document.getElementById("drawerBackdrop");
      if (!ws || !backdrop) return;
      if (window.innerWidth <= 1120) {
        if (showPanel) {
          ws.classList.remove("left-open", "right-open");
          backdrop.classList.remove("hidden");
        } else if (!ws.classList.contains("left-open") && !ws.classList.contains("right-open")) {
          backdrop.classList.add("hidden");
        }
      } else {
        if (!ws.classList.contains("left-open") && !ws.classList.contains("right-open")) {
          backdrop.classList.add("hidden");
        }
      }
    }

    let wasPanelVisible = false;
    let desktopCloseCleanup = null;

    function prefersReducedMotion() {
      return Boolean(
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    }

    function clearDesktopCloseTransition(ws) {
      if (desktopCloseCleanup) {
        desktopCloseCleanup();
        desktopCloseCleanup = null;
      }
      container.classList.remove("is-closing");
      if (ws) ws.classList.remove("ai-closing");
    }

    function renderVisibility(opts) {
      const ws = document.querySelector(".workspace");
      const hiddenByExam = !!(currentCtx && currentCtx.isExamActive);
      toggleBtn.classList.toggle("hidden", hiddenByExam);
      const showPanel = open && !hiddenByExam && !!(currentCtx && currentCtx.q);
      const prevVisible = wasPanelVisible;
      wasPanelVisible = showPanel;
      if (mobileToggle) {
        mobileToggle.classList.toggle("hidden", hiddenByExam || !currentCtx?.q);
        mobileToggle.setAttribute("aria-expanded", String(showPanel));
      }
      if (!showPanel) {
        setSheetExpanded(false);
        reconcileOverlayModal(false, opts);
      }
      if (showPanel) {
        clearDesktopCloseTransition(ws);
        container.classList.remove("hidden");
        container.inert = false;
        if (ws) ws.classList.add("ai-open");
      } else {
        container.inert = true;
        container.classList.add("hidden");
        const shouldAnimateDesktopClose = Boolean(
          prevVisible &&
          ws &&
          !overlayLayout.matches &&
          !prefersReducedMotion()
        );
        if (ws) ws.classList.remove("ai-open");
        clearDesktopCloseTransition(ws);
        if (shouldAnimateDesktopClose) {
          ws.classList.add("ai-closing");
          container.classList.add("is-closing");
          let finished = false;
          let timerId = null;
          const finish = () => {
            if (finished) return;
            finished = true;
            if (timerId !== null) {
              clearTimeout(timerId);
              timerId = null;
            }
            container.removeEventListener("transitionend", onEnd);
            container.classList.remove("is-closing");
            ws.classList.remove("ai-closing");
            if (desktopCloseCleanup === finish) {
              desktopCloseCleanup = null;
            }
            config.onVisibilityChange?.(false);
          };
          const onEnd = e => {
            if (e && e.target !== container) return;
            finish();
          };
          desktopCloseCleanup = finish;
          container.addEventListener("transitionend", onEnd);
          timerId = setTimeout(finish, 280);
          if (timerId && typeof timerId.unref === "function") timerId.unref();
        }
      }
      toggleBtn.classList.toggle("active", showPanel);
      toggleBtn.setAttribute("aria-expanded", showPanel ? "true" : "false");
      reconcileBackdrop(showPanel);
      reconcileOverlayModal(showPanel, opts);
      if (showPanel) {
        ensureKatexLoaded();
        renderContent(opts);
      }
      config.onVisibilityChange?.(showPanel);
    }

    async function sendPrompt(rawPrompt, opts) {
      if (streaming || !currentCtx?.q) return;
      const cooldownRemainMs = cooldownUntil - Date.now();
      if (cooldownRemainMs > 0) {
        const waitSec = Math.max(1, Math.ceil(cooldownRemainMs / 1000));
        config.showToast?.(`请求过于频繁，请 ${waitSec} 秒后再试`);
        return;
      }
      const prompt = String(rawPrompt || "").trim();
      if (!prompt) {
        config.showToast?.("请输入你想提问的问题");
        return;
      }
      if (!cloudSupported) {
        config.showToast?.("AI 助教需要联网访问在线题库后才能使用");
        return;
      }
      const key = getSharedKey();
      if (key.length < 6) {
        config.showToast?.("请先前往首页设置云同步口令");
        return;
      }

      resetClearConfirm();

      const q = currentCtx.q;
      const info = buildQuestionPayload(currentCtx);
      const thread = getThread(q.id);
      const includeQuestionContext = !thread.interactionId || thread.spoilerFreeAtStart !== info.spoilerFree;
      if (includeQuestionContext) {
        thread.spoilerFreeAtStart = info.spoilerFree;
      }

      const skipClearComposer = !!(opts && opts.skipClearComposer);
      const requestModel = (opts && resolveModelId(opts.model)) || selectedModel;
      const requestAttachments = opts && Array.isArray(opts.attachments)
        ? cloneAttachments(opts.attachments)
        : (skipClearComposer ? [] : cloneAttachments(pendingAttachments));
      const sentAttachments = requestAttachments.map(a => ({ mimeType: a.mimeType, data: a.data }));
      const retryPayload = {
        prompt,
        attachments: cloneAttachments(requestAttachments),
        model: requestModel,
      };

      if (!skipClearComposer) {
        pendingAttachments = [];
        renderAttachments();
        const inputEl = container.querySelector("#aiPromptInput");
        if (inputEl) inputEl.value = "";
        thread.draftText = "";
        thread.draftAttachments = [];
      }

      const canReuseAssistant =
        opts &&
        typeof opts.retryAssistantIdx === "number" &&
        opts.retryAssistantIdx === thread.messages.length - 1 &&
        thread.messages[opts.retryAssistantIdx]?.role === "assistant";

      let assistantMsg;
      let assistantIdx;
      if (canReuseAssistant) {
        assistantIdx = opts.retryAssistantIdx;
        assistantMsg = thread.messages[assistantIdx];
        assistantMsg.text = "";
        assistantMsg.model = requestModel;
        assistantMsg.streaming = true;
        assistantMsg.truncated = false;
        assistantMsg.failed = false;
        assistantMsg.aborted = false;
        assistantMsg.error = "";
        assistantMsg.errorStatus = 0;
        assistantMsg.errorCode = "";
        assistantMsg.retryPayload = retryPayload;
      } else {
        thread.messages.push({ role: "user", text: prompt, attachmentsCount: sentAttachments.length });
        assistantMsg = {
          role: "assistant",
          text: "",
          model: requestModel,
          streaming: true,
          truncated: false,
          failed: false,
          aborted: false,
          error: "",
          errorStatus: 0,
          errorCode: "",
          retryPayload,
        };
        assistantIdx = thread.messages.push(assistantMsg) - 1;
      }

      thread.revision++;
      streaming = true;
      updateSendButton();
      const messagesWrap = container.querySelector("#aiMessages");
      if (messagesWrap) messagesWrap.setAttribute("aria-busy", "true");
      renderMessages();
      window.LiveAnnouncer?.announce("正在思考并解析当前题目…", "polite");

      const controller = new AbortController();
      activeController = controller;

      try {
        const res = await fetch("/api/ai", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Sync-Key": key,
          },
          body: JSON.stringify({
            course,
            language: currentCtx.language || "zh",
            model: requestModel,
            spoilerFree: info.spoilerFree,
            prompt,
            previousInteractionId: thread.interactionId || undefined,
            includeQuestionContext,
            includePageImages: !thread.interactionId,
            question: info.payload,
            attachments: sentAttachments,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          const errCode = typeof errJson.code === "string" ? errJson.code : "";
          if (res.status === 429) {
            const headerSec = Number(res.headers.get("Retry-After") || 0);
            const bodySec = Number(errJson.retryAfter || 0);
            const rawSec = headerSec > 0 ? headerSec : (bodySec > 0 ? bodySec : 15);
            const clampedSec = Math.min(Math.max(Math.ceil(rawSec), 2), 600);
            applyCooldown(clampedSec * 1000);
            const baseMsg = errJson.error || `请求过于频繁（429），请 ${clampedSec} 秒后再试`;
            const rateErr = new Error(baseMsg.includes(String(clampedSec)) ? baseMsg : `${baseMsg}（建议等待约 ${clampedSec} 秒）`);
            rateErr.status = 429;
            rateErr.code = errCode || "rate_limited";
            throw rateErr;
          }
          const httpErr = new Error(errJson.error || `请求失败（HTTP ${res.status}）`);
          httpErr.status = res.status;
          httpErr.code = errCode;
          throw httpErr;
        }

        if (!res.body) {
          throw new Error("未收到流式响应");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const handleBlock = block => {
          const lines = block.split(/\r?\n/);
          let ev = "";
          const dataLines = [];
          for (const l of lines) {
            if (l.startsWith("event:")) ev = l.slice(6).trim();
            else if (l.startsWith("data:")) dataLines.push(l.slice(5).trimStart());
          }
          if (!dataLines.length) return;
          let parsed;
          try { parsed = JSON.parse(dataLines.join("\n")); } catch { return; }
          if (ev === "meta") {
            if (parsed.interactionId) thread.interactionId = parsed.interactionId;
            if (parsed.model) assistantMsg.model = parsed.model;
          } else if (ev === "delta" && typeof parsed.text === "string") {
            assistantMsg.text += parsed.text;
            scheduleStreamingUpdate(assistantIdx, assistantMsg);
          } else if (ev === "done") {
            if (parsed.interactionId) thread.interactionId = parsed.interactionId;
            if (parsed.truncated === true || parsed.status === "incomplete") {
              assistantMsg.truncated = true;
              if (!assistantMsg.error) {
                assistantMsg.error = "本次输出达到长度上限已提前结束，可点击下方「继续生成」接续回答。";
              }
            }
          } else if (ev === "error") {
            clearPendingStreamRender();
            assistantMsg.failed = true;
            assistantMsg.error = parsed.error || "生成中断";
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() || "";
          blocks.forEach(b => { if (b.trim()) handleBlock(b); });
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleBlock(buffer);
      } catch (err) {
        if (err && err.name === "AbortError") {
          assistantMsg.aborted = true;
          assistantMsg.failed = false;
          assistantMsg.error = "";
          assistantMsg.errorStatus = 0;
          assistantMsg.errorCode = "";
        } else {
          assistantMsg.failed = true;
          assistantMsg.aborted = false;
          assistantMsg.error = err?.message || "网络异常，请稍后重试";
          assistantMsg.errorStatus = typeof err?.status === "number" ? err.status : 0;
          assistantMsg.errorCode = typeof err?.code === "string" ? err.code : "";
        }
      } finally {
        clearPendingStreamRender();
        assistantMsg.streaming = false;
        thread.revision++;
        if (activeController === controller) {
          activeController = null;
          streaming = false;
        }
        applyCooldown(1500);
        renderMessages();
        updateSendButton();
        const messagesEl = container.querySelector("#aiMessages");
        if (messagesEl) messagesEl.setAttribute("aria-busy", "false");
        if (assistantMsg.error) {
          window.LiveAnnouncer?.announce(assistantMsg.error, "assertive");
        } else if (assistantMsg.aborted) {
          window.LiveAnnouncer?.announce(
            assistantMsg.text ? "已停止生成" : "已停止生成，尚未收到回复内容",
            "polite"
          );
        } else if (assistantMsg.text) {
          window.LiveAnnouncer?.announce("AI 助教已回复完成", "polite");
        }
      }
    }

    buildShell();
    container.addEventListener("keydown", event => {
      if (!overlayModalOpen || event.key === "Escape" || event.key === "Tab") return;
      event.stopPropagation();
    });
    viewport?.addEventListener("resize", updateSheetViewport);
    viewport?.addEventListener("scroll", updateSheetViewport);
    window.addEventListener("resize", () => {
      const hiddenByExam = !!(currentCtx && currentCtx.isExamActive);
      const showPanel = open && !hiddenByExam && !!(currentCtx && currentCtx.q);
      if (overlayLayout.matches) {
        clearDesktopCloseTransition(document.querySelector(".workspace"));
      }
      reconcileBackdrop(showPanel);
      reconcileOverlayModal(showPanel);
      updateSheetViewport();
    });

    onKatexReady(() => {
      katexGeneration++;
      if (open && currentCtx && currentCtx.q && !streaming) {
        renderMessages();
      }
    });

    function close(opts) {
      if (!open) return;
      const restoreFocus = Boolean(opts && opts.restoreFocus);
      const wasOverlay = overlayModalOpen;
      resetClearConfirm();
      open = false;
      renderVisibility({ restoreFocus });
      if (restoreFocus && !wasOverlay && !overlayLayout.matches) {
        if (window.FocusManager && typeof window.FocusManager.restoreTriggerFocus === "function") {
          window.FocusManager.restoreTriggerFocus(toggleBtn);
        } else if (toggleBtn && typeof toggleBtn.focus === "function") {
          toggleBtn.focus({ preventScroll: true });
        }
      }
    }

    return {
      toggle() {
        open = !open;
        if (!open) resetClearConfirm();
        renderVisibility();
        if (open && !container.classList.contains("hidden") && !overlayLayout.matches) {
          focusPanelEntry();
        }
      },
      close,
      isOpen() {
        return open && !container.classList.contains("hidden");
      },
      syncContext() {
        const nextCtx = config.getContext ? config.getContext() : null;
        const prevId = currentCtx?.q?.id;
        const nextId = nextCtx?.q?.id;
        const sameQuestion = !!(prevId && nextId && prevId === nextId);
        if (prevId && prevId !== nextId) {
          saveDraftForQuestion(prevId);
          resetClearConfirm();
          if (streaming) {
            stopStreaming();
          }
        }
        currentCtx = nextCtx;
        if (!sameQuestion) {
          loadDraftForQuestion(nextId);
        }
        renderVisibility({ skipMessages: streaming && sameQuestion });
      },
    };
  }

  window.QuizAiTutor = {
    mount,
    getModelLabel,
    htmlToReadableText,
    renderMarkdown: renderSafeMarkdown,
    createIncrementalRenderer: createIncrementalMarkdownRenderer,
    ensureKatexLoaded,
    onKatexReady,
  };
})();
