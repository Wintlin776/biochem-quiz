#!/usr/bin/env node
/**
 * Static & cascade verification for theme design tokens in shared.css and styles.css:
 * - shared.css defines dark theme declarations once in `:root, html[data-theme="dark"]`
 *   with no duplicate standalone `html[data-theme="dark"]` palette block
 * - shared.css keeps `:root` strictly for theme-independent tokens and orders
 *   `light`, `paper`, `mint`, and `midnight` blocks after `:root, html[data-theme="dark"]`
 * - styles.css contains zero `--rail-bg` declarations on `:root` or the 5 deduplicated
 *   base themes (`dark`, `light`, `paper`, `mint`, `midnight`), while preserving any
 *   extended theme `--rail-bg` overrides
 * - styles.css keeps `:root` strictly for theme-independent layout tokens, aligns
 *   `:root, html[data-theme="dark"]` with the dark default, and moves light quiz tokens
 *   into an explicit `html[data-theme="light"]` block
 * - Unset `data-theme` resolves to identical tokens as `data-theme="dark"` across
 *   both `shared.css` and `styles.css`
 * - Any extended themes present in `shared.css` / `styles.css` are dynamically discovered
 *   and verified for rule ordering and actual computed cascade values (including `--rail-bg`)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ROOT = new URL("../", import.meta.url);
const sharedCss = readFileSync(new URL("shared.css", ROOT), "utf8");
const stylesCss = readFileSync(new URL("styles.css", ROOT), "utf8");

const BASE_THEMES = new Set(["dark", "light", "paper", "mint", "midnight"]);
const THEME_SELECTOR_RE = /^html\[data-theme="([a-z0-9_-]+)"\]$/i;

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractThemeName(selector) {
  const match = THEME_SELECTOR_RE.exec(selector);
  return match ? match[1] : null;
}

function parseDeclarations(body, checkDuplicates = false) {
  const decls = new Map();
  const order = [];
  for (const part of body.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;
    const prop = trimmed.slice(0, colonIdx).trim();
    const value = trimmed.slice(colonIdx + 1).trim();
    if (checkDuplicates) {
      assert.ok(!decls.has(prop), `Duplicate declaration "${prop}" inside the same CSS theme rule block`);
    }
    decls.set(prop, value);
    order.push(prop);
  }
  return { decls, order };
}

function isThemeRootRule(rule) {
  return (
    rule.selectors.length > 0 &&
    rule.selectors.every(s => s === ":root" || THEME_SELECTOR_RE.test(s))
  );
}

function parseTopLevelRules(css) {
  const clean = stripComments(css);
  const rules = [];
  let i = 0;
  const len = clean.length;

  while (i < len) {
    while (i < len && /\s/.test(clean[i])) i++;
    if (i >= len) break;

    const start = i;
    let braceIdx = -1;
    let semiIdx = -1;
    while (i < len) {
      const ch = clean[i];
      if (ch === "{") {
        braceIdx = i;
        break;
      }
      if (ch === ";") {
        semiIdx = i;
        break;
      }
      i++;
    }

    if (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) {
      i = semiIdx + 1;
      continue;
    }
    if (braceIdx === -1) break;

    const prelude = clean.slice(start, braceIdx).trim();
    let depth = 1;
    let j = braceIdx + 1;
    while (j < len && depth > 0) {
      if (clean[j] === "{") depth++;
      else if (clean[j] === "}") depth--;
      j++;
    }
    const body = clean.slice(braceIdx + 1, j - 1);
    i = j;

    if (prelude.startsWith("@")) continue;

    const selectors = prelude
      .split(",")
      .map(s => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const { decls } = parseDeclarations(body, isThemeRootRule({ selectors }));
    rules.push({
      index: rules.length,
      selectors,
      selectorKey: selectors.join(", "),
      decls,
    });
  }
  return rules;
}

function resolveCascade(ruleLists, theme) {
  // Specificity: :root -> 10, html[data-theme="..."] -> 11
  const resolved = new Map();
  let order = 0;
  for (const rules of ruleLists) {
    for (const rule of rules) {
      if (!isThemeRootRule(rule)) continue;
      let bestSpec = -1;
      for (const sel of rule.selectors) {
        if (sel === ":root") {
          bestSpec = Math.max(bestSpec, 10);
        } else if (theme && sel === `html[data-theme="${theme}"]`) {
          bestSpec = Math.max(bestSpec, 11);
        }
      }
      if (bestSpec < 0) continue;
      order++;
      for (const [prop, value] of rule.decls.entries()) {
        const prev = resolved.get(prop);
        if (!prev || bestSpec > prev.spec || (bestSpec === prev.spec && order >= prev.order)) {
          resolved.set(prop, { value, spec: bestSpec, order });
        }
      }
    }
  }
  const out = {};
  for (const [prop, entry] of resolved.entries()) {
    out[prop] = entry.value;
  }
  return out;
}

function resolveVarValue(resolvedMap, rawValue, seen = new Set()) {
  if (typeof rawValue !== "string") return rawValue;
  return rawValue.replace(/var\(\s*(--[a-z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/gi, (full, varName, fallback) => {
    if (seen.has(varName)) return full;
    if (Object.prototype.hasOwnProperty.call(resolvedMap, varName)) {
      const nextSeen = new Set(seen);
      nextSeen.add(varName);
      return resolveVarValue(resolvedMap, resolvedMap[varName], nextSeen);
    }
    if (fallback !== undefined) {
      return resolveVarValue(resolvedMap, fallback.trim(), seen);
    }
    return full;
  });
}

function assertBaseThemesHaveNoStylesRailBg(stylesRules) {
  for (const rule of stylesRules) {
    if (!isThemeRootRule(rule)) continue;
    if (!rule.decls.has("--rail-bg")) continue;
    const offendingBaseSelectors = rule.selectors.filter(sel => {
      if (sel === ":root") return true;
      const themeName = extractThemeName(sel);
      return themeName !== null && BASE_THEMES.has(themeName);
    });
    assert.equal(
      offendingBaseSelectors.length,
      0,
      `styles.css must not declare --rail-bg for deduplicated base theme selector(s): ${offendingBaseSelectors.join(", ")}`
    );
  }
}

function collectThemeDecls(themeRules, theme) {
  const selector = `html[data-theme="${theme}"]`;
  const merged = new Map();
  const matchingRules = [];
  for (const rule of themeRules) {
    if (!rule.selectors.includes(selector)) continue;
    matchingRules.push(rule);
    for (const [prop, value] of rule.decls.entries()) {
      merged.set(prop, value);
    }
  }
  return { matchingRules, decls: merged };
}

function verifyExtendedThemes(sharedRules, stylesRules, sharedDarkIndex, stylesDarkIndex, darkRailBg) {
  const sharedThemeRules = sharedRules.filter(isThemeRootRule);
  const stylesThemeRules = stylesRules.filter(isThemeRootRule);

  const extendedSet = new Set();
  for (const rule of [...sharedThemeRules, ...stylesThemeRules]) {
    for (const sel of rule.selectors) {
      const themeName = extractThemeName(sel);
      if (themeName && !BASE_THEMES.has(themeName)) {
        extendedSet.add(themeName);
      }
    }
  }

  const extendedThemes = [...extendedSet].sort();
  for (const theme of extendedThemes) {
    const sharedInfo = collectThemeDecls(sharedThemeRules, theme);
    const stylesInfo = collectThemeDecls(stylesThemeRules, theme);

    for (const rule of sharedInfo.matchingRules) {
      assert.ok(
        rule.index > sharedDarkIndex,
        `shared.css html[data-theme="${theme}"] must appear after :root, html[data-theme="dark"]`
      );
    }
    for (const rule of stylesInfo.matchingRules) {
      assert.ok(
        rule.index > stylesDarkIndex,
        `styles.css html[data-theme="${theme}"] must appear after :root, html[data-theme="dark"]`
      );
    }

    const portalResolved = resolveCascade([sharedRules], theme);
    const quizResolved = resolveCascade([sharedRules, stylesRules], theme);

    // Every token declared for the extended theme in shared.css must resolve on portal pages
    for (const [prop, expectedVal] of sharedInfo.decls.entries()) {
      assert.equal(
        portalResolved[prop],
        expectedVal,
        `Portal cascade mismatch for extended theme "${theme}" property "${prop}"`
      );
    }

    // Every token declared for the extended theme in styles.css (including --rail-bg overrides)
    // must win as the actual resolved value on quiz pages
    for (const [prop, expectedVal] of stylesInfo.decls.entries()) {
      assert.equal(
        quizResolved[prop],
        expectedVal,
        `Quiz cascade mismatch for extended theme "${theme}" property "${prop}"`
      );
    }

    // Shared tokens not overridden by styles.css must remain intact on quiz pages
    for (const [prop, expectedVal] of sharedInfo.decls.entries()) {
      if (stylesInfo.decls.has(prop)) continue;
      assert.equal(
        quizResolved[prop],
        expectedVal,
        `Quiz cascade lost shared.css property "${prop}" for extended theme "${theme}"`
      );
    }

    // Explicitly check actual computed --rail-bg on both portal and quiz pages
    const expectedPortalRailRaw = sharedInfo.decls.get("--rail-bg") ?? darkRailBg;
    const expectedQuizRailRaw =
      stylesInfo.decls.get("--rail-bg") ?? sharedInfo.decls.get("--rail-bg") ?? darkRailBg;

    assert.equal(
      portalResolved["--rail-bg"],
      expectedPortalRailRaw,
      `Portal --rail-bg mismatch for extended theme "${theme}"`
    );
    assert.equal(
      quizResolved["--rail-bg"],
      expectedQuizRailRaw,
      `Quiz --rail-bg mismatch for extended theme "${theme}"`
    );

    const computedPortalRail = resolveVarValue(portalResolved, portalResolved["--rail-bg"]);
    const computedQuizRail = resolveVarValue(quizResolved, quizResolved["--rail-bg"]);
    assert.ok(
      computedPortalRail && !computedPortalRail.includes("var("),
      `Portal computed --rail-bg for extended theme "${theme}" has unresolved var(): ${computedPortalRail}`
    );
    assert.ok(
      computedQuizRail && !computedQuizRail.includes("var("),
      `Quiz computed --rail-bg for extended theme "${theme}" has unresolved var(): ${computedQuizRail}`
    );
  }

  return extendedThemes;
}

const sharedRules = parseTopLevelRules(sharedCss);
const stylesRules = parseTopLevelRules(stylesCss);

const sharedThemeRules = sharedRules.filter(isThemeRootRule);
const stylesThemeRules = stylesRules.filter(isThemeRootRule);

// 1. shared.css: `:root` only has theme-independent tokens; dark palette lives once in `:root, html[data-theme="dark"]`
const sharedRootOnly = sharedThemeRules.filter(r => r.selectorKey === ":root");
assert.equal(sharedRootOnly.length, 1, "shared.css should have exactly one standalone :root block for theme-independent tokens");
assert.ok(!sharedRootOnly[0].decls.has("color-scheme"), "shared.css standalone :root must not declare color-scheme");
assert.ok(!sharedRootOnly[0].decls.has("--bg"), "shared.css standalone :root must not declare --bg");
assert.ok(!sharedRootOnly[0].decls.has("--rail-bg"), "shared.css standalone :root must not declare --rail-bg");
for (const prop of ["--font-sans", "--font-mono", "--radius", "--radius-sm", "--ease"]) {
  assert.ok(sharedRootOnly[0].decls.has(prop), `shared.css standalone :root must declare ${prop}`);
}

const sharedDarkCombined = sharedThemeRules.filter(
  r => r.selectors.length === 2 && r.selectors.includes(":root") && r.selectors.includes('html[data-theme="dark"]')
);
assert.equal(sharedDarkCombined.length, 1, 'shared.css must define dark theme tokens once in `:root, html[data-theme="dark"]`');
assert.equal(sharedDarkCombined[0].decls.get("color-scheme"), "dark");
assert.equal(sharedDarkCombined[0].decls.get("--rail-bg"), "#101520");

const sharedStandaloneDark = sharedThemeRules.filter(r => r.selectorKey === 'html[data-theme="dark"]');
assert.equal(
  sharedStandaloneDark.length,
  0,
  'shared.css must not contain a duplicate standalone `html[data-theme="dark"]` block'
);

// Ensure no dark palette property is duplicated between standalone :root and combined dark block
for (const prop of sharedDarkCombined[0].decls.keys()) {
  assert.ok(
    !sharedRootOnly[0].decls.has(prop),
    `shared.css must not duplicate "${prop}" across :root and :root, html[data-theme="dark"]`
  );
}

// Ensure light, paper, mint, midnight blocks exist in shared.css AFTER `:root, html[data-theme="dark"]`
const EXPECTED_SHARED_RAIL = {
  light: "#F9FAFC",
  paper: "#F6F1E7",
  mint: "#F2F8F5",
  midnight: "#0D192B",
};
for (const [theme, expectedRail] of Object.entries(EXPECTED_SHARED_RAIL)) {
  const matches = sharedThemeRules.filter(r => r.selectorKey === `html[data-theme="${theme}"]`);
  assert.equal(matches.length, 1, `shared.css must have exactly one html[data-theme="${theme}"] block`);
  assert.ok(
    matches[0].index > sharedDarkCombined[0].index,
    `shared.css html[data-theme="${theme}"] must appear after :root, html[data-theme="dark"]`
  );
  assert.equal(
    matches[0].decls.get("--rail-bg"),
    expectedRail,
    `shared.css html[data-theme="${theme}"] --rail-bg mismatch`
  );
}

// 2. styles.css: zero `--rail-bg` declarations on `:root` or the 5 deduplicated base themes
// (extended themes in styles.css are allowed to declare their own `--rail-bg` overrides)
assertBaseThemesHaveNoStylesRailBg(stylesRules);

// 3. styles.css: `:root` holds only theme-independent layout tokens (no light palette or rail overrides)
const stylesRootOnly = stylesThemeRules.filter(r => r.selectorKey === ":root");
assert.equal(stylesRootOnly.length, 1, "styles.css should have exactly one standalone :root block");
const REQUIRED_STYLES_ROOT_KEYS = [
  "--q-font-size",
  "--body-font-size",
  "--topbar-h",
  "--left-w",
  "--right-w",
  "--ai-w",
];
for (const prop of REQUIRED_STYLES_ROOT_KEYS) {
  assert.ok(
    stylesRootOnly[0].decls.has(prop),
    `styles.css standalone :root must declare layout token "${prop}"`
  );
}
for (const prop of stylesRootOnly[0].decls.keys()) {
  const isForbiddenThemeToken =
    prop === "color-scheme" ||
    prop === "--rail-bg" ||
    prop === "--surface-3" ||
    prop === "--bg" ||
    prop === "--surface" ||
    prop === "--ink" ||
    prop.startsWith("--oos-") ||
    prop.startsWith("--poop-") ||
    prop.startsWith("--vent-");
  assert.ok(
    !isForbiddenThemeToken,
    `styles.css standalone :root must not declare theme-specific token "${prop}"`
  );
}

// 4. styles.css: dark quiz tokens in `:root, html[data-theme="dark"]`, no standalone dark block
const stylesDarkCombined = stylesThemeRules.filter(
  r => r.selectors.length === 2 && r.selectors.includes(":root") && r.selectors.includes('html[data-theme="dark"]')
);
assert.equal(stylesDarkCombined.length, 1, 'styles.css must define dark quiz tokens in `:root, html[data-theme="dark"]`');
assert.equal(stylesDarkCombined[0].decls.get("--surface-3"), "#263147");

const stylesStandaloneDark = stylesThemeRules.filter(r => r.selectorKey === 'html[data-theme="dark"]');
assert.equal(
  stylesStandaloneDark.length,
  0,
  'styles.css must not have a standalone `html[data-theme="dark"]` token block'
);

// 5. styles.css: explicit light, paper, mint, midnight blocks after `:root, html[data-theme="dark"]`
const EXPECTED_STYLES_SURFACE3 = {
  light: "#E1E4ED",
  paper: "#DDD2C0",
  mint: "#CFE2D9",
  midnight: "#223857",
};
for (const [theme, expectedSurface3] of Object.entries(EXPECTED_STYLES_SURFACE3)) {
  const matches = stylesThemeRules.filter(r => r.selectorKey === `html[data-theme="${theme}"]`);
  assert.equal(matches.length, 1, `styles.css must have exactly one html[data-theme="${theme}"] block`);
  assert.ok(
    matches[0].index > stylesDarkCombined[0].index,
    `styles.css html[data-theme="${theme}"] must appear after :root, html[data-theme="dark"]`
  );
  assert.equal(
    matches[0].decls.get("--surface-3"),
    expectedSurface3,
    `styles.css html[data-theme="${theme}"] --surface-3 mismatch`
  );
}

// 6. Simulated cascade verification across all 5 base themes + unset data-theme
const quizUnset = resolveCascade([sharedRules, stylesRules], null);
const quizDark = resolveCascade([sharedRules, stylesRules], "dark");
assert.deepEqual(
  quizUnset,
  quizDark,
  'Unset data-theme on quiz pages must resolve identically to data-theme="dark"'
);
assert.equal(quizUnset["--rail-bg"], "#101520");
assert.equal(quizUnset["--surface-3"], "#263147");

const portalUnset = resolveCascade([sharedRules], null);
const portalDark = resolveCascade([sharedRules], "dark");
assert.deepEqual(
  portalUnset,
  portalDark,
  'Unset data-theme on portal/admin pages must resolve identically to data-theme="dark"'
);

for (const [theme, railBg] of Object.entries({ ...EXPECTED_SHARED_RAIL, dark: "#101520" })) {
  const resolved = resolveCascade([sharedRules, stylesRules], theme);
  assert.equal(resolved["--rail-bg"], railBg, `Cascade --rail-bg mismatch for theme "${theme}"`);
}

// 7. Dynamic verification of any extended themes present in shared.css / styles.css
const extendedThemes = verifyExtendedThemes(
  sharedRules,
  stylesRules,
  sharedDarkCombined[0].index,
  stylesDarkCombined[0].index,
  sharedDarkCombined[0].decls.get("--rail-bg")
);

// 8. Self-test: ensure base-theme `--rail-bg` in styles.css is rejected while extended-theme
// `--rail-bg` overrides in styles.css are preserved and resolved to their actual computed values
{
  const syntheticSharedRules = parseTopLevelRules(
    `${sharedCss}\nhtml[data-theme="ext-override"] { --bg: #181420; --surface: #221c2e; --rail-bg: #1e1828; }\nhtml[data-theme="ext-inherit"] { --bg: #f0f4ec; --rail-bg: #e6eee0; }\n`
  );
  const syntheticStylesRules = parseTopLevelRules(
    `${stylesCss}\nhtml[data-theme="ext-override"] { --rail-bg: #292038; --surface-3: #332946; }\nhtml[data-theme="ext-inherit"] { --surface-3: #d8e5d0; }\n`
  );
  assertBaseThemesHaveNoStylesRailBg(syntheticStylesRules);
  const verifiedSynthetic = verifyExtendedThemes(
    syntheticSharedRules,
    syntheticStylesRules,
    sharedDarkCombined[0].index,
    stylesDarkCombined[0].index,
    sharedDarkCombined[0].decls.get("--rail-bg")
  );
  assert.ok(verifiedSynthetic.includes("ext-override"));
  assert.ok(verifiedSynthetic.includes("ext-inherit"));
  const resolvedOverride = resolveCascade([syntheticSharedRules, syntheticStylesRules], "ext-override");
  const resolvedInherit = resolveCascade([syntheticSharedRules, syntheticStylesRules], "ext-inherit");
  assert.equal(resolvedOverride["--rail-bg"], "#292038");
  assert.equal(resolvedInherit["--rail-bg"], "#e6eee0");

  const badBaseStylesRules = parseTopLevelRules(
    `${stylesCss}\nhtml[data-theme="light"] { --rail-bg: #F9FAFC; }\n`
  );
  assert.throws(
    () => assertBaseThemesHaveNoStylesRailBg(badBaseStylesRules),
    /must not declare --rail-bg for deduplicated base theme/
  );
}

console.log(
  `OK: shared.css dark tokens consolidated once, base-theme --rail-bg deduplicated in styles.css, unset data-theme matches dark default, extended themes verified (${extendedThemes.length} in repo + synthetic override checks)`
);
