import assert from "node:assert/strict";

export function extractFnBySig(src, sig) {
  const start = src.indexOf(sig);
  assert(start >= 0, `Could not find ${sig}`);
  const parenStart = src.indexOf("(", start);
  let paramEnd = start;
  if (parenStart >= 0) {
    let parenDepth = 0;
    paramEnd = parenStart;
    for (let i = parenStart; i < src.length; i++) {
      if (src[i] === "(") parenDepth++;
      else if (src[i] === ")") {
        parenDepth--;
        if (parenDepth === 0) {
          paramEnd = i;
          break;
        }
      }
    }
  }
  const braceStart = src.indexOf("{", paramEnd);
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

export function extractFunctionSource(src, name) {
  return extractFnBySig(src, `function ${name}(`);
}

export function extractAsyncFunctionSource(src, name) {
  return extractFnBySig(src, `async function ${name}(`);
}
