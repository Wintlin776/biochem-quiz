/* Unified Study Export Serializer (DOM-based, scientific-notation & table safe) */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.StudyExport = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function () {
  "use strict";

  const KNOWN_HTML_TAGS = new Set([
    "a", "b", "br", "code", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
    "hr", "i", "li", "ol", "p", "pre", "span", "strong", "sub", "sup",
    "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
  ]);

  const VOID_TAGS = new Set(["br", "hr"]);

  const HTML_NAMED_ENTITIES = {
    nbsp: " ",
    lt: "<",
    gt: ">",
    quot: "\"",
    apos: "'",
    amp: "&",
    times: "×",
    minus: "−",
    plusmn: "±",
    le: "≤",
    ge: "≥",
    alpha: "α",
    beta: "β",
    gamma: "γ",
    delta: "δ",
  };

  const UNICODE_SUB_MAP = {
    "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
    "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
    "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎",
    "a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ", "k": "ₖ",
    "l": "ₗ", "m": "ₘ", "n": "ₙ", "o": "ₒ", "p": "ₚ", "r": "ᵣ",
    "s": "ₛ", "t": "ₜ", "u": "ᵤ", "v": "ᵥ", "x": "ₓ",
  };

  const UNICODE_SUP_MAP = {
    "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
    "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
    "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
    "a": "ᵃ", "b": "ᵇ", "c": "ᶜ", "d": "ᵈ", "e": "ᵉ", "f": "ᶠ",
    "g": "ᵍ", "h": "ʰ", "i": "ⁱ", "j": "ʲ", "k": "ᵏ", "l": "ˡ",
    "m": "ᵐ", "n": "ⁿ", "o": "ᵒ", "p": "ᵖ", "r": "ʳ", "s": "ˢ",
    "t": "ᵗ", "u": "ᵘ", "v": "ᵛ", "w": "ʷ", "x": "ˣ", "y": "ʸ", "z": "ᶻ",
  };

  function escapeHtmlText(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function decodeHtmlEntities(str) {
    return String(str || "").replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, ent) => {
      if (ent[0] === "#") {
        const code = ent[1] === "x" || ent[1] === "X"
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, ent)
        ? HTML_NAMED_ENTITIES[ent]
        : match;
    });
  }

  function toUnicodeScript(text, map) {
    const raw = String(text || "");
    if (!raw) return null;
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (!Object.prototype.hasOwnProperty.call(map, ch)) {
        return null;
      }
      out += map[ch];
    }
    return out;
  }

  function isAsciiLetter(code) {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  }

  function isTagNameChar(code) {
    return isAsciiLetter(code) || (code >= 48 && code <= 57);
  }

  /**
   * Protects raw angle brackets like `<10kD`, `< 4.7`, `pH<pI` before HTML
   * parsing so that only recognized HTML tags are treated as markup.
   */
  function protectRawAngleBrackets(input) {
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
        while (j < len && isTagNameChar(str.charCodeAt(j))) j++;
        const tagName = str.slice(nameStart, j).toLowerCase();
        const nextChar = j < len ? str[j] : "";
        const validBoundary = nextChar === ">" || nextChar === "/" || nextChar === " " || nextChar === "\t" || nextChar === "\n";
        if (tagName && KNOWN_HTML_TAGS.has(tagName) && validBoundary) {
          const closeIdx = str.indexOf(">", j);
          if (closeIdx !== -1) {
            out += str.slice(i, closeIdx + 1);
            i = closeIdx + 1;
            continue;
          }
        }
        out += "&lt;";
        i++;
        continue;
      }
      out += str[i];
      i++;
    }
    return out;
  }

  /**
   * Lightweight balanced-tag parser used only when `document` is unavailable
   * (e.g. Node.js unit tests). Mirrors DOM Node structure (`nodeType`, `tagName`,
   * `textContent`, `childNodes`, `getAttribute`).
   */
  function parseHtmlFallback(safeHtml) {
    const root = { nodeType: 11, childNodes: [] };
    const stack = [root];
    let i = 0;
    const len = safeHtml.length;

    function pushText(rawText) {
      if (!rawText) return;
      stack[stack.length - 1].childNodes.push({
        nodeType: 3,
        textContent: decodeHtmlEntities(rawText),
      });
    }

    while (i < len) {
      const lt = safeHtml.indexOf("<", i);
      if (lt === -1) {
        pushText(safeHtml.slice(i));
        break;
      }
      if (lt > i) pushText(safeHtml.slice(i, lt));
      const gt = safeHtml.indexOf(">", lt + 1);
      if (gt === -1) {
        pushText(safeHtml.slice(lt));
        break;
      }
      const token = safeHtml.slice(lt + 1, gt).trim();
      if (!token) {
        i = gt + 1;
        continue;
      }
      if (token[0] === "/") {
        const closeName = token.slice(1).trim().toUpperCase();
        for (let s = stack.length - 1; s >= 1; s--) {
          if (stack[s].tagName === closeName) {
            stack.length = s;
            break;
          }
        }
        i = gt + 1;
        continue;
      }
      const selfClosing = token.endsWith("/");
      const body = selfClosing ? token.slice(0, -1).trim() : token;
      const spaceIdx = body.search(/\s/);
      const rawTag = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
      const attrStr = spaceIdx === -1 ? "" : body.slice(spaceIdx + 1);
      const attrs = Object.create(null);
      const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        attrs[am[1].toLowerCase()] = decodeHtmlEntities(am[2] ?? am[3] ?? am[4] ?? "");
      }
      const el = {
        nodeType: 1,
        tagName: rawTag.toUpperCase(),
        childNodes: [],
        getAttribute(name) {
          const key = String(name || "").toLowerCase();
          return Object.prototype.hasOwnProperty.call(attrs, key) ? attrs[key] : null;
        },
      };
      stack[stack.length - 1].childNodes.push(el);
      if (!selfClosing && !VOID_TAGS.has(rawTag)) {
        stack.push(el);
      }
      i = gt + 1;
    }
    return root.childNodes;
  }

  function parseHtmlToNodes(input) {
    const raw = String(input || "");
    if (!raw) return [];
    const safeHtml = protectRawAngleBrackets(raw);
    if (typeof document !== "undefined" && document && typeof document.createElement === "function") {
      const tpl = document.createElement("template");
      tpl.innerHTML = safeHtml;
      if (tpl.content && tpl.content.childNodes) {
        return Array.from(tpl.content.childNodes);
      }
    }
    return parseHtmlFallback(safeHtml);
  }

  function getElementClasses(node) {
    const cls = typeof node.getAttribute === "function" ? (node.getAttribute("class") || "") : "";
    return cls.split(/\s+/).filter(Boolean);
  }

  function getPlainTextOfNodes(nodes) {
    let out = "";
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.nodeType === 3) {
        out += n.textContent || "";
      } else if (n.nodeType === 1) {
        out += getPlainTextOfNodes(Array.from(n.childNodes || []));
      }
    }
    return out;
  }

  function extractTableRows(tableNode) {
    const rows = [];
    function walk(node) {
      const children = Array.from(node.childNodes || []);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType !== 1) continue;
        const tag = child.tagName.toUpperCase();
        if (tag === "TR") {
          const cells = Array.from(child.childNodes || []).filter(
            c => c.nodeType === 1 && (c.tagName.toUpperCase() === "TH" || c.tagName.toUpperCase() === "TD")
          );
          if (cells.length) rows.push(cells);
        } else if (tag === "THEAD" || tag === "TBODY" || tag === "TFOOT") {
          walk(child);
        }
      }
    }
    walk(tableNode);
    return rows;
  }

  function serializeNodesToMarkdown(nodes, options) {
    const scientificMode = options?.scientificMode || "html";
    let out = "";

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.nodeType === 3) {
        out += node.textContent || "";
        continue;
      }
      if (node.nodeType !== 1) continue;

      const tag = node.tagName.toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") continue;
      if (tag === "BR") {
        out += "\n";
        continue;
      }

      const children = Array.from(node.childNodes || []);

      if (tag === "SPAN") {
        const classes = getElementClasses(node);
        if (classes.includes("frac")) {
          const numNode = children.find(c => c.nodeType === 1 && getElementClasses(c).includes("num"));
          const denNode = children.find(c => c.nodeType === 1 && getElementClasses(c).includes("den"));
          if (numNode && denNode) {
            const numMd = serializeNodesToMarkdown(Array.from(numNode.childNodes || []), options).trim();
            const denMd = serializeNodesToMarkdown(Array.from(denNode.childNodes || []), options).trim();
            out += `(${numMd}) / (${denMd})`;
            continue;
          }
        }
        out += serializeNodesToMarkdown(children, options);
        continue;
      }

      if (tag === "SUB" || tag === "SUP") {
        const low = tag.toLowerCase();
        if (scientificMode === "unicode") {
          const plain = getPlainTextOfNodes(children);
          const converted = toUnicodeScript(plain, tag === "SUB" ? UNICODE_SUB_MAP : UNICODE_SUP_MAP);
          if (converted !== null) {
            out += converted;
            continue;
          }
        }
        const inner = serializeNodesToMarkdown(children, options);
        out += `<${low}>${inner}</${low}>`;
        continue;
      }

      if (tag === "TABLE") {
        const rows = extractTableRows(node);
        if (rows.length) {
          const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
          const formatCell = cell => serializeNodesToMarkdown(Array.from(cell.childNodes || []), options)
            .replace(/\r\n?/g, "\n")
            .replace(/\n+/g, "<br>")
            .replace(/\\/g, "\\\\")
            .replace(/\|/g, "\\|")
            .replace(/[ \t]{2,}/g, " ")
            .trim();
          const padRow = cells => {
            const vals = cells.map(formatCell);
            while (vals.length < colCount) vals.push("");
            return `| ${vals.join(" | ")} |`;
          };
          const mdLines = [
            padRow(rows[0]),
            `| ${Array(colCount).fill("---").join(" | ")} |`,
            ...rows.slice(1).map(padRow),
          ];
          out += `\n\n${mdLines.join("\n")}\n\n`;
        }
        continue;
      }

      if (tag === "STRONG" || tag === "B") {
        const inner = serializeNodesToMarkdown(children, options).trim();
        if (inner) out += `**${inner}**`;
        continue;
      }

      if (tag === "OL" || tag === "UL") {
        const items = children.filter(c => c.nodeType === 1 && c.tagName.toUpperCase() === "LI");
        if (items.length) {
          const listLines = items.map((li, idx) => {
            const prefix = tag === "OL" ? `${idx + 1}. ` : "- ";
            const body = serializeNodesToMarkdown(Array.from(li.childNodes || []), options)
              .replace(/\r\n?/g, "\n")
              .replace(/\n+/g, " ")
              .trim();
            return `${prefix}${body}`;
          });
          out += `\n${listLines.join("\n")}\n`;
        }
        continue;
      }

      if (tag === "P" || tag === "DIV" || tag === "LI" || /^H[1-6]$/.test(tag)) {
        const inner = serializeNodesToMarkdown(children, options);
        out += `${inner}\n`;
        continue;
      }

      out += serializeNodesToMarkdown(children, options);
    }

    return out;
  }

  function serializeNodesToAnkiHtml(nodes, options) {
    const scientificMode = options?.scientificMode || "html";
    let out = "";

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.nodeType === 3) {
        out += escapeHtmlText(node.textContent || "");
        continue;
      }
      if (node.nodeType !== 1) continue;

      const tag = node.tagName.toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") continue;
      if (tag === "BR") {
        out += "<br>";
        continue;
      }

      const children = Array.from(node.childNodes || []);

      if (tag === "SPAN") {
        const classes = getElementClasses(node);
        if (classes.includes("frac")) {
          const numNode = children.find(c => c.nodeType === 1 && getElementClasses(c).includes("num"));
          const denNode = children.find(c => c.nodeType === 1 && getElementClasses(c).includes("den"));
          if (numNode && denNode) {
            const numHtml = serializeNodesToAnkiHtml(Array.from(numNode.childNodes || []), options).trim();
            const denHtml = serializeNodesToAnkiHtml(Array.from(denNode.childNodes || []), options).trim();
            out += `(${numHtml}) / (${denHtml})`;
            continue;
          }
        }
        out += serializeNodesToAnkiHtml(children, options);
        continue;
      }

      if (tag === "SUB" || tag === "SUP") {
        const low = tag.toLowerCase();
        if (scientificMode === "unicode") {
          const plain = getPlainTextOfNodes(children);
          const converted = toUnicodeScript(plain, tag === "SUB" ? UNICODE_SUB_MAP : UNICODE_SUP_MAP);
          if (converted !== null) {
            out += escapeHtmlText(converted);
            continue;
          }
        }
        const inner = serializeNodesToAnkiHtml(children, options);
        out += `<${low}>${inner}</${low}>`;
        continue;
      }

      if (tag === "TABLE") {
        const rows = extractTableRows(node);
        if (rows.length) {
          const buildRowHtml = cells => {
            const cellHtml = cells.map(cell => {
              const cellTag = cell.tagName.toUpperCase() === "TH" ? "th" : "td";
              const inner = serializeNodesToAnkiHtml(Array.from(cell.childNodes || []), options)
                .replace(/\t+/g, " ")
                .replace(/\r\n|\r|\n/g, "<br>")
                .trim();
              return `<${cellTag}>${inner}</${cellTag}>`;
            }).join("");
            return `<tr>${cellHtml}</tr>`;
          };
          const firstRowIsHeader = rows[0].every(c => c.tagName.toUpperCase() === "TH");
          if (firstRowIsHeader && rows.length > 1) {
            out += `<table><thead>${buildRowHtml(rows[0])}</thead><tbody>${rows.slice(1).map(buildRowHtml).join("")}</tbody></table>`;
          } else {
            out += `<table><tbody>${rows.map(buildRowHtml).join("")}</tbody></table>`;
          }
        }
        continue;
      }

      if (tag === "STRONG" || tag === "B") {
        const inner = serializeNodesToAnkiHtml(children, options);
        if (inner) out += `<b>${inner}</b>`;
        continue;
      }

      if (tag === "EM" || tag === "I") {
        const inner = serializeNodesToAnkiHtml(children, options);
        if (inner) out += `<i>${inner}</i>`;
        continue;
      }

      if (tag === "OL" || tag === "UL") {
        const items = children.filter(c => c.nodeType === 1 && c.tagName.toUpperCase() === "LI");
        if (items.length) {
          const listHtml = items.map((li, idx) => {
            const prefix = tag === "OL" ? `${idx + 1}. ` : "• ";
            const body = serializeNodesToAnkiHtml(Array.from(li.childNodes || []), options).trim();
            return `${prefix}${body}`;
          }).join("<br>");
          out += `<br>${listHtml}<br>`;
        }
        continue;
      }

      if (tag === "P" || tag === "DIV" || tag === "LI" || /^H[1-6]$/.test(tag)) {
        const inner = serializeNodesToAnkiHtml(children, options);
        out += `${inner}<br>`;
        continue;
      }

      out += serializeNodesToAnkiHtml(children, options);
    }

    return out;
  }

  function htmlToMarkdown(html, options) {
    const nodes = parseHtmlToNodes(html);
    if (!nodes.length) return "";
    return serializeNodesToMarkdown(nodes, options)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function htmlToAnkiHtml(html, options) {
    const nodes = parseHtmlToNodes(html);
    if (!nodes.length) return "";
    return serializeNodesToAnkiHtml(nodes, options)
      .replace(/\t+/g, " ")
      .replace(/\r\n|\r|\n/g, "<br>")
      .replace(/(?:<br>){3,}/g, "<br><br>")
      .replace(/^(?:<br>)+|(?:<br>)+$/g, "")
      .trim();
  }

  function formatBilingualField(zh, en, formatter, opts) {
    const zhText = formatter(zh, opts);
    const enText = typeof en === "string" && en.trim() ? formatter(en, opts) : "";
    const bilingual = Boolean(opts?.bilingual);
    const language = opts?.language || "zh";
    const sep = opts?.separator || "\n";
    if (!bilingual || !enText) return zhText;
    if (language === "en") return enText;
    if (language === "both") return zhText ? `${zhText}${sep}${enText}` : enText;
    return zhText || enText;
  }

  function serializeQuestionMarkdown(q, rec, opts) {
    const o = opts || {};
    const getTypeLabel = typeof o.getQuestionTypeLabel === "function"
      ? o.getQuestionTypeLabel
      : (item => item.subType || "主观题");
    const fieldOpts = {
      scientificMode: o.scientificMode || "html",
      bilingual: Boolean(o.bilingual),
      language: o.language || "zh",
      separator: "\n",
    };

    const lines = [`### 第 ${q.num} 题（${getTypeLabel(q)}）`, ""];
    if (q.groupPrompt) {
      const promptMd = htmlToMarkdown(q.groupPrompt, fieldOpts).replace(/\n/g, "\n> ");
      if (promptMd) lines.push(`> ${promptMd}`, "");
    }
    lines.push(formatBilingualField(q.stem, q.stemEn, htmlToMarkdown, fieldOpts), "");

    if (q.type === "mcq" && q.options) {
      Object.keys(q.options).sort().forEach(k => {
        const optMd = formatBilingualField(q.options[k], q.optionsEn?.[k], htmlToMarkdown, fieldOpts)
          .replace(/\n/g, " ");
        lines.push(`- **${k}.** ${optMd}`);
      });
      lines.push("");
    }

    const ansMd = q.type === "mcq"
      ? String(q.answer || "")
      : formatBilingualField(q.answer, q.answerEn, htmlToMarkdown, fieldOpts);
    if (ansMd.includes("\n| ")) {
      lines.push("**参考答案**：", "", ansMd, "");
    } else {
      lines.push(`**参考答案**：${ansMd}`, "");
    }

    const expMd = formatBilingualField(q.explanation, q.explanationEn, htmlToMarkdown, fieldOpts);
    if (expMd) {
      if (expMd.includes("\n| ")) {
        lines.push("**考点解析**：", "", expMd, "");
      } else {
        lines.push(`**考点解析**：${expMd}`, "");
      }
    }

    const noteText = (rec && typeof rec.note === "string" ? rec.note : "").trim();
    if (noteText) {
      const noteMd = htmlToMarkdown(noteText, fieldOpts);
      if (noteMd) lines.push("**个人笔记**：", "", noteMd, "");
    }

    return lines.join("\n").trim();
  }

  function buildMarkdownDocument(questions, getRec, opts) {
    if (!Array.isArray(questions) || !questions.length) return "";
    const o = opts || {};
    const stamp = o.stamp || new Date().toISOString().slice(0, 10);
    const title = o.courseTitle || "医学题库";
    const scopeLabel = o.scopeLabel || "学习资料";
    const chapterMap = o.chapterMap instanceof Map ? o.chapterMap : new Map();

    const byChapter = new Map();
    questions.forEach(q => {
      if (!byChapter.has(q.chapter)) byChapter.set(q.chapter, []);
      byChapter.get(q.chapter).push(q);
    });
    const chapterOrder = Array.from(byChapter.keys()).sort((a, b) => a - b);

    const lines = [
      `# ${title} · ${scopeLabel}`,
      "",
      `> 导出日期：${stamp} · 共 ${questions.length} 题`,
      "",
    ];

    chapterOrder.forEach(chNum => {
      const ch = chapterMap.get(chNum);
      lines.push(`## ${ch ? ch.title : `第 ${chNum} 章`}`, "");
      byChapter.get(chNum).forEach(q => {
        const rec = typeof getRec === "function" ? getRec(q.id) : null;
        lines.push(serializeQuestionMarkdown(q, rec, o), "", "---", "");
      });
    });

    return lines.join("\n");
  }

  function serializeQuestionAnkiRow(q, rec, opts) {
    const o = opts || {};
    const getTypeLabel = typeof o.getQuestionTypeLabel === "function"
      ? o.getQuestionTypeLabel
      : (item => item.subType || "主观题");
    const chapterMap = o.chapterMap instanceof Map ? o.chapterMap : new Map();
    const courseId = o.courseId || "course";
    const fileTag = o.fileTag || "notes";
    const fieldOpts = {
      scientificMode: o.scientificMode || "html",
      bilingual: Boolean(o.bilingual),
      language: o.language || "zh",
      separator: "<br>",
    };

    const ch = chapterMap.get(q.chapter);
    const chLabel = ch ? ch.title : `第 ${q.chapter} 章`;

    const frontParts = [escapeHtmlText(`[${chLabel} · ${getTypeLabel(q)} 第${q.num}题]`)];
    if (q.groupPrompt) {
      const promptHtml = htmlToAnkiHtml(q.groupPrompt, fieldOpts);
      if (promptHtml) frontParts.push(promptHtml);
    }
    frontParts.push(formatBilingualField(q.stem, q.stemEn, htmlToAnkiHtml, fieldOpts));

    if (q.type === "mcq" && q.options) {
      const optLines = Object.keys(q.options).sort().map(k => {
        const optHtml = formatBilingualField(q.options[k], q.optionsEn?.[k], htmlToAnkiHtml, fieldOpts);
        return `${escapeHtmlText(k)}. ${optHtml}`;
      });
      frontParts.push(optLines.join("<br>"));
    }

    const ansHtml = q.type === "mcq"
      ? escapeHtmlText(String(q.answer || ""))
      : formatBilingualField(q.answer, q.answerEn, htmlToAnkiHtml, fieldOpts);
    const backParts = [`<b>答案：</b>${ansHtml}`];

    const expHtml = formatBilingualField(q.explanation, q.explanationEn, htmlToAnkiHtml, fieldOpts);
    if (expHtml) backParts.push(`<b>解析：</b>${expHtml}`);

    const noteText = (rec && typeof rec.note === "string" ? rec.note : "").trim();
    if (noteText) {
      const noteHtml = htmlToAnkiHtml(noteText, fieldOpts);
      backParts.push(`<b>个人笔记：</b><br>${noteHtml}`);
    }

    const cleanTag = s => String(s || "").replace(/\s+/g, "_").replace(/\t/g, "");
    const tags = [courseId, `ch${q.chapter}`, q.subType || q.type, fileTag]
      .map(cleanTag)
      .filter(Boolean)
      .join(" ");

    const frontHtml = frontParts.filter(Boolean).join("<br>").replace(/\t+/g, " ").replace(/\r\n|\r|\n/g, "<br>");
    const backHtml = backParts.filter(Boolean).join("<br><br>").replace(/\t+/g, " ").replace(/\r\n|\r|\n/g, "<br>");
    const tsvLine = [frontHtml, backHtml, tags].join("\t");

    return { frontHtml, backHtml, tags, tsvLine };
  }

  function buildAnkiTsvDocument(questions, getRec, opts) {
    if (!Array.isArray(questions) || !questions.length) return "";
    const rows = questions.map(q => {
      const rec = typeof getRec === "function" ? getRec(q.id) : null;
      return serializeQuestionAnkiRow(q, rec, opts).tsvLine;
    });
    return ["#separator:tab", "#html:true", ...rows].join("\n");
  }

  function filterExportableQuestions(list, scope, getRec, predicates) {
    const source = Array.isArray(list) ? list : [];
    const preds = predicates || {};
    const isExcluded = typeof preds.isExcluded === "function" ? preds.isExcluded : (() => false);
    const isActiveWrong = typeof preds.isActiveWrong === "function"
      ? preds.isActiveWrong
      : (r => Boolean(r && (r.status === "wrong" || r.status === "unmastered") && !r.wrongResolved));

    const active = [];
    let skippedCount = 0;
    for (let i = 0; i < source.length; i++) {
      const q = source[i];
      if (!q || isExcluded(q)) {
        skippedCount++;
        continue;
      }
      const rec = typeof getRec === "function" ? getRec(q.id) : null;
      let keep = false;
      if (scope === "notes") {
        keep = Boolean(rec && typeof rec.note === "string" && rec.note.trim());
      } else if (scope === "wrong") {
        keep = Boolean(rec && isActiveWrong(rec));
      } else if (scope === "bookmark") {
        keep = Boolean(rec && rec.bookmarked);
      } else if (typeof scope === "string" && scope.startsWith("tag:")) {
        const tagName = scope.slice(4);
        keep = Boolean(tagName && rec && Array.isArray(rec.tags) && rec.tags.includes(tagName));
      } else if (scope === "sharedSet") {
        keep = preds.sharedSetIds instanceof Set ? preds.sharedSetIds.has(q.id) : true;
      } else {
        keep = true;
      }
      if (keep) active.push(q);
      else skippedCount++;
    }
    return { active, skippedCount };
  }

  return {
    escapeHtmlText,
    decodeHtmlEntities,
    toUnicodeScript,
    protectRawAngleBrackets,
    parseHtmlToNodes,
    htmlToMarkdown,
    htmlToAnkiHtml,
    serializeQuestionMarkdown,
    buildMarkdownDocument,
    serializeQuestionAnkiRow,
    buildAnkiTsvDocument,
    filterExportableQuestions,
  };
});
